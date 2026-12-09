import type { VibeLearningKnowledgeEdge, VibeLearningKnowledgeNode } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  findMatchingConcept,
  findNearDuplicatePairs,
  retrieveRelevantConcepts,
} from "./knowledgeRetrieval.ts";

const makeNode = (
  id: string,
  title: string,
  overrides: Partial<VibeLearningKnowledgeNode> = {},
): VibeLearningKnowledgeNode => ({
  id,
  title,
  aliases: [],
  domain: "分布式系统",
  summary: `${title} 的核心机制`,
  keyPoints: [],
  pitfalls: [],
  mastery: "introduced",
  sources: [],
  reviewCount: 0,
  createdAt: "2026-12-09T00:00:00.000Z",
  updatedAt: "2026-12-09T00:00:00.000Z",
  ...overrides,
});

describe("knowledgeRetrieval", () => {
  it("propagates relevance across graph edges via PPR without embeddings", () => {
    const nodes = [
      makeNode("n1", "事件溯源 Event Sourcing", {
        aliases: ["Event Sourcing"],
        summary: "先把事件写入日志再异步执行副作用",
      }),
      makeNode("n2", "发件箱模式 Outbox Pattern", {
        summary: "在同一个数据库事务里记录待发布事件",
      }),
      makeNode("n3", "CSS Flexbox", {
        domain: "前端",
        summary: "一维弹性布局模型",
      }),
    ];
    const edges: VibeLearningKnowledgeEdge[] = [
      {
        id: "e1",
        fromId: "n1",
        toId: "n2",
        kind: "extends",
        reason: "事件溯源常搭配 Outbox 保证事务一致性",
        createdAt: "2026-12-09T00:00:00.000Z",
      },
    ];

    const hits = retrieveRelevantConcepts("为什么 Event Sourcing 不会丢副作用？", nodes, edges, 5);
    expect(hits.map((node) => node.id)).toEqual(["n1", "n2"]);
  });

  it("matches concepts cleanly by normalized title or alias and detects near-duplicates", () => {
    const a = makeNode("n1", "事件溯源", { aliases: ["Event Sourcing"] });
    const b = makeNode("n2", "Event-Sourcing 模式", { aliases: ["事件溯源"] });
    expect(findMatchingConcept("event sourcing", [], [a])?.id).toBe("n1");

    const pairs = findNearDuplicatePairs([a, b]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.score).toBe(1);
  });
});
