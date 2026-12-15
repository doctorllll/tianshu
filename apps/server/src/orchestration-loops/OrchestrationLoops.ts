/**
 * The plan → execute → review loops on threads. The state machine in `loopMachine.ts` decides
 * what happens next; this service keeps the loops (saved to `<state>/orchestration-loops.json`,
 * so a loop outlives a restart), applies events to them one thread at a time, and hands the
 * actions the machine asks for to a runner that the thread services install once they are up.
 */
// @effect-diagnostics nodeBuiltinImport:off -- a unique temporary name for the atomic save.
import * as NodeCrypto from "node:crypto";

import {
  OrchestrationLoop,
  OrchestrationLoopError,
  type OrchestrationLoopList,
  type StartOrchestrationLoopInput,
  type StartOrchestrationLoopResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import {
  type LoopAction,
  type LoopEvent,
  isActiveLoop,
  plannerInstruction,
  reviewInstruction,
  startWithPlan,
  step,
} from "./loopMachine.ts";

/** What carrying out an action produced, to record on the loop. */
export interface LoopActionOutcome {
  readonly childThreadId?: ThreadId;
  readonly taskId?: string;
}

/** Carries out one action for a loop; fails with a message the user can act on. */
export type LoopActionRunner = (
  loop: OrchestrationLoop,
  action: LoopAction,
) => Effect.Effect<LoopActionOutcome, { readonly message: string }>;

const MAX_LOOP_ROUNDS = 10;
/** Finished loops kept for the thread's history; the oldest are dropped first. */
const KEPT_LOOPS = 100;

const LoopsJson = Schema.fromJsonString(Schema.Array(OrchestrationLoop));
const decodeLoops = Schema.decodeUnknownEffect(LoopsJson);
const encodeLoops = Schema.encodeEffect(LoopsJson);

/** Where loops outlive the server; absent, they live only in memory, as in tests. */
export interface OrchestrationLoopStore {
  readonly load: Effect.Effect<ReadonlyArray<OrchestrationLoop>>;
  readonly save: (loops: ReadonlyArray<OrchestrationLoop>) => Effect.Effect<void>;
}

export class OrchestrationLoops extends Context.Service<
  OrchestrationLoops,
  {
    readonly changes: Stream.Stream<OrchestrationLoopList>;
    readonly start: (
      input: StartOrchestrationLoopInput,
    ) => Effect.Effect<StartOrchestrationLoopResult, OrchestrationLoopError>;
    /** Starts the executor on the plan that is waiting. */
    readonly confirm: (threadId: ThreadId) => Effect.Effect<void, OrchestrationLoopError>;
    readonly stop: (threadId: ThreadId) => Effect.Effect<void, OrchestrationLoopError>;
    /** Sends a mid-run interjection to the currently running executor sub-session. */
    readonly steer: (input: {
      readonly threadId: ThreadId;
      readonly text: string;
    }) => Effect.Effect<void, OrchestrationLoopError>;
    /** The thread's loop that is still going, if any. */
    readonly activeFor: (threadId: ThreadId) => Effect.Effect<OrchestrationLoop | undefined>;
    /** Applies something that happened on the thread to its loop, then carries out what follows. */
    readonly handle: (threadId: ThreadId, event: LoopEvent) => Effect.Effect<void>;
    /** Set by the service that can start sub-sessions and run threads, once it is up. */
    readonly setRunner: (run: LoopActionRunner) => Effect.Effect<void>;
    /** What the planner is told while it writes the plan; none outside that stage of a loop. */
    readonly plannerInstructionFor: (threadId: ThreadId) => Effect.Effect<string | undefined>;
    /** What the planner is asked when it wakes after its executor finished; none outside a loop. */
    readonly reviewInstructionFor: (threadId: ThreadId) => Effect.Effect<string | undefined>;
  }
>()("t3/orchestration-loops/OrchestrationLoops") {}

const sortedByStart = (loops: ReadonlyArray<OrchestrationLoop>) =>
  loops.toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));

const patched = (
  loop: OrchestrationLoop,
  patch: Partial<OrchestrationLoop>,
): OrchestrationLoop => ({
  ...loop,
  ...patch,
});

const activeIn = (loops: ReadonlyArray<OrchestrationLoop>, threadId: ThreadId) =>
  loops.find((loop) => loop.threadId === threadId && isActiveLoop(loop));

/** The thread's latest loop, if it ended blocked with an executor the user can send back in. */
const blockedIn = (loops: ReadonlyArray<OrchestrationLoop>, threadId: ThreadId) => {
  const latest = loops.findLast((loop) => loop.threadId === threadId);
  return latest?.status === "blocked" && latest.childThreadId !== null ? latest : undefined;
};

