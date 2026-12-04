/**
 * Tells a room when the run it asked a member for has ended, and what the member answered. Only
 * the run that the room's message started counts: whatever else wakes a member's session (a
 * finished background task, the user typing in it) is not a turn of the room.
 */
import type {
  CollabRoom,
  CollabRoomTurn,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as CollabRooms from "./CollabRooms.ts";
import { activeTurnsOf } from "./roomMachine.ts";

const TERMINAL_RUN: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

const latestRestartContinuation = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  root: OrchestrationV2Run,
): OrchestrationV2Run => {
  let current = root;
  for (let hops = 0; hops < runs.length; hops++) {
    const next = runs.find((candidate) => candidate.restartContinuationOfRunId === current.id);
    if (next === undefined) break;
    current = next;
  }
  return current;
};

const belongsToTurn = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  run: OrchestrationV2Run,
  messageId: string,
): boolean => {
  let current: OrchestrationV2Run | undefined = run;
  for (let hops = 0; hops <= runs.length && current !== undefined; hops++) {
    if (current.userMessageId === messageId) return true;
    const parentId: string | undefined = current.restartContinuationOfRunId;
    if (parentId === undefined) return false;
    current = runs.find((candidate) => candidate.id === parentId);
  }
  return false;
};

const hasRestartContinuation = (runs: ReadonlyArray<OrchestrationV2Run>, runId: string): boolean =>
  runs.some((candidate) => candidate.restartContinuationOfRunId === runId);

export class CollabRoomReactor extends Context.Service<
  CollabRoomReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/collab-rooms/CollabRoomReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const rooms = yield* CollabRooms.CollabRooms;

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  /** The member's last reply of the run. */
  const replyOf = Effect.fn("CollabRoomReactor.replyOf")(function* (
    threadId: ThreadId,
    runId: OrchestrationV2Run["id"],
  ) {
    const records = yield* projections.getThreadRecords(threadId, ["messages"], {
      messageRunIds: [runId],
    });
    const reply = (records.messages ?? [])
      .filter(
        (message) =>
          message.role === "assistant" && message.runId === runId && message.text.trim() !== "",
      )
      .at(-1);
    return reply?.text ?? null;
  });

  const settle = Effect.fn("CollabRoomReactor.settle")(function* (
    roomId: string,
    threadId: ThreadId,
    run: OrchestrationV2Run,
    turnMessageId: CollabRoomTurn["messageId"],
  ) {
    const ok = run.status === "completed";
    yield* rooms.handle(roomId, {
      type: "turn_settled",
      messageId: turnMessageId,
      ok,
      reply: ok ? yield* replyOf(threadId, run.id) : null,
      detail: ok ? null : run.status,
      at: yield* now,
    });
  });

  /**
   * A run cut short by a restart or a lost process may still be continued: the continuation is
   * queued before the run's end reaches the room, and only runs once the server is up again.
   * After it has been decided, the latest run of the chain says how the turn went.
   */
  const afterContinuation = Effect.fn("CollabRoomReactor.afterContinuation")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ) {
    yield* engine.awaitRestartContinuation(run);
    const records = yield* projections.getThreadRecords(threadId, ["runs"]);
    const runs = records.runs ?? [];
    return latestRestartContinuation(
      runs,
      runs.find((candidate) => candidate.id === run.id) ?? run,
    );
  });

  /** Settles the turn once a continuation queued for its run has been decided, unless it goes on. */
  const settleAfterContinuation = Effect.fn("CollabRoomReactor.settleAfterContinuation")(
    function* (
      roomId: string,
      threadId: ThreadId,
      run: OrchestrationV2Run,
      turnMessageId: CollabRoomTurn["messageId"],
    ) {
      const latest = yield* afterContinuation(threadId, run);
      // A continuation still going settles the turn through its own end.
      if (TERMINAL_RUN.has(latest.status)) yield* settle(roomId, threadId, latest, turnMessageId);
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("a collaboration room could not wait for a continued turn", { cause }),
        ),
      ),
  );

  const handle: CollabRoomReactor["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type !== "run.updated" || !TERMINAL_RUN.has(event.payload.status)) return;
      const active = yield* rooms.turnOf(event.threadId);
      if (active === undefined) return;
      const matchesTurnMessage = event.payload.userMessageId === active.turn.messageId;
      if (!matchesTurnMessage && event.payload.restartContinuationOfRunId === undefined) return;

      let runs: ReadonlyArray<OrchestrationV2Run> | undefined;
      if (!matchesTurnMessage) {
        runs = (yield* projections.getThreadRecords(event.threadId, ["runs"])).runs ?? [];
        if (!belongsToTurn(runs, event.payload, active.turn.messageId)) return;
      }
      // Waiting here would hold up every other room, so the wait goes on by itself.
      if (yield* engine.restartContinuationPending(event.payload)) {
        yield* Effect.forkDetach(
          settleAfterContinuation(
            active.roomId,
            event.threadId,
            event.payload,
            active.turn.messageId,
          ),
        );
        return;
      }
      if (event.payload.status === "cancelled") {
        runs ??= (yield* projections.getThreadRecords(event.threadId, ["runs"])).runs ?? [];
        if (hasRestartContinuation(runs, event.payload.id)) return;
      }
      yield* settle(active.roomId, event.threadId, event.payload, active.turn.messageId);
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("a collaboration room could not react to an event", {
            eventType: event.type,
            cause,
          }),
        ),
      ),
  );

  /**
   * After a restart: a turn that ended while Tianshu was down has no event to wait for. A turn the
   * restart itself cut short is only over once its continuation has been decided.
   */
  const reconcile = Effect.fn("CollabRoomReactor.reconcile")(function* (room: CollabRoom) {
    yield* Effect.forEach(
      activeTurnsOf(room),
      Effect.fnUntraced(function* (turn) {
        const speaker = room.members.find((member) => member.name === turn.member);
        if (speaker === undefined) return;
        const records = yield* projections.getThreadRecords(speaker.threadId, ["runs"]);
        const runs = records.runs ?? [];
        const root = runs.find((candidate) => candidate.userMessageId === turn.messageId);
        if (root === undefined) return;
        const latest = latestRestartContinuation(runs, root);
        if (!TERMINAL_RUN.has(latest.status)) return;
        if (yield* engine.restartContinuationPending(latest)) {
          yield* settleAfterContinuation(room.id, speaker.threadId, latest, turn.messageId);
          return;
        }
        yield* settle(room.id, speaker.threadId, latest, turn.messageId);
      }),
      { concurrency: "unbounded", discard: true },
    );
  });

  const start: CollabRoomReactor["Service"]["start"] = Effect.fn("CollabRoomReactor.start")(
    function* () {
      yield* forkParked(
        Stream.runForEach(engine.streamDomainEvents, (event) => handle(event)).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("collaboration room event stream failed", { cause }),
          ),
        ),
      );
      yield* forkParked(
        rooms.all.pipe(
          Effect.flatMap((all) =>
            Effect.forEach(
              all.filter((room) => room.status === "running"),
              (room) =>
                reconcile(room).pipe(
                  Effect.catchCause((cause) =>
                    Effect.logWarning("catching up a collaboration room failed", {
                      roomId: room.id,
                      cause,
                    }),
                  ),
                ),
              { concurrency: "unbounded", discard: true },
            ),
          ),
        ),
      );
    },
  );

  return { start, handle } satisfies CollabRoomReactor["Service"];
});

export const layer = Layer.effect(CollabRoomReactor, make);
