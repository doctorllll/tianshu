import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { VibeLearning, make } from "./VibeLearning.ts";

describe("VibeLearning service", () => {
  it.effect(
    "starts a session, streams blocks, supports followup/retell, toggleKept, and remove",
    () =>
      Effect.gen(function* () {
        const vl = yield* VibeLearning;
        const doneFirst = yield* Deferred.make<void>();
        const startedFollowup = yield* Deferred.make<void>();

        yield* vl.setRunner(({ qaId, prompt, onText }) =>
          Effect.gen(function* () {
            if (prompt.includes("系统化拆解 + 图解")) {
              yield* onText(
                `{"t":"text","md":"核心：事件驱动。"}\n{"t":"view","kind":"draw","title":"架构图","svg":"<svg viewBox=\\"0 0 600 200\\"><rect/></svg>"}\n`,
              );
              yield* Deferred.succeed(doneFirst, undefined);
              return {
                status: "completed" as const,
                text: `{"t":"text","md":"核心：事件驱动。"}\n{"t":"view","kind":"draw","title":"架构图","svg":"<svg viewBox=\\"0 0 600 200\\"><rect/></svg>"}`,
              };
            }
            if (prompt.includes("本轮任务（这是一页费曼复述检验）")) {
              return {
                status: "completed" as const,
                text: `{"t":"text","md":"核心部分讲对了。"}\n{"t":"view","kind":"draw","title":"你讲的模型","svg":"<svg viewBox=\\"0 0 600 200\\"></svg>"}`,
              };
            }
            yield* Deferred.succeed(startedFollowup, undefined);
            return yield* Effect.never.pipe(
              Effect.as({ status: "completed" as const, text: `unused-${qaId}` }),
            );
          }),
        );

        const started = yield* vl.start({
          sourceKind: "thread",
          sourceId: "thread-1",
          sourceTitle: "Architecture chat",
          selectedText: "The orchestrator emits events.",
          surroundingContext: "Full response text",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });

        yield* Deferred.await(doneFirst);
        const afterStart = yield* vl.changes.pipe(
          Stream.filter((snap) => snap.sessions[0]?.qas[0]?.status === "completed"),
          Stream.take(1),
          Stream.runHead,
        );
        expect(afterStart._tag).toBe("Some");
        const session = (yield* vl.current).sessions.find((s) => s.id === started.sessionId)!;
        expect(session.qas).toHaveLength(1);
        expect(session.qas[0]!.blocks).toHaveLength(2);

        yield* vl.toggleKept({
          sessionId: started.sessionId,
          qaId: started.qaId,
          blockIndex: 1,
          kept: true,
        });
        const keptSession = (yield* vl.current).sessions.find((s) => s.id === started.sessionId)!;
        const keptBlock = keptSession.qas[0]!.blocks[1]!;
        expect(
          keptBlock.t === "view" && keptBlock.kind === "draw" ? keptBlock.keptAt : null,
        ).toBeTruthy();

        const retell = yield* vl.ask({
          sessionId: started.sessionId,
          question: "我的理解是事件先写库再跑副作用。",
          mode: "retell",
          retellOfQaId: started.qaId,
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });
        yield* vl.changes.pipe(
          Stream.filter((snap) =>
            Boolean(
              snap.sessions[0]?.qas.some((q) => q.id === retell.qaId && q.status === "completed"),
            ),
          ),
          Stream.take(1),
          Stream.runHead,
        );

        const follow = yield* vl.ask({
          sessionId: started.sessionId,
          question: "接着讲讲为什么不直接写？",
          mode: "followup",
          anchorText: "核心：事件驱动。",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });
        yield* Deferred.await(startedFollowup);
        yield* vl.stop(started.sessionId);

        const stoppedSession = (yield* vl.current).sessions.find(
          (s) => s.id === started.sessionId,
        )!;
        const followQa = stoppedSession.qas.find((q) => q.id === follow.qaId)!;
        expect(followQa.status).toBe("stopped");

        yield* vl.remove(started.sessionId);
        expect((yield* vl.current).sessions).toEqual([]);
      }).pipe(Effect.provideServiceEffect(VibeLearning, make)),
  );

  it.effect(
    "saves concepts, promotes mastery via retell, synthesizes domains, and extracts history",
    () =>
      Effect.gen(function* () {
        const vl = yield* VibeLearning;
        const doneExplain = yield* Deferred.make<void>();
        const doneSecond = yield* Deferred.make<void>();
        const doneRetell = yield* Deferred.make<void>();
        const doneSynthesis = yield* Deferred.make<void>();

        yield* vl.setRunner(({ prompt }) =>
          Effect.gen(function* () {
            if (prompt.includes("生成领域知识全景图")) {
              yield* Deferred.succeed(doneSynthesis, undefined);
              return {
                status: "completed" as const,
                text: [
                  `{"t":"text","md":"架构主线清晰。"}`,
                  `{"t":"view","kind":"draw","title":"体系图","svg":"<svg viewBox=\\"0 0 600 200\\"></svg>"}`,
                  `{"t":"synthesis","summary":"从事件驱动到可靠投递。","learningPath":["事件溯源","Outbox 模式"],"gaps":[{"title":"幂等设计","reason":"避免重试重复副作用","prerequisiteOf":"Outbox 模式"}]}`,
                ].join("\n"),
              };
            }
            if (prompt.includes("本轮任务（这是一页费曼复述检验）")) {
              yield* Deferred.succeed(doneRetell, undefined);
              return {
                status: "completed" as const,
                text: [
                  `{"t":"text","md":"抓住了纯决策分离的关键。"}`,
                  `{"t":"view","kind":"draw","title":"你讲的模型","svg":"<svg viewBox=\\"0 0 600 200\\"></svg>"}`,
                  `{"t":"knowledge","title":"事件溯源","aliases":["Event Sourcing"],"domain":"架构","summary":"命令先落事件再执行副作用","keyPoints":["状态可重放"],"pitfalls":["容易漏掉幂等处理"],"mergeIntoNodeId":null,"suggestedLinks":[],"retellPassed":true}`,
                ].join("\n"),
              };
            }
            if (prompt.includes("Outbox")) {
              yield* Deferred.succeed(doneSecond, undefined);
              return {
                status: "completed" as const,
                text: [
                  `{"t":"text","md":"同一事务写入事件。"}`,
                  `{"t":"knowledge","title":"Outbox 模式","aliases":[],"domain":"架构","summary":"同一事务存状态与待发事件","keyPoints":["保证至少一次投递"],"pitfalls":[],"mergeIntoNodeId":null,"suggestedLinks":[],"retellPassed":null}`,
                ].join("\n"),
              };
            }
            yield* Deferred.succeed(doneExplain, undefined);
            return {
              status: "completed" as const,
              text: [
                `{"t":"text","md":"核心：事件先写入日志。"}`,
                `{"t":"view","kind":"draw","title":"事件流","svg":"<svg viewBox=\\"0 0 600 200\\"><rect/></svg>"}`,
                `{"t":"knowledge","title":"事件溯源","aliases":["Event Sourcing"],"domain":"架构","summary":"命令先落事件再执行副作用","keyPoints":["状态可重放"],"pitfalls":[],"mergeIntoNodeId":null,"suggestedLinks":[],"retellPassed":null}`,
              ].join("\n"),
            };
          }),
        );

        const s1 = yield* vl.start({
          sourceKind: "thread",
          sourceId: "thread-1",
          sourceTitle: "Architecture",
          selectedText: "Event Sourcing",
          surroundingContext: "Context",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });
        yield* Deferred.await(doneExplain);
        yield* vl.changes.pipe(
          Stream.filter((snap) =>
            Boolean(
              snap.sessions.some((s) => s.id === s1.sessionId && s.qas[0]?.status === "completed"),
            ),
          ),
          Stream.take(1),
          Stream.runHead,
        );

        const s2 = yield* vl.start({
          sourceKind: "thread",
          sourceId: "thread-2",
          sourceTitle: "Outbox",
          selectedText: "Outbox pattern",
          surroundingContext: "Context",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });
        yield* Deferred.await(doneSecond);
        yield* vl.changes.pipe(
          Stream.filter((snap) =>
            Boolean(
              snap.sessions.some((s) => s.id === s2.sessionId && s.qas[0]?.status === "completed"),
            ),
          ),
          Stream.take(1),
          Stream.runHead,
        );

        const extracted = yield* vl.extractHistory;
        expect(extracted.createdCount).toBe(2);

        const snapAfterExtract = yield* vl.current;
        const esNode = snapAfterExtract.nodes?.find((n) => n.title === "事件溯源");
        const outboxNode = snapAfterExtract.nodes?.find((n) => n.title === "Outbox 模式");
        expect(esNode).toBeDefined();
        expect(outboxNode).toBeDefined();

        const edgeRes = yield* vl.upsertEdge({
          fromId: esNode!.id,
          toId: outboxNode!.id,
          kind: "extends",
          reason: "通过 Outbox 可靠投递事件",
        });
        expect((yield* vl.current).edges).toHaveLength(1);

        yield* vl.ask({
          sessionId: s1.sessionId,
          question: "核心是只落事件不直接写副作用",
          mode: "retell",
          retellOfQaId: s1.qaId,
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });
        yield* Deferred.await(doneRetell);
        yield* vl.changes.pipe(
          Stream.filter((snap) =>
            Boolean(snap.nodes?.some((n) => n.id === esNode!.id && n.mastery === "mastered")),
          ),
          Stream.take(1),
          Stream.runHead,
        );
        const mastered = (yield* vl.current).nodes?.find((n) => n.id === esNode!.id);
        expect(mastered?.reviewCount).toBe(1);
        expect(mastered?.pitfalls).toContain("容易漏掉幂等处理");

        const syn = yield* vl.synthesizeDomain({
          domain: "架构",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
          },
        });
        yield* Deferred.await(doneSynthesis);
        yield* vl.changes.pipe(
          Stream.filter((snap) =>
            Boolean(
              snap.syntheses?.some((s) => s.id === syn.synthesisId && s.status === "completed"),
            ),
          ),
          Stream.take(1),
          Stream.runHead,
        );
        const synDoc = (yield* vl.current).syntheses?.find((s) => s.id === syn.synthesisId);
        expect(synDoc?.learningPath).toEqual(["事件溯源", "Outbox 模式"]);
        expect(synDoc?.gaps[0]?.title).toBe("幂等设计");

        yield* vl.removeEdge(edgeRes.edgeId);
        expect((yield* vl.current).edges).toEqual([]);
      }).pipe(Effect.provideServiceEffect(VibeLearning, make)),
  );
});
