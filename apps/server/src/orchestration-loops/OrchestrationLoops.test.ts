import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationLoop, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import type { LoopAction } from "./loopMachine.ts";
import * as OrchestrationLoops from "./OrchestrationLoops.ts";

const THREAD = "thread-1" as ThreadId;
const CHILD = "child-1" as ThreadId;
const target = { providerInstanceId: "agent", model: "m", options: [] } as never;
const AT = "2026-11-30T00:00:00.000Z";

const latest = (loops: OrchestrationLoops.OrchestrationLoops["Service"]) =>
  Stream.runHead(loops.changes).pipe(
    Effect.map((value): OrchestrationLoop | undefined => Option.getOrThrow(value).at(-1)),
  );

/** A loop whose executor was blocked, with a runner that records what it was asked to do. */
const blockedLoop = Effect.fn("blockedLoop")(function* (
  onResume: (action: LoopAction) => Effect.Effect<{ taskId?: string }, { message: string }>,
) {
  const loops = yield* OrchestrationLoops.make;
  const seen: LoopAction[] = [];
  yield* loops.setRunner((_loop, action) => {
    seen.push(action);
    return action.type === "start_executor"
      ? Effect.succeed({ childThreadId: CHILD, taskId: "task-1" })
      : onResume(action);
  });
  yield* loops.start({
    threadId: THREAD,
    planner: target,
    executor: target,
    maxRounds: 3,
    confirmPlan: false,
  });
  yield* loops.handle(THREAD, { type: "plan_settled", ok: true, plan: "Plan A", at: AT });
  yield* loops.handle(THREAD, { type: "executor_settled", at: AT });
  yield* loops.handle(THREAD, {
    type: "review_settled",
    ok: true,
    text: "VERDICT: BLOCKED\nno access to the folder",
    at: AT,
  });
  return { loops, seen };
});

describe("OrchestrationLoops continuing a blocked loop", () => {
  it.effect("sends the same executor back in, and again after the next block", () =>
    Effect.gen(function* () {
      const { loops, seen } = yield* blockedLoop(() => Effect.succeed({ taskId: "task-2" }));
      assert.strictEqual((yield* latest(loops))?.status, "blocked");
      assert.isUndefined(yield* loops.activeFor(THREAD));

      yield* loops.confirm(THREAD);
      const resumed = yield* latest(loops);
      assert.strictEqual(resumed?.status, "executing");
      assert.strictEqual(resumed?.taskId, "task-2");
      assert.strictEqual(resumed?.childThreadId, CHILD);
      assert.deepStrictEqual(
        seen.map((action) => action.type),
        ["start_executor", "send_feedback"],
      );

      yield* loops.handle(THREAD, { type: "executor_settled", at: AT });
      yield* loops.handle(THREAD, {
        type: "review_settled",
        ok: true,
        text: "VERDICT: BLOCKED\nstill no access",
        at: AT,
      });
      yield* loops.confirm(THREAD);
      const tags = seen.flatMap((action) => (action.type === "send_feedback" ? [action.tag] : []));
      assert.strictEqual(tags.length, 2);
      assert.notStrictEqual(tags[0], tags[1]);
    }),
  );

  it.effect("goes back to blocked, with the reason, when the executor cannot be reached", () =>
    Effect.gen(function* () {
      const { loops } = yield* blockedLoop(() =>
        Effect.fail({ message: "The executor session is gone." }),
      );
      const error = yield* loops.confirm(THREAD).pipe(Effect.flip);
      assert.strictEqual(error.message, "The executor session is gone.");
      const after = yield* latest(loops);
      assert.strictEqual(after?.status, "blocked");
      assert.strictEqual(after?.note, "The executor session is gone.");
    }),
  );

  it.effect("has nothing to continue once the loop passed", () =>
    Effect.gen(function* () {
      const loops = yield* OrchestrationLoops.make;
      yield* loops.setRunner(() => Effect.succeed({ childThreadId: CHILD, taskId: "task-1" }));
      yield* loops.start({
        threadId: THREAD,
        planner: target,
        executor: target,
        maxRounds: 3,
        confirmPlan: false,
      });
      yield* loops.handle(THREAD, { type: "plan_settled", ok: true, plan: "Plan A", at: AT });
      yield* loops.handle(THREAD, { type: "executor_settled", at: AT });
      yield* loops.handle(THREAD, {
        type: "review_settled",
        ok: true,
        text: "VERDICT: PASS\nok",
        at: AT,
      });
      const error = yield* loops.confirm(THREAD).pipe(Effect.flip);
      assert.strictEqual(error.message, "There is no plan waiting to start.");
    }),
  );
});

describe("OrchestrationLoops direct-plan start and mid-run steer", () => {
  it.effect(
    "starts execution immediately with initialPlan and steers an executing child thread",
    () =>
      Effect.gen(function* () {
        const loops = yield* OrchestrationLoops.make;
        const seen: LoopAction[] = [];
        yield* loops.setRunner((_loop, action) => {
          seen.push(action);
          return Effect.succeed({ childThreadId: CHILD, taskId: "task-1" });
        });
        yield* loops.start({
          threadId: THREAD,
          mode: "advisor",
          planner: target,
          executor: target,
          explorer: { providerInstanceId: "agent", model: "haiku", options: [] } as never,
          maxRounds: 3,
          confirmPlan: false,
          initialPlan: "Execute approved plan directly",
        });
        const current = yield* latest(loops);
        assert.strictEqual(current?.status, "executing");
        assert.strictEqual(current?.mode, "advisor");
        assert.strictEqual(current?.plan, "Execute approved plan directly");
        assert.strictEqual(current?.childThreadId, CHILD);
        assert.strictEqual(seen[0]?.type, "start_executor");

        yield* loops.steer({ threadId: THREAD, text: "focus on error handling" });
        assert.strictEqual(seen[1]?.type, "steer_executor");
        if (seen[1]?.type === "steer_executor") {
          assert.strictEqual(seen[1].text, "focus on error handling");
        }

        // A steer failure must not terminate the running loop.
        yield* loops.setRunner(() => Effect.fail({ message: "busy right now" }));
        const steerError = yield* loops
          .steer({ threadId: THREAD, text: "try again" })
          .pipe(Effect.flip);
        assert.strictEqual(steerError.message, "busy right now");
        assert.strictEqual((yield* latest(loops))?.status, "executing");
      }),
  );
});
