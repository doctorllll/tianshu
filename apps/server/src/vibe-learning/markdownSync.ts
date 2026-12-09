import type {
  VibeLearningDomainSynthesis,
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const SLUG_UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;

function toSafeFileSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(SLUG_UNSAFE, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned.slice(0, 64) || fallback;
}

const yamlQuote = (value: string): string => JSON.stringify(value);

const masteryLabel = (mastery: VibeLearningKnowledgeNode["mastery"]): string =>
  mastery === "mastered" ? "费曼通过" : mastery === "understood" ? "已理解" : "初识";

function renderFeaturedBlockMarkdown(node: VibeLearningKnowledgeNode): string {
  const block = node.featuredBlock;
  if (!block) return "";
  if (block.t === "text") {
    return block.md;
  }
  switch (block.kind) {
    case "draw":
      return `${block.title ? `### ${block.title}\n\n` : ""}${block.alt ? `> ${block.alt}\n\n` : ""}${block.svg}`;
    case "steps": {
      const stepsText = block.steps
        .map((step, i) => `${i + 1}. ${step.say ?? step.md ?? ""}`.trim())
        .filter((line) => line.length > 0)
        .join("\n");
      return `${block.title ? `### ${block.title}\n\n` : ""}${stepsText}${block.svg ? `\n\n${block.svg}` : ""}`;
    }
    case "compare": {
      const headers = ["维度", ...block.items.map((item) => item.name)];
      const sep = headers.map(() => "---");
      const rows = block.rows.map((row) => [row.aspect, ...row.values]);
      const table = [headers, sep, ...rows].map((cols) => `| ${cols.join(" | ")} |`).join("\n");
      return `${block.title ? `### ${block.title}\n\n` : ""}${table}${block.bottom ? `\n\n> ${block.bottom}` : ""}`;
    }
    case "instance": {
      const marks =
        block.marks && block.marks.length > 0
          ? `\n\n${block.marks.map((mark) => `- 第 ${mark.line} 行：${mark.note}`).join("\n")}`
          : "";
      const code = block.code
        ? `\`\`\`${block.lang ?? ""}\n${block.code}\n\`\`\``
        : (block.rows?.map((row) => `- **${row.label}**: ${row.value}`).join("\n") ?? "");
      return `${block.title ? `### ${block.title}\n\n` : ""}${code}${marks}`;
    }
    case "formula": {
      const parts =
        block.parts && block.parts.length > 0
          ? `\n\n${block.parts.map((part) => `- \`${part.sym}\`：${part.means}`).join("\n")}`
          : "";
      return `${block.title ? `### ${block.title}\n\n` : ""}$$\n${block.tex}\n$$${block.read ? `\n\n> ${block.read}` : ""}${parts}`;
    }
  }
}

export const syncVibeLearningMarkdownDirectory = Effect.fn("VibeLearning.syncMarkdownDirectory")(
  function* (input: {
    readonly directory: string;
    readonly nodes: ReadonlyArray<VibeLearningKnowledgeNode>;
    readonly edges: ReadonlyArray<VibeLearningKnowledgeEdge>;
    readonly syntheses: ReadonlyArray<VibeLearningDomainSynthesis>;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const rootDir = path.resolve(input.directory.trim());
    const conceptsDir = path.join(rootDir, "concepts");
    const domainsDir = path.join(rootDir, "domains");

    yield* fs.makeDirectory(conceptsDir, { recursive: true });
    yield* fs.makeDirectory(domainsDir, { recursive: true });

    const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
    const usedSlugs = new Set<string>();
    const slugForNodeId = new Map<string, string>();
    for (const node of input.nodes) {
      const base = toSafeFileSlug(node.title, node.id.slice(0, 8));
      let slug = base;
      let suffix = 2;
      while (usedSlugs.has(slug.toLowerCase())) {
        slug = `${base}-${suffix}`;
        suffix += 1;
      }
      usedSlugs.add(slug.toLowerCase());
      slugForNodeId.set(node.id, slug);
    }

    let writtenFiles = 0;

    // 1. Write concept notes with Obsidian [[wikilinks]]
    for (const node of input.nodes) {
      const slug = slugForNodeId.get(node.id)!;
      const outgoing = input.edges.filter((edge) => edge.fromId === node.id);
      const incoming = input.edges.filter((edge) => edge.toId === node.id);

      const lines: string[] = [
        "---",
        `id: ${yamlQuote(node.id)}`,
        `title: ${yamlQuote(node.title)}`,
        `domain: ${yamlQuote(node.domain || "未分类")}`,
        `mastery: ${yamlQuote(node.mastery)}`,
        `reviewCount: ${node.reviewCount}`,
        `updatedAt: ${yamlQuote(node.updatedAt)}`,
        ...(node.aliases.length > 0
          ? [`aliases: [${node.aliases.map(yamlQuote).join(", ")}]`]
          : []),
        "---",
        "",
        `# ${node.title}`,
        "",
        `> **领域**：${node.domain || "未分类"} ｜ **掌握度**：${masteryLabel(node.mastery)}`,
        "",
        node.summary,
        "",
      ];

      if (node.keyPoints.length > 0) {
        lines.push("## 核心规律", ...node.keyPoints.map((point) => `- ${point}`), "");
      }
      if (node.pitfalls.length > 0) {
        lines.push("## 常见误区", ...node.pitfalls.map((pitfall) => `- ${pitfall}`), "");
      }

      const featured = renderFeaturedBlockMarkdown(node);
      if (featured) {
        lines.push("## 代表图解", "", featured, "");
      }

      if (outgoing.length > 0 || incoming.length > 0) {
        lines.push("## 关联概念");
        for (const edge of outgoing) {
          const target = nodeById.get(edge.toId);
          if (!target) continue;
          lines.push(
            `- [${edge.kind}] [[${target.title}]]${edge.reason ? `：${edge.reason}` : ""}`,
          );
        }
        for (const edge of incoming) {
          const source = nodeById.get(edge.fromId);
          if (!source) continue;
          lines.push(
            `- [被 ${edge.kind}] [[${source.title}]]${edge.reason ? `：${edge.reason}` : ""}`,
          );
        }
        lines.push("");
      }

      if (node.sources.length > 0) {
        lines.push(
          "## 学习溯源",
          ...node.sources.map(
            (src) =>
              `- (${src.sourceKind === "room" ? "协作室" : "对话"}) ${src.sourceTitle} · \`${src.sourceId}\``,
          ),
          "",
        );
      }

      const filePath = path.join(conceptsDir, `${slug}.md`);
      yield* fs.writeFileString(filePath, lines.join("\n"));
      writtenFiles += 1;
    }

    // 2. Write domain synthesis notes
    const usedDomainSlugs = new Set<string>();
    for (const synthesis of input.syntheses) {
      if (synthesis.status !== "completed" && !synthesis.summary) continue;
      const base = toSafeFileSlug(synthesis.domain, synthesis.id.slice(0, 8));
      let slug = base;
      let suffix = 2;
      while (usedDomainSlugs.has(slug.toLowerCase())) {
        slug = `${base}-${suffix}`;
        suffix += 1;
      }
      usedDomainSlugs.add(slug.toLowerCase());

      const domainNodes = input.nodes.filter((node) => node.domain === synthesis.domain);
      const lines: string[] = [
        "---",
        `domain: ${yamlQuote(synthesis.domain)}`,
        `updatedAt: ${yamlQuote(synthesis.updatedAt)}`,
        "---",
        "",
        `# 领域知识地图：${synthesis.domain}`,
        "",
        synthesis.summary,
        "",
      ];

      if (synthesis.learningPath.length > 0) {
        lines.push(
          "## 推荐学习路径",
          ...synthesis.learningPath.map((step, index) => `${index + 1}. [[${step}]]`),
          "",
        );
      }

      if (synthesis.gaps.length > 0) {
        lines.push(
          "## 待补齐盲区",
          ...synthesis.gaps.map(
            (gap) =>
              `- **${gap.title}**${gap.prerequisiteOf ? `（前置 -> [[${gap.prerequisiteOf}]]）` : ""}：${gap.reason}`,
          ),
          "",
        );
      }

      if (domainNodes.length > 0) {
        lines.push(
          "## 收录概念",
          ...domainNodes.map((node) => `- [[${node.title}]]（${masteryLabel(node.mastery)}）`),
          "",
        );
      }

      yield* fs.writeFileString(path.join(domainsDir, `${slug}.md`), lines.join("\n"));
      writtenFiles += 1;
    }

    // 3. Write Map of Content (_index.md)
    const grouped = new Map<string, VibeLearningKnowledgeNode[]>();
    for (const node of input.nodes) {
      const key = node.domain || "未分类";
      const list = grouped.get(key) ?? [];
      list.push(node);
      grouped.set(key, list);
    }
    const indexLines: string[] = [
      "# Vibe Learning 知识索引",
      "",
      `> 共收录 **${input.nodes.length}** 个概念、**${input.edges.length}** 条关系边、**${grouped.size}** 个领域。`,
      "",
    ];
    for (const [domain, list] of grouped) {
      indexLines.push(`## ${domain}`);
      for (const node of list) {
        indexLines.push(
          `- [[${node.title}]] · ${masteryLabel(node.mastery)}${node.summary ? `：${node.summary}` : ""}`,
        );
      }
      indexLines.push("");
    }
    yield* fs.writeFileString(path.join(rootDir, "_index.md"), indexLines.join("\n"));
    writtenFiles += 1;

    return { directory: rootDir, writtenFiles };
  },
);
