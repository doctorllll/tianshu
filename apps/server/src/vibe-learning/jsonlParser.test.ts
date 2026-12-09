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
});
