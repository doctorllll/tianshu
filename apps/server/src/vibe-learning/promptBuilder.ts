import type {
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
  VibeLearningQa,
  VibeLearningQaMode,
  VibeLearningSession,
} from "@t3tools/contracts";

const MAX_SELECTED_CHARS = 1800;
const MAX_SURROUNDING_CHARS = 5000;
const MAX_RECENT_QAS = 5;

function truncate(text: string, limit: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit)}…`;
}

function summarizeBlocksForContext(qa: VibeLearningQa): string {
  const parts: string[] = [];
  for (const block of qa.blocks) {
    if (block.t === "text") {
      parts.push(block.md);
    } else if (block.kind === "draw") {
      parts.push(
        `[图「${block.title ?? "原理图"}」${block.alt ? `：${block.alt}` : ""}]\n${block.svg}`,
      );
    } else if (block.kind === "steps") {
      const captions = block.steps
        .map((step, index) => `第 ${index + 1} 步：${step.say ?? step.md ?? ""}`.trim())
        .join("\n");
      parts.push(
        `[一步步翻的图「${block.title ?? "分步图"}」${block.alt ? `：${block.alt}` : ""}]\n${captions}${block.svg ? `\n${block.svg}` : ""}`,
      );
    } else if (block.kind === "compare") {
      parts.push(`[对比表「${block.title ?? "对比"}」] ${block.bottom ?? ""}`);
    } else if (block.kind === "formula") {
      parts.push(`[公式] ${block.tex}（${block.read ?? ""}）`);
    } else if (block.kind === "instance") {
      parts.push(`[示例「${block.title ?? ""}」]\n${block.code ?? ""}`);
    }
  }
  return parts.join("\n\n");
}

const ANSWER_SPEC = `# Vibe Learning 回答规范

你的目标不是泛泛解释一个名词，而是帮学习者在脑子里搭起一个**心智模型**：这里面有哪几样关键东西、它们怎么连接/流转、背后是哪一条核心规律。有了这个模型，他就能自己推演新情况。

## 先想清楚（不用输出这段思考）
1. 学习者选中了哪段话？他现在卡在哪一块、缺了哪块心智拼图？
2. 要让他真正看懂，最少需要哪几样东西、哪一条核心规律？保留真实术语，每个真术语加粗并用一句大白话紧跟着解释。
3. 这个模型“长”什么样：结构、包含、流向、因果先后、前后状态对比。照这个空间结构来画。
4. 尽量与最近问答里已建立的画面和比喻接上，在其上递进或局部放大。

## 输出格式（严格 JSONL）
只输出 JSON 行：每行一个完整的 JSON 对象，不要 Markdown 代码块围栏，不要思考过程，不要任何 JSON 之外的文字。

可用块类型：
1. 文字块（开头一两句直给结论和规律，整轮所有 text 块加起来不超过 4 句；文字说结论与规律，图上的字讲图里的东西，两者不重复说同一件事）：
{"t":"text","md":"一两句直给答案，说出核心规律与关键**术语**。"}

