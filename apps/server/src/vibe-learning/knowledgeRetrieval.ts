import type {
  VibeLearningKnowledgeDraft,
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
  VibeLearningQa,
  VibeLearningRelationKind,
  VibeLearningSession,
} from "@t3tools/contracts";

const DAMPING = 0.55;
const PPR_STEPS = 2;

export function normalizeConceptKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()（）【】「」"'""'']/g, "")
    .replace(/\s+/g, " ");
}

/**
 * Bilingual tokenizer producing normalized Latin words (length >= 2) and CJK bigrams/trigrams
 * so graph retrieval works cleanly without external embeddings.
 */
function tokenizeBilingual(input: string): ReadonlySet<string> {
  const tokens = new Set<string>();
  const lower = input.toLowerCase();

  const latinMatches = lower.match(/[a-z0-9][a-z0-9_.-]{1,}/g);
  if (latinMatches) {
    for (const token of latinMatches) {
      tokens.add(token);
      if (token.includes("-") || token.includes("_") || token.includes(".")) {
        for (const sub of token.split(/[-_.]+/)) {
          if (sub.length >= 2) tokens.add(sub);
        }
      }
    }
  }

  const cjkRuns = lower.match(/[\u4e00-\u9fff\u3400-\u4dbf]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        tokens.add(run);
        continue;
      }
      for (let i = 0; i <= run.length - 2; i += 1) {
        tokens.add(run.slice(i, i + 2));
        if (i <= run.length - 3) {
          tokens.add(run.slice(i, i + 3));
        }
      }
    }
  }

  return tokens;
}

function overlapScore(queryTokens: ReadonlySet<string>, text: string): number {
  if (queryTokens.size === 0 || !text.trim()) return 0;
  const targetTokens = tokenizeBilingual(text);
  if (targetTokens.size === 0) return 0;
  let hits = 0;
  for (const token of targetTokens) {
    if (queryTokens.has(token)) hits += 1;
  }
  if (hits === 0) return 0;
  return hits / Math.sqrt(targetTokens.size + 1);
}

/**
 * Zero-embedding graph retrieval combining field-weighted lexical seeds and 2-step damped
 * Personalized PageRank propagation over concept edges.
 */
export function retrieveRelevantConcepts(
  query: string,
  nodes: ReadonlyArray<VibeLearningKnowledgeNode>,
  edges: ReadonlyArray<VibeLearningKnowledgeEdge>,
  limit = 8,
): ReadonlyArray<VibeLearningKnowledgeNode> {
  if (nodes.length === 0 || limit <= 0) return [];
  const queryTokens = tokenizeBilingual(query);
  const queryLower = normalizeConceptKey(query);

  const seedScores = new Map<string, number>();
  let totalSeed = 0;
  for (const node of nodes) {
    let score =
      overlapScore(queryTokens, node.title) * 4.0 +
      overlapScore(queryTokens, node.aliases.join(" ")) * 3.5 +
      overlapScore(queryTokens, node.domain) * 1.5 +
      overlapScore(queryTokens, `${node.summary} ${node.keyPoints.join(" ")}`) * 1.5;

    const normTitle = normalizeConceptKey(node.title);
    if (normTitle.length >= 2 && queryLower.includes(normTitle)) {
      score += 3.5;
    }
    for (const alias of node.aliases) {
      const normAlias = normalizeConceptKey(alias);
      if (normAlias.length >= 2 && queryLower.includes(normAlias)) {
        score += 2.5;
      }
    }
    seedScores.set(node.id, score);
    totalSeed += score;
  }

  if (totalSeed === 0) {
    // No lexical hits yet: surface the most recently updated concepts as gentle anchors.
    return [...nodes]
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, Math.min(3, limit));
  }

  const normalizedSeed = new Map<string, number>();
  for (const [id, score] of seedScores) {
    normalizedSeed.set(id, score / totalSeed);
  }

  const neighbors = new Map<string, Set<string>>();
  for (const node of nodes) {
    neighbors.set(node.id, new Set());
  }
  for (const edge of edges) {
    if (edge.fromId === edge.toId) continue;
    neighbors.get(edge.fromId)?.add(edge.toId);
    neighbors.get(edge.toId)?.add(edge.fromId);
  }

  let ranks = new Map(normalizedSeed);
  for (let step = 0; step < PPR_STEPS; step += 1) {
    const next = new Map<string, number>();
    for (const node of nodes) {
      next.set(node.id, (1 - DAMPING) * (normalizedSeed.get(node.id) ?? 0));
    }
    for (const node of nodes) {
      const rank = ranks.get(node.id) ?? 0;
      if (rank === 0) continue;
      const adj = neighbors.get(node.id);
      if (!adj || adj.size === 0) {
        next.set(node.id, (next.get(node.id) ?? 0) + DAMPING * rank);
        continue;
      }
      const share = (DAMPING * rank) / adj.size;
      for (const neighborId of adj) {
        next.set(neighborId, (next.get(neighborId) ?? 0) + share);
      }
    }
    ranks = next;
  }

  return [...nodes]
    .filter((node) => (ranks.get(node.id) ?? 0) > 0)
    .sort((a, b) => {
      const diff = (ranks.get(b.id) ?? 0) - (ranks.get(a.id) ?? 0);
      if (Math.abs(diff) > 1e-6) return diff;
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    })
    .slice(0, limit);
}

