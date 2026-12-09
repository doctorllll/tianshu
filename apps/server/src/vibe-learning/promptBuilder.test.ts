import { describe, expect, it } from "vite-plus/test";

import { buildDomainSynthesisPrompt, buildVibeLearningPrompt } from "./promptBuilder.ts";

describe("buildVibeLearningPrompt", () => {
  const baseSession = {
    sourceKind: "thread" as const,
    sourceTitle: "Event-sourced orchestrator",
    selectedText:
      "The orchestrator decides events without doing I/O; the effect worker runs side effects afterwards.",
    surroundingContext:
      "Clients send WebSocket commands -> Orchestrator -> Event sink -> Effect worker.",
    qas: [],
  };

  it("builds explain prompt with selection, context, and theme CSS variables", () => {
    const prompt = buildVibeLearningPrompt({
      session: baseSession,
      mode: "explain",
      question: "系统化解释并画图讲清选中的这部分内容。",
    });
    expect(prompt).toContain("var(--vl-fg)");
    expect(prompt).toContain("var(--vl-accent)");
    expect(prompt).toContain(`data-step="3-3"`);
    expect(prompt).toContain("自动隐藏");
    expect(prompt).toContain("Event-sourced orchestrator");
    expect(prompt).toContain("decides events without doing I/O");
    expect(prompt).toContain("本轮任务（系统化拆解 + 图解）");
  });

  it("includes prior QA history and anchor text in followup mode", () => {
    const prompt = buildVibeLearningPrompt({
      session: {
        ...baseSession,
        qas: [
          {
            id: "qa-1",
            at: "2026-12-09T00:00:00.000Z",
            question: "讲讲这个架构",
            mode: "explain",
            blocks: [
              { t: "text", md: "核心规律：纯决策和副作用解耦。" },
              {
                t: "view",
                kind: "steps",
                title: "命令生命周期",
                steps: [{ say: "第一步进入队列" }],
                svg: '<svg viewBox="0 0 600 200"></svg>',
              },
            ],
            status: "completed",
          },
        ],
      },
      mode: "followup",
      question: "为什么不让 Orchestrator 直接写磁盘？",
      anchorText: "纯决策和副作用解耦",
    });
    expect(prompt).toContain("历史第 1 轮");
    expect(prompt).toContain("命令生命周期");
    expect(prompt).toContain("用户追问指向的片段");
    expect(prompt).toContain("纯决策和副作用解耦");
  });

  it("builds Feynman retell prompt with error/omission diagram instructions", () => {
    const prompt = buildVibeLearningPrompt({
      session: baseSession,
      mode: "retell",
      question: "我的理解是 Orchestrator 负责顺便发请求，EffectWorker 只记日志。",
      retellTarget: {
        id: "qa-1",
        at: "2026-12-09T00:00:00.000Z",
        question: "讲讲机制",
        mode: "explain",
        blocks: [{ t: "text", md: "Orchestrator 不做 I/O，outbox 驱动 EffectWorker。" }],
        status: "completed",
      },
    });
    expect(prompt).toContain("这是一页费曼复述检验");
    expect(prompt).toContain("你讲的模型");
    expect(prompt).toContain("var(--vl-contrast)");
    expect(prompt).toContain("outbox 驱动 EffectWorker");
  });

  it("injects known concepts into the prompt and formats domain synthesis prompts", () => {
    const prompt = buildVibeLearningPrompt({
      session: baseSession,
      mode: "explain",
      question: "讲讲 Outbox 模式",
      knownConcepts: [
        {
          id: "n-es",
          title: "事件溯源",
          aliases: ["Event Sourcing"],
          domain: "架构",
          summary: "只追加事件，副作用异步跑",
          keyPoints: [],
          pitfalls: [],
          mastery: "mastered",
          sources: [],
          reviewCount: 1,
          createdAt: "2026-12-09T00:00:00.000Z",
          updatedAt: "2026-12-09T00:00:00.000Z",
        },
      ],
    });
    expect(prompt).toContain("你已学过的相关概念");
    expect(prompt).toContain("id=n-es");
    expect(prompt).toContain(`{"t":"knowledge"`);

    const synthPrompt = buildDomainSynthesisPrompt({
      domain: "架构",
      nodes: [
        {
          id: "n-es",
          title: "事件溯源",
          aliases: [],
          domain: "架构",
          summary: "只追加事件，副作用异步跑",
          keyPoints: ["纯决策"],
          pitfalls: [],
          mastery: "mastered",
          sources: [],
          reviewCount: 1,
          createdAt: "2026-12-09T00:00:00.000Z",
          updatedAt: "2026-12-09T00:00:00.000Z",
        },
      ],
      edges: [],
    });
    expect(synthPrompt).toContain("生成领域知识全景图与盲区诊断");
    expect(synthPrompt).toContain(`{"t":"synthesis"`);
  });
});