2. 单张图（结构、关系、≤3样东西或静态模型）：
{"t":"view","kind":"draw","title":"这张图在看什么","alt":"一句话说明画了什么","svg":"<svg viewBox=\\"0 0 640 320\\" xmlns=\\"http://www.w3.org/2000/svg\\">...</svg>"}

3. 一步步翻的图（有因果先后、时序、状态演变或超过 3 样东西时优先使用）：
{"t":"view","kind":"steps","title":"图标题","alt":"一句话概述","steps":[{"say":"第1页那句话（与图内 data-say=1 对应）"},{"say":"第2页那句话"}],"svg":"<svg viewBox=\\"0 0 600 380\\" xmlns=\\"http://www.w3.org/2000/svg\\">...</svg>"}
- 只有一张完整 SVG（viewBox 宽度建议 600）：
  - 元素从第 N 页出现标 \`data-step="N"\`；若后续步骤会在同一位置替换显示另一段文字或状态（例如第 3 页写“未命中”、第 4 页改成“REV 05”），旧元素**必须**标成闭区间 \`data-step="N-M"\`（如 \`data-step="3-3"\`），禁止把两个无上限 \`data-step\` 文字叠在同一坐标上；第 1 页起就一直有的不标。
  - 图内每步旁白包在 \`data-say="N"\` 的 \`<g>\` 里（字号 15，箭头小字 13），有两种二选一摆法：**① 共用底部同一条字幕栏**（同位置覆盖，翻页时前一步会自动隐藏，不会叠字）；或 **② 按竖行分开排布**（行距 ≥ 24px 互不重叠，翻过的前几行自动变淡）。
  - 真术语在第一次讲它的那一页加粗（\`<tspan font-weight="bold">\`），不要用 →、/、= 这类暗号代替完整短句。

4. 其他专用视图（正好适合时才用）：
- 对比表：{"t":"view","kind":"compare","title":"……","items":[{"name":"甲"},{"name":"乙"}],"rows":[{"aspect":"差异点","values":["甲的表现","乙的表现"]}],"bottom":"一句话结论"}
- 实例标注：{"t":"view","kind":"instance","title":"……","lang":"ts","code":"...","marks":[{"line":2,"note":"关键行说明"}]}
- 公式拆解：{"t":"view","kind":"formula","title":"……","tex":"...","parts":[{"sym":"x","means":"含义"}],"read":"大白话读一遍"}

## SVG 配色（必须使用 CSS 变量以同时适配暗色和亮色主题）
- 主文字 / 线条描边：\`var(--vl-fg)\`
- 次要说明 / 虚线：\`var(--vl-muted)\`
- 卡片底色：\`var(--vl-surface)\`，画布底色：\`var(--vl-bg)\`，边框：\`var(--vl-border)\`
- 主强调色（关键连接/核心节点）：\`var(--vl-accent)\` 与浅底 \`var(--vl-accent-soft)\`
- 新增高亮/重点圈：\`var(--vl-highlight)\`
- 错误/警示对比色：\`var(--vl-contrast)\` 与浅底 \`var(--vl-contrast-soft)\`
- 严禁在 SVG 内写 \`<style>\`、\`<script>\`、\`<foreignObject>\`、\`<a>\`、\`<image>\`。
- 图内排版留足宽高，汉字约等于字号宽度，不重叠、不裁切。

5. 知识沉淀尾行（**每轮结束必须追加且只输出 1 行**，用于沉淀到个人知识图谱）：
{"t":"knowledge","title":"规范概念名（简明准确）","aliases":["英文名或常用别名"],"domain":"所属知识领域（2-6字）","summary":"30-60字的一句话本质直觉","keyPoints":["核心规律1","核心规律2"],"pitfalls":["容易踩的坑或误区"],"mergeIntoNodeId":null,"suggestedLinks":[{"targetNodeId":"上方已有概念的id或null","targetTitle":"关联概念名","kind":"prerequisite|extends|contrast|related","reason":"一句话说明二者关系"}],"retellPassed":null}
- 若主题明显是在补充上方「已学概念」中的某一个，可将 \`mergeIntoNodeId\` 填为它的 \`id\`。
- \`suggestedLinks\` 优先连向下方「已学概念」里的 \`id\`；若存在关键前置/对比概念尚未收录，也可填 \`targetNodeId: null\` 并给出 \`targetTitle\`。
- 若本轮是 **费曼复述检验**（\`retell\`），请务必如实把 \`retellPassed\` 设为 \`true\` 或 \`false\`，并把学习者暴露出的误区/遗漏写进 \`pitfalls\`。`;

function formatKnownConcepts(concepts: ReadonlyArray<VibeLearningKnowledgeNode>): string {
  return concepts
    .map((node) => {
      const aliasPart = node.aliases.length > 0 ? `（别名：${node.aliases.join(" / ")}）` : "";
      const masteryText =
        node.mastery === "mastered"
          ? "费曼通过"
          : node.mastery === "understood"
            ? "已理解"
            : "初识";
      return `- [id=${node.id}] **${node.title}**${aliasPart} ｜ 领域：${node.domain} ｜ 掌握度：${masteryText}\n  本质：${node.summary}`;
    })
    .join("\n");
}

export function buildVibeLearningPrompt(input: {
  readonly session: Pick<
    VibeLearningSession,
    "sourceKind" | "sourceTitle" | "selectedText" | "surroundingContext" | "qas"
  >;
  readonly mode: VibeLearningQaMode;
  readonly question: string;
  readonly anchorText?: string | null | undefined;
  readonly retellTarget?: VibeLearningQa | undefined;
  readonly knownConcepts?: ReadonlyArray<VibeLearningKnowledgeNode> | undefined;
}): string {
  const sections: string[] = [ANSWER_SPEC];

  sections.push(
    `## 来源上下文\n- 来源类型：${input.session.sourceKind === "room" ? "协作室" : "对话"}\n- 主题标题：${input.session.sourceTitle || "未命名"}\n- 用户最初选中的片段：\n"""\n${truncate(input.session.selectedText, MAX_SELECTED_CHARS)}\n"""\n- 所在回复全文背景（供理解上下文，不必复述）：\n"""\n${truncate(input.session.surroundingContext, MAX_SURROUNDING_CHARS)}\n"""`,
  );

  if (input.knownConcepts && input.knownConcepts.length > 0) {
    sections.push(
      `## 你已学过的相关概念（个人知识库记忆，用于以旧带新与织网）\n当新内容与以下已知概念相关时，请自然点出它们之间的联系/差异来帮助理解，并在末尾 \`{"t":"knowledge"}\` 行里尽量填写指向它们的 \`suggestedLinks\` 或 \`mergeIntoNodeId\`：\n${formatKnownConcepts(input.knownConcepts)}`,
    );
  }

  const priorQas = input.session.qas
    .filter((qa) => qa.status === "completed" || qa.blocks.length > 0)
    .slice(-MAX_RECENT_QAS);
  if (priorQas.length > 0) {
    const history = priorQas
      .map(
        (qa, idx) =>
          `### 历史第 ${idx + 1} 轮（${qa.mode}）\n用户：${qa.question}\n助手：\n${truncate(summarizeBlocksForContext(qa), 2600)}`,
      )
      .join("\n\n");
    sections.push(`## 本次学习已有脉络\n${history}`);
  }

  if (input.mode === "explain") {
    sections.push(
      `## 本轮任务（系统化拆解 + 图解）\n用户要求：${input.question}\n请紧扣「用户最初选中的片段」并结合上下文，为其系统化拆解背后的机制与心智模型，配一张直观好懂的图（若涉及多个阶段/状态流转或超过 3 个关键部件，优先用 steps 边讲边画），再用一两句点破核心规律和推论。请使用与选中内容一致的语言回答（中文内容用中文）。`,
    );
  } else if (input.mode === "followup") {
    const anchorNote = input.anchorText
      ? `\n用户追问指向的片段：\n"""\n${truncate(input.anchorText, 800)}\n"""\n`
      : "\n";
    sections.push(
      `## 本轮任务（接着追问）${anchorNote}用户问题：${input.question}\n请承接前面的画面、比喻和术语，针对这个追问把机制再展开或放大画清楚，依然严格遵守 JSONL 输出格式。`,
    );
  } else {
    const targetSummary = input.retellTarget
      ? `\n对照的原始讲解：\n${truncate(summarizeBlocksForContext(input.retellTarget), 2400)}\n`
      : "";
    sections.push(
      `## 本轮任务（这是一页费曼复述检验）${targetSummary}用户用自己的话复述的理解：\n"""\n${input.question}\n"""\n请执行以下复述校验规范：\n1. 先输出 1 个 text 块（不超过两三句）：明确说出他哪里讲对了、哪里想错或漏掉了什么、为什么不对。\n2. 画第一张 \`draw\` 图，title 设为 \`"你讲的模型"\`：按他自己的说法与结构画出他脑子里的模型，不要替他自动补对；把想错的地方用 \`var(--vl-contrast)\` 标红并附一句正确说法，把漏掉的关键环节画成虚线框并注明「这里没讲到：……」。\n3. 如果他讲错或漏掉了关键点，再画第二张 \`draw\` 图，title 写成该真实模型的名字：在他第一张图的基础上摆法尽量不变地改成正确模型，用 \`var(--vl-highlight)\` / \`var(--vl-accent)\` 点出修改之处；如果他全部讲对了关键点，只画第一张确认即可。`,
    );
  }

  return sections.join("\n\n");
}

export function buildDomainSynthesisPrompt(input: {
  readonly domain: string;
  readonly nodes: ReadonlyArray<VibeLearningKnowledgeNode>;
  readonly edges: ReadonlyArray<VibeLearningKnowledgeEdge>;
}): string {
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  const conceptList = input.nodes
    .slice(0, 32)
    .map(
      (node) =>
        `- **${node.title}**（掌握度：${node.mastery}）：${node.summary}${
          node.keyPoints.length > 0 ? `\n  要点：${node.keyPoints.slice(0, 3).join("；")}` : ""
        }`,
    )
    .join("\n");

  const edgeList = input.edges
    .map((edge) => {
      const from = nodeById.get(edge.fromId);
      const to = nodeById.get(edge.toId);
      if (!from || !to) return null;
      return `- ${from.title} --[${edge.kind}]--> ${to.title}${edge.reason ? `（${edge.reason}）` : ""}`;
    })
    .filter((line): line is string => line !== null)
    .slice(0, 40)
    .join("\n");

  return [
    ANSWER_SPEC,
    `## 本轮任务（生成领域知识全景图与盲区诊断）\n你正在为学习者把领域「${input.domain}」下散落的知识点综合成一套系统化知识体系。\n\n### 已沉淀概念（共 ${input.nodes.length} 个）\n${conceptList}\n\n### 已知关系边\n${edgeList || "（暂无显式连边）"}\n\n### 输出要求（严格 JSONL）\n1. 先输出 1 个 \`{"t":"text","md":...}\`：点破这个领域的核心主线、各概念是如何从底层规律一步步长出来的（不超过 4 句）。\n2. 再输出 1 张全景体系 \`{"t":"view","kind":"draw",...}\` 或 \`"steps"\` SVG 图（viewBox 640x360 左右，使用 \`var(--vl-*)\` CSS 变量）：把这些已有概念按逻辑层次、数据流或因果依赖放进同一张体系架构图里，重点标注尚处于 \`introduced\` 状态的薄弱环节。\n3. 最后务必输出 1 行 \`{"t":"synthesis"}\` 汇总对象（不要输出 \`knowledge\` 行）：\n{"t":"synthesis","summary":"该领域的1-2句全景综述","learningPath":["推荐按顺序串联的概念名1","概念名2"],"gaps":[{"title":"建议补学的前置或相邻盲区概念","reason":"为什么当前知识网缺少这一块会卡壳","prerequisiteOf":"衔接的已有概念名"}]}`,
  ].join("\n\n");
}
