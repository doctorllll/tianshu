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
            if (prompt.includes("费曼复述检验")) {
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
});
