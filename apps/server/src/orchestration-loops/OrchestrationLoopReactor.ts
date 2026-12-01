/**
 * Turns what happens on threads into events for their loops: the planner's run ended (a plan to
 * hold, or a review to read), or the executor's task reached a terminal state. The decisions
 * themselves belong to the state machine; this only recognises the moments.
 */
import type {
  OrchestrationLoop,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadPlans from "../plans/ThreadPlans.ts";
import { planOfRun } from "./loopMachine.ts";
import * as OrchestrationLoops from "./OrchestrationLoops.ts";

const TERMINAL_RUN: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);
const TERMINAL_TASK: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);

export class OrchestrationLoopReactor extends Context.Service<
  OrchestrationLoopReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/orchestration-loops/OrchestrationLoopReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const loops = yield* OrchestrationLoops.OrchestrationLoops;
  const threadPlans = yield* ThreadPlans.ThreadPlans;

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  /** What the run produced: the plan it proposed, and its last reply. */
  const runOutput = Effect.fn("OrchestrationLoopReactor.runOutput")(function* (
    threadId: ThreadId,
    runId: OrchestrationV2Run["id"],
  ) {
    const records = yield* projections.getThreadRecords(threadId, ["messages", "plans"], {
      messageRunIds: [runId],
    });
    const plan = (records.plans ?? [])
      .filter(
        (artifact) =>
          artifact.kind === "proposed_plan" &&
          artifact.runId === runId &&
          artifact.status !== "superseded" &&
          artifact.markdown.trim() !== "",
      )
      .at(-1);
    const reply = (records.messages ?? [])
      .filter(
        (message) =>
          message.role === "assistant" && message.runId === runId && message.text.trim() !== "",
      )
      .at(-1);
    return {
      plan: plan !== undefined && plan.kind === "proposed_plan" ? plan.markdown : null,
      reply: reply?.text ?? null,
    };
  });

  /**
   * The plan the thread's agent keeps (fastctx, DSH, Antigravity or Tianshu's own), when it was
   * written during this run. Agents that plan outside the chat leave nothing in it to take.
   */
  const keptPlan = Effect.fn("OrchestrationLoopReactor.keptPlan")(function* (
    threadId: ThreadId,
    since: number,
  ) {
    const plan = yield* threadPlans.read(threadId).pipe(Effect.option);
    if (Option.isNone(plan)) return null;
    const { markdown, updatedAt } = plan.value;
    if (markdown.trim() === "" || updatedAt === null) return null;
    return Date.parse(updatedAt) >= since ? markdown : null;
  });

  /** True when something other than the user started the run, such as a finished background task. */
  const isWakeRun = Effect.fn("OrchestrationLoopReactor.isWakeRun")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ) {
    if (run.userMessageId === null) return false;
    const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageIds: [run.userMessageId],
    });
    const trigger = messages.find((message) => message.id === run.userMessageId);
    return trigger !== undefined && trigger.createdBy !== "user";
  });

  /**
   * True for the run Tianshu started to wake the planner after the executor's task ended, not
   * for the planner's own earlier run (which updates again when its task ends).
   */
  const isWakeForTask = Effect.fn("OrchestrationLoopReactor.isWakeForTask")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    taskId: string,
  ) {
    if (run.userMessageId === null) return false;
    const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageIds: [run.userMessageId],
    });
    const wake = messages.find((message) => message.id === run.userMessageId)?.delegatedCompletion;
    return wake !== undefined && wake.taskIds.some((id) => id === taskId);
  });

  const settleRun = Effect.fn("OrchestrationLoopReactor.settleRun")(function* (
    loop: OrchestrationLoop,
    run: OrchestrationV2Run,
  ) {
    const ok = run.status === "completed";
    if (loop.status === "planning" || loop.status === "plan_ready") {
      const output = yield* runOutput(loop.threadId, run.id);
      // The proposed plan first, then the plan the agent kept, and only then its last reply.
      // A wake run may hold a plan written any time since the loop began; a user run, one from
      // this run.
      const wake = yield* isWakeRun(loop.threadId, run);
      const plan = planOfRun({
        wake,
        proposed: output.plan,
        kept: yield* keptPlan(
          loop.threadId,
          wake ? Date.parse(loop.createdAt) : DateTime.toEpochMillis(run.requestedAt),
        ),
        reply: output.reply,
      });
      // The planner is still working after a background task: wait for its real plan.
      if (wake && plan === null) return;
      yield* loops.handle(loop.threadId, {
        type: "plan_settled",
        ok,
        plan,
        at: yield* now,
      });
      return;
    }
    if (loop.status === "reviewing" && loop.taskId !== null) {
      if (!(yield* isWakeForTask(loop.threadId, run, loop.taskId))) return;
      const output = yield* runOutput(loop.threadId, run.id);
      yield* loops.handle(loop.threadId, {
        type: "review_settled",
        ok,
        text: output.reply ?? "",
        at: yield* now,
      });
    }
  });

  const handle: OrchestrationLoopReactor["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "run.updated") {
        if (!TERMINAL_RUN.has(event.payload.status)) return;
        const loop = yield* loops.activeFor(event.threadId);
        if (loop === undefined) return;
        yield* settleRun(loop, event.payload);
        return;
      }
      if (event.type === "subagent.updated") {
        const task = event.payload;
        if (task.origin !== "app_owned" || !TERMINAL_TASK.has(task.status)) return;
        const loop = yield* loops.activeFor(task.threadId);
        if (loop === undefined || loop.status !== "executing" || loop.taskId !== task.id) return;
        yield* loops.handle(loop.threadId, { type: "executor_settled", at: yield* now });
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("an orchestration loop could not react to an event", {
            threadId: event.threadId,
            eventType: event.type,
            cause,
          }),
        ),
      ),
  );

  const threadOf = (event: OrchestrationV2DomainEvent): ThreadId | null => {
    switch (event.type) {
      case "run.updated":
        return event.threadId;
      case "subagent.updated":
        return event.payload.threadId;
      default:
        return null;
    }
  };

  /** After a restart: an executor that finished while Tianshu was down has no event to wait for. */
  const reconcile = Effect.fn("OrchestrationLoopReactor.reconcile")(function* (
    loop: OrchestrationLoop,
  ) {
    if (loop.status !== "executing" || loop.taskId === null || loop.childThreadId === null) return;
    const { subagents } = yield* projections.getThreadRecords(loop.threadId, ["subagents"], {
      subagentIds: [loop.taskId as never],
    });
    const task = subagents.find((candidate) => candidate.id === loop.taskId);
    if (task !== undefined && TERMINAL_TASK.has(task.status)) {
      yield* loops.handle(loop.threadId, { type: "executor_settled", at: yield* now });
    }
  });

  const start: OrchestrationLoopReactor["Service"]["start"] = Effect.fn(
    "OrchestrationLoopReactor.start",
  )(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) => {
        const threadId = threadOf(event);
        return threadId === null ? Effect.void : handle(event);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration loop event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      Stream.runHead(loops.changes).pipe(
        Effect.flatMap((all) =>
          Effect.forEach(
            (all._tag === "Some" ? all.value : []).filter((loop) => loop.status === "executing"),
            (loop) =>
              reconcile(loop).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("catching up an orchestration loop failed", {
                    loopId: loop.id,
                    cause,
                  }),
                ),
              ),
            { discard: true },
          ),
        ),
      ),
    );
  });

  return { start, handle } satisfies OrchestrationLoopReactor["Service"];
});

export const layer = Layer.effect(OrchestrationLoopReactor, make);
