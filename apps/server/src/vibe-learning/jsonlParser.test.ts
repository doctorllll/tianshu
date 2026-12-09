import { describe, expect, it } from "vite-plus/test";

import { parseVibeLearningOutput } from "./jsonlParser.ts";

describe("parseVibeLearningOutput", () => {
  it("parses complete JSONL blocks while ignoring trailing incomplete JSON during streaming", () => {
    const partial = [
      `{"t":"text","md":"核心规律：路由表先查最长前缀匹配。"}`,
      `{"t":"view","kind":"draw","title":"路由查找","alt":"匹配流程","svg":"<svg viewBox=\\"0 0 600 240\\"><rect width=\\"100\\" height=\\"40\\"/></svg>"}`,
      `{"t":"view","kind":"steps","title":"分步演进","steps":[{"say":"第一步"}],"svg":"<svg`,
    ].join("\n");

    const streaming = parseVibeLearningOutput(partial, { finalized: false });
    expect(streaming.hasPendingPartial).toBe(true);
    expect(streaming.blocks).toHaveLength(2);
    expect(streaming.blocks[0]).toEqual({
      t: "text",
      md: "核心规律：路由表先查最长前缀匹配。",
    });
    expect(streaming.blocks[1]).toMatchObject({
      t: "view",
      kind: "draw",
      title: "路由查找",
    });
  });

  it("strips thinking tags, code fences, and parses all 5 view kinds", () => {
    const raw = [
      "<think>内部推演：先构思 SVG</think>",
      "```jsonl",
      `{"t":"text","md":"结论。"}`,
      `{"t":"view","kind":"steps","title":"步骤","steps":[{"say":"1"},{"md":"2"}],"svg":"<svg viewBox=\\"0 0 600 300\\"></svg>"}`,
      `{"t":"view","kind":"compare","title":"对比","items":[{"name":"A"},{"name":"B"}],"rows":[{"aspect":"延迟","values":["低","高"]}],"bottom":"A 更快"}`,
      `{"t":"view","kind":"instance","title":"配置","lang":"json","code":"{\\n  \\"port\\": 3000\\n}","marks":[{"line":2,"note":"端口"}]}`,
      `{"t":"view","kind":"formula","title":"公式","tex":"E=mc^2","parts":[{"sym":"E","means":"能量"}],"read":"质量越大能量越大"}`,
      "```",
    ].join("\n");

    const parsed = parseVibeLearningOutput(raw, { finalized: true });
    expect(parsed.hasPendingPartial).toBe(false);
    expect(parsed.blocks.map((b) => (b.t === "view" ? b.kind : b.t))).toEqual([
      "text",
      "steps",
      "compare",
      "instance",
      "formula",
    ]);
  });

  it("falls back to markdown text on finalize when a model ignores JSONL", () => {
    const plain = "<thinking>...</thinking>\n这里是一段直接用 Markdown 写的系统化解释。";
    const whileStreaming = parseVibeLearningOutput(plain, { finalized: false });
    expect(whileStreaming.blocks).toEqual([]);

    const finalized = parseVibeLearningOutput(plain, { finalized: true });
    expect(finalized.blocks).toEqual([
      { t: "text", md: "这里是一段直接用 Markdown 写的系统化解释。" },
    ]);
  });

  it("extracts trailing knowledge draft and synthesis metadata without leaking them as blocks", () => {
    const raw = [
      `{"t":"text","md":"核心：先把事件写盘再执行副作用。"}`,
      `{"t":"knowledge","title":"事件驱动编排","aliases":["Event Orchestration"],"domain":"分布式系统","summary":"纯决策与副作用分离","keyPoints":["事件先入库"],"pitfalls":["直接在事务内发请求"],"mergeIntoNodeId":null,"suggestedLinks":[{"targetNodeId":"n1","targetTitle":"Outbox 模式","kind":"extends","reason":"配合保障可靠投递"}],"retellPassed":true}`,
      `{"t":"synthesis","summary":"整体围绕事务日志串联异步工作流。","learningPath":["事件驱动编排","Outbox 模式"],"gaps":[{"title":"幂等键设计","reason":"防止重试重复执行","prerequisiteOf":"Outbox 模式"}]}`,
    ].join("\n");

    const parsed = parseVibeLearningOutput(raw, { finalized: true });
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.knowledgeDraft).toMatchObject({
      title: "事件驱动编排",
      domain: "分布式系统",
      retellPassed: true,
    });
    expect(parsed.knowledgeDraft?.suggestedLinks[0]?.kind).toBe("extends");
    expect(parsed.synthesisMeta?.learningPath).toEqual(["事件驱动编排", "Outbox 模式"]);
    expect(parsed.synthesisMeta?.gaps[0]?.title).toBe("幂等键设计");
  });
});