const makeWith = Effect.fn("OrchestrationLoops.make")(function* (
  store: OrchestrationLoopStore | undefined,
) {
  const loaded = store === undefined ? [] : yield* store.load;
  const state = yield* SubscriptionRef.make<ReadonlyArray<OrchestrationLoop>>(
    sortedByStart(loaded),
  );
  const runner = yield* Ref.make<LoopActionRunner | undefined>(undefined);
  const saveLock = yield* Semaphore.make(1);
  const perThread = yield* KeyedLock.make<ThreadId>();

  // Saves whatever is held when it runs, so the last save always holds the latest state.
  const persist =
    store === undefined
      ? Effect.void
      : saveLock.withPermits(1)(
          SubscriptionRef.get(state).pipe(Effect.flatMap((all) => store.save(all))),
        );

  const replace = (next: OrchestrationLoop) =>
    SubscriptionRef.update(state, (loops) => {
      const index = loops.findIndex((loop) => loop.id === next.id);
      const updated =
        index === -1 ? [...loops, next] : loops.map((loop) => (loop.id === next.id ? next : loop));
      if (updated.length <= KEPT_LOOPS) return updated;
      const drop = updated.find((loop) => !isActiveLoop(loop));
      return drop === undefined ? updated : updated.filter((loop) => loop.id !== drop.id);
    }).pipe(Effect.andThen(persist));

  const activeFor = (threadId: ThreadId) =>
    SubscriptionRef.get(state).pipe(Effect.map((loops) => activeIn(loops, threadId)));

  const blockedFor = (threadId: ThreadId) =>
    SubscriptionRef.get(state).pipe(Effect.map((loops) => blockedIn(loops, threadId)));

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const runActions = Effect.fn("OrchestrationLoops.runActions")(function* (
    start: OrchestrationLoop,
    actions: ReadonlyArray<LoopAction>,
  ) {
    let loop = start;
    for (const action of actions) {
      const run = yield* Ref.get(runner);
      const at = yield* now;
      const outcome =
        run === undefined
          ? ({
              _tag: "failure",
              message: "Tianshu is still starting up. Try again in a moment.",
            } as const)
          : yield* run(loop, action).pipe(
              Effect.map((value) => ({ _tag: "success", value }) as const),
              Effect.catch((error) =>
                Effect.succeed({ _tag: "failure", message: error.message } as const),
              ),
            );
      if (outcome._tag === "success") {
        const { childThreadId, taskId } = outcome.value;
        if (childThreadId !== undefined || taskId !== undefined) {
          loop = patched(loop, {
            ...(childThreadId === undefined ? {} : { childThreadId }),
            ...(taskId === undefined ? {} : { taskId }),
            updatedAt: at,
          });
          yield* replace(loop);
        }
        continue;
      }
      if (action.type === "stop_runs") continue;
      // A plan that could not be started goes back to waiting for the user, who may try again;
      // so does a blocked executor that could not be sent back in.
      const resumed = loop.verdicts.at(-1)?.verdict === "blocked";
      loop =
        action.type === "start_executor"
          ? patched(loop, { status: "plan_ready", round: 0, note: outcome.message, updatedAt: at })
          : action.type === "send_feedback" && resumed
            ? patched(loop, { status: "blocked", note: outcome.message, updatedAt: at })
            : patched(loop, { status: "failed", note: outcome.message, updatedAt: at });
      yield* replace(loop);
      return;
    }
  });

  const handle: OrchestrationLoops["Service"]["handle"] = (threadId, event) =>
    perThread
      .withLock(
        threadId,
        Effect.gen(function* () {
          const current =
            (yield* activeFor(threadId)) ??
            (event.type === "confirm" ? yield* blockedFor(threadId) : undefined);
          if (current === undefined) return;
          const result = step(current, event);
          if (result.loop === current) return;
          yield* replace(result.loop);
          yield* runActions(result.loop, result.actions);
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("applying an event to an orchestration loop failed", {
            threadId,
            event: event.type,
            cause,
          }),
        ),
      );

  const start: OrchestrationLoops["Service"]["start"] = (input) =>
    perThread.withLock(
      input.threadId,
      Effect.gen(function* () {
        if (input.maxRounds > MAX_LOOP_ROUNDS) {
          return yield* new OrchestrationLoopError({
            message: `A loop runs at most ${MAX_LOOP_ROUNDS} rounds.`,
          });
        }
        if ((yield* activeFor(input.threadId)) !== undefined) {
          return yield* new OrchestrationLoopError({
            message: "A loop is already running in this thread.",
          });
        }
        const at = yield* now;
        const baseLoop: OrchestrationLoop = {
          id: `loop-${NodeCrypto.randomUUID()}`,
          threadId: input.threadId,
          ...(input.mode === undefined ? {} : { mode: input.mode }),
          planner: input.planner,
          executor: input.executor,
          ...(input.explorer === undefined ? {} : { explorer: input.explorer }),
          maxRounds: input.maxRounds,
          confirmPlan: input.confirmPlan,
          status: "planning",
          round: 0,
          plan: null,
          childThreadId: null,
          taskId: null,
          verdicts: [],
          note: null,
          createdAt: at,
          updatedAt: at,
        };
        const initialPlan = input.initialPlan?.trim() ?? "";
        if (initialPlan !== "") {
          const started = startWithPlan(baseLoop, initialPlan, at);
          yield* replace(started.loop);
          yield* runActions(started.loop, started.actions);
          return { loopId: started.loop.id };
        }
        yield* replace(baseLoop);
        return { loopId: baseLoop.id };
      }),
    );

  const confirm: OrchestrationLoops["Service"]["confirm"] = Effect.fn("OrchestrationLoops.confirm")(
    function* (threadId) {
      const loop = (yield* activeFor(threadId)) ?? (yield* blockedFor(threadId));
      if (loop === undefined || (loop.status !== "plan_ready" && loop.status !== "blocked")) {
        return yield* new OrchestrationLoopError({ message: "There is no plan waiting to start." });
      }
      yield* handle(threadId, { type: "confirm", at: yield* now });
      // A start that failed puts the plan back to waiting with the reason; the user sees it.
      const after = yield* SubscriptionRef.get(state).pipe(
        Effect.map((loops) => loops.find((candidate) => candidate.id === loop.id)),
      );
      if (after?.status === "plan_ready" && after.note !== null) {
        return yield* new OrchestrationLoopError({ message: after.note });
      }
      if (loop.status === "blocked" && after?.status === "blocked" && after.note !== loop.note) {
        return yield* new OrchestrationLoopError({
          message: after.note ?? "The executor did not start.",
        });
      }
    },
  );

  const stop: OrchestrationLoops["Service"]["stop"] = Effect.fn("OrchestrationLoops.stop")(
    function* (threadId) {
      if ((yield* activeFor(threadId)) === undefined) {
        return yield* new OrchestrationLoopError({ message: "No loop is running in this thread." });
      }
      yield* handle(threadId, { type: "stop", at: yield* now });
    },
  );

  const steer: OrchestrationLoops["Service"]["steer"] = Effect.fn("OrchestrationLoops.steer")(
    function* (input) {
      const text = input.text.trim();
      if (text === "") {
        return yield* new OrchestrationLoopError({ message: "Interjection cannot be empty." });
      }
      yield* perThread.withLock(
        input.threadId,
        Effect.gen(function* () {
          const loop = yield* activeFor(input.threadId);
          if (loop === undefined || loop.status !== "executing" || loop.childThreadId === null) {
            return yield* new OrchestrationLoopError({
              message: "No executor is currently running in this thread.",
            });
          }
          const run = yield* Ref.get(runner);
          if (run === undefined) {
            return yield* new OrchestrationLoopError({
              message: "Tianshu is still starting up. Try again in a moment.",
            });
          }
          yield* run(loop, { type: "steer_executor", text }).pipe(
            Effect.mapError((error) => new OrchestrationLoopError({ message: error.message })),
          );
        }),
      );
    },
  );

  return OrchestrationLoops.of({
    changes: SubscriptionRef.changes(state),
    start,
    confirm,
    stop,
    steer,
    activeFor,
    handle,
    setRunner: Effect.fn("OrchestrationLoops.setRunner")(function* (run: LoopActionRunner) {
      yield* Ref.set(runner, run);
    }),
    plannerInstructionFor: Effect.fn("OrchestrationLoops.plannerInstructionFor")(function* (
      threadId: ThreadId,
    ) {
      const loop = yield* activeFor(threadId);
      return loop !== undefined && (loop.status === "planning" || loop.status === "plan_ready")
        ? plannerInstruction(loop.confirmPlan, loop.mode)
        : undefined;
    }),
    reviewInstructionFor: Effect.fn("OrchestrationLoops.reviewInstructionFor")(function* (
      threadId: ThreadId,
    ) {
      const loop = yield* activeFor(threadId);
      return loop !== undefined && (loop.status === "executing" || loop.status === "reviewing")
        ? reviewInstruction(loop)
        : undefined;
    }),
  });
});

/** Held in memory only. */
export const make = makeWith(undefined);

/** Loops in a JSON file, saved whole and atomically; an unreadable file starts empty. */
const fileStore = Effect.fn("OrchestrationLoops.fileStore")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const none: ReadonlyArray<OrchestrationLoop> = [];
  const load = fs.readFileString(file).pipe(
    Effect.flatMap((text) => decodeLoops(text)),
    Effect.catch((error) =>
      PlatformError.isPlatformError(error) && error.reason._tag === "NotFound"
        ? Effect.succeed(none)
        : Effect.logWarning("Could not read the orchestration loops", error).pipe(Effect.as(none)),
    ),
  );
  const save = Effect.fn("OrchestrationLoops.save")(
    function* (loops: ReadonlyArray<OrchestrationLoop>) {
      const text = yield* encodeLoops(loops);
      const temporary = `${file}.tmp-${NodeCrypto.randomUUID()}`;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(temporary, text);
      yield* fs.rename(temporary, file);
    },
    Effect.catch((error) => Effect.logWarning("Could not save the orchestration loops", error)),
  );
  return { load, save } satisfies OrchestrationLoopStore;
});

export const layer = Layer.effect(
  OrchestrationLoops,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return yield* makeWith(
      yield* fileStore(path.join(config.stateDir, "orchestration-loops.json")),
    );
  }),
);