/** Exact normalized title/alias match used when auto-merging into an existing concept node. */
export function findMatchingConcept(
  title: string,
  aliases: ReadonlyArray<string>,
  nodes: ReadonlyArray<VibeLearningKnowledgeNode>,
): VibeLearningKnowledgeNode | undefined {
  const candidates = new Set(
    [title, ...aliases].map(normalizeConceptKey).filter((entry) => entry.length > 0),
  );
  if (candidates.size === 0) return undefined;

  for (const node of nodes) {
    if (candidates.has(normalizeConceptKey(node.title))) {
      return node;
    }
    for (const alias of node.aliases) {
      if (candidates.has(normalizeConceptKey(alias))) {
        return node;
      }
    }
  }
  return undefined;
}

export interface NearDuplicatePair {
  readonly a: VibeLearningKnowledgeNode;
  readonly b: VibeLearningKnowledgeNode;
  readonly score: number;
}

/** Finds likely duplicate concept pairs for the /learning Health Check view. */
export function findNearDuplicatePairs(
  nodes: ReadonlyArray<VibeLearningKnowledgeNode>,
  threshold = 0.65,
): ReadonlyArray<NearDuplicatePair> {
  const pairs: NearDuplicatePair[] = [];
  const tokenSets = nodes.map((node) => {
    const tokens = tokenizeBilingual(`${node.title} ${node.aliases.join(" ")}`);
    const keys = new Set(
      [node.title, ...node.aliases].map(normalizeConceptKey).filter((entry) => entry.length > 0),
    );
    return { node, tokens, keys };
  });

  for (let i = 0; i < tokenSets.length; i += 1) {
    const left = tokenSets[i]!;
    for (let j = i + 1; j < tokenSets.length; j += 1) {
      const right = tokenSets[j]!;
      let sharedKey = false;
      for (const key of left.keys) {
        if (right.keys.has(key)) {
          sharedKey = true;
          break;
        }
      }
      if (sharedKey) {
        pairs.push({ a: left.node, b: right.node, score: 1 });
        continue;
      }
      if (left.tokens.size === 0 || right.tokens.size === 0) continue;
      let intersection = 0;
      for (const tok of left.tokens) {
        if (right.tokens.has(tok)) intersection += 1;
      }
      const union = left.tokens.size + right.tokens.size - intersection;
      const jaccard = union > 0 ? intersection / union : 0;
      if (jaccard >= threshold) {
        pairs.push({ a: left.node, b: right.node, score: jaccard });
      }
    }
  }

  return pairs.sort((x, y) => y.score - x.score);
}

const cleanSentence = (raw: string): string =>
  raw
    .replace(/[*`#>-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Deterministic fallback extractor when a QA turn omitted `{"t":"knowledge"}` or came from history. */
export function buildDeterministicDraftFromQa(
  session: VibeLearningSession,
  qa: VibeLearningQa,
  existingNodes: ReadonlyArray<VibeLearningKnowledgeNode>,
): VibeLearningKnowledgeDraft {
  const viewTitle = qa.blocks
    .map((block) => (block.t === "view" ? block.title : undefined))
    .find((title): title is string => Boolean(title && title.trim().length > 0));
  const title = (viewTitle ?? session.title ?? "未命名概念").trim().slice(0, 60);

  const textSummary = qa.blocks
    .filter((block) => block.t === "text")
    .map((block) => cleanSentence(block.md))
    .filter((line) => line.length > 0)
    .join(" ");
  const altSummary = qa.blocks
    .map((block) => (block.t === "view" ? block.alt : undefined))
    .filter((line): line is string => Boolean(line && line.trim().length > 0))
    .join(" ");

  const summary =
    cleanSentence(textSummary || altSummary || session.selectedText).slice(0, 140) || title;

  const keyPoints = qa.blocks
    .filter((block) => block.t === "text")
    .flatMap((block) =>
      block.md
        .split(/[。\n]+/)
        .map(cleanSentence)
        .filter((line) => line.length >= 6),
    )
    .slice(0, 3);

  const matched = findMatchingConcept(title, [], existingNodes);
  const related = retrieveRelevantConcepts(
    `${title} ${summary} ${session.selectedText}`,
    existingNodes.filter((node) => node.id !== matched?.id),
    [],
    2,
  );

  const suggestedLinks = related.map((node) => ({
    targetNodeId: node.id,
    targetTitle: node.title,
    kind: "related" as VibeLearningRelationKind,
    reason: `与「${node.title}」处于同一语义主题下`,
  }));

  return {
    title,
    aliases: [],
    domain: matched?.domain ?? "通用知识",
    summary,
    keyPoints,
    pitfalls: [],
    mergeIntoNodeId: matched?.id ?? null,
    suggestedLinks,
    retellPassed: qa.mode === "retell" ? true : null,
    savedNodeId: null,
  };
}
