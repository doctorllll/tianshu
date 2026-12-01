import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadPlans from "../plans/ThreadPlans.ts";
import * as OrchestrationLoopReactor from "./OrchestrationLoopReactor.ts";
import * as OrchestrationLoops from "./OrchestrationLoops.ts";

const THREAD = "thread-1";
const LOOP_STARTED = "2026-12-01T01:33:28.000Z";
const RUN_STARTED = "2026-12-01T01:43:17.000Z";

/** A planner thread in planning, a run that just ended, and what that run left behind. */
const fixture = (input: {
  readonly triggeredBy: "user" | "agent";
  readonly reply: string;
  readonly keptPlan?: { readonly markdown: string; readonly updatedAt: string };
}) => {
  const events: unknown[] = [];
  const projections = {
    getThreadRecords: () =>
      Effect.succeed({
        messages: [
          {
            id: "m-trigger",
            role: "user",
            createdBy: input.triggeredBy,
            runId: "run-2",
            text: "x",
          },
          { id: "m-reply", role: "assistant", runId: "run-2", text: input.reply },
        ],
        plans: [],
      }),
  };
  const loops = {
    activeFor: () =>
      Effect.succeed({
        id: "loop-1",
        threadId: THREAD,
        status: "planning",
        createdAt: LOOP_STARTED,
      }),
    handle: (_thread: string, event: unknown) => Effect.sync(() => void events.push(event)),
  };
  const plans = {
    read: () =>
      input.keptPlan === undefined
        ? Effect.fail("none" as const)
        : Effect.succeed({ source: "fastctx", version: 1, ...input.keptPlan }),
  };
  const layer = OrchestrationLoopReactor.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Orchestrator.OrchestratorV2, {} as never),
        Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
        Layer.succeed(OrchestrationLoops.OrchestrationLoops, loops as never),
        Layer.succeed(ThreadPlans.ThreadPlans, plans as never),
      ),
    ),
  );
  const ended = {
    type: "run.updated",
    threadId: THREAD,
    payload: {
      id: "run-2",
      threadId: THREAD,
      status: "completed",
      userMessageId: "m-trigger",
      requestedAt: DateTime.makeUnsafe(RUN_STARTED),
    },
  } as never;
  return { events, layer, ended };
};

const settle = (input: Parameters<typeof fixture>[0]) => {
  const { events, layer, ended } = fixture(input);
  return Effect.gen(function* () {
    const reactor = yield* OrchestrationLoopReactor.OrchestrationLoopReactor;
    yield* reactor.handle(ended);
    return events;
  }).pipe(Effect.provide(layer));
};

it.effect("does not take a passing remark from a woken planner as the plan", () =>
  Effect.gen(function* () {
    const events = yield* settle({
      triggeredBy: "agent",
      reply: "Plan points ready, writing the plan file.",
    });
    assert.deepStrictEqual(events, []);
  }),
);

it.effect("settles a woken planner's run on a plan it wrote since the loop began", () =>
  Effect.gen(function* () {
    const events = yield* settle({
      triggeredBy: "agent",
      reply: "Plan written.",
      // Before this run began, after the loop did: the earlier run wrote it.
      keptPlan: { markdown: "THE PLAN", updatedAt: "2026-12-01T01:43:00.000Z" },
    });
    assert.deepStrictEqual(
      events.map((event) => ({
        type: (event as { type: string }).type,
        plan: (event as { plan: string }).plan,
      })),
      [{ type: "plan_settled", plan: "THE PLAN" }],
    );
  }),
);

it.effect("still takes the last reply from a run the user started when nothing else is kept", () =>
  Effect.gen(function* () {
    const events = yield* settle({ triggeredBy: "user", reply: "1. Do the thing." });
    assert.deepStrictEqual(
      events.map((event) => (event as { plan: string }).plan),
      ["1. Do the thing."],
    );
  }),
);

it.effect("ignores a plan kept from before the loop began", () =>
  Effect.gen(function* () {
    const events = yield* settle({
      triggeredBy: "agent",
      reply: "Carrying on.",
      keptPlan: { markdown: "OLD PLAN", updatedAt: "2026-11-30T08:00:00.000Z" },
    });
    assert.deepStrictEqual(events, []);
  }),
);
