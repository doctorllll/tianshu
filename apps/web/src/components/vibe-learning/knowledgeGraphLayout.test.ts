import type { VibeLearningKnowledgeEdge, VibeLearningKnowledgeNode } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildKnowledgeGraphAnalysis } from "./knowledgeGraphLayout.ts";

const makeNode = (
  id: string,
  title: string,
  domain: string,
  mastery: VibeLearningKnowledgeNode["mastery"] = "introduced",
): VibeLearningKnowledgeNode => ({
  id,
  title,
  aliases: [],
  domain,
  summary: `${title} summary`,
  keyPoints: [],
  pitfalls: [],
  mastery,
  sources: [],
  reviewCount: 0,
  createdAt: "2026-12-09T00:00:00.000Z",
  updatedAt: "2026-12-09T00:00:00.000Z",
});

describe("buildKnowledgeGraphAnalysis", () => {
  it("computes coordinates, Louvain clusters, orphan detection, and mastery colors", () => {
    const nodes = [
      makeNode("a", "事件溯源", "架构", "mastered"),
      makeNode("b", "Outbox 模式", "架构", "understood"),
      makeNode("c", "孤立概念", "前端", "introduced"),
    ];
    const edges: VibeLearningKnowledgeEdge[] = [
      {
        id: "e1",
        fromId: "a",
        toId: "b",
        kind: "extends",
        reason: "事件落盘保障",
        createdAt: "2026-12-09T00:00:00.000Z",
      },
    ];

    const analysis = buildKnowledgeGraphAnalysis({
      nodes,
      edges,
      colorMode: "mastery",
      isDark: true,
    });

    expect(analysis.graph.order).toBe(3);
    expect(analysis.graph.size).toBe(1);
    expect(analysis.orphanNodeIds).toEqual(["c"]);
    expect(Number.isFinite(analysis.graph.getNodeAttribute("a", "x"))).toBe(true);
    expect(analysis.graph.getNodeAttribute("a", "color")).toBe("#34d399");
    expect(analysis.domains).toEqual(["架构", "前端"]);
  });
});
