/**
 * Tells a room when the run it asked a member for has ended, and what the member answered. Only
 * the run that the room's message started counts: whatever else wakes a member's session (a
 * finished background task, the user typing in it) is not a turn of the room.
 */
import type {
  CollabRoom,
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

const TERMINAL_RUN: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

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
  ) {
    const ok = run.status === "completed";
    yield* rooms.handle(roomId, {
      type: "turn_settled",
      messageId: run.userMessageId as never,
      ok,
      reply: ok ? yield* replyOf(threadId, run.id) : null,
      detail: ok ? null : run.status,
      at: yield* now,
    });
  });

  const handle: CollabRoomReactor["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type !== "run.updated" || !TERMINAL_RUN.has(event.payload.status)) return;
      const active = yield* rooms.turnOf(event.threadId);
      if (active === undefined || event.payload.userMessageId !== active.turn.messageId) return;
      yield* settle(active.roomId, event.threadId, event.payload);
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

  /** After a restart: a turn that ended while Tianshu was down has no event to wait for. */
  const reconcile = Effect.fn("CollabRoomReactor.reconcile")(function* (room: CollabRoom) {
    const turn = room.active;
    const speaker = room.members.find((member) => member.name === turn?.member);
    if (turn === null || speaker === undefined) return;
    const { runs } = yield* projections.getThreadRecords(speaker.threadId, ["runs"]);
    const run = runs.find((candidate) => candidate.userMessageId === turn.messageId);
    if (run !== undefined && TERMINAL_RUN.has(run.status)) {
      yield* settle(room.id, speaker.threadId, run);
    }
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
              { discard: true },
            ),
          ),
        ),
      );
    },
  );

  return { start, handle } satisfies CollabRoomReactor["Service"];
});

export const layer = Layer.effect(CollabRoomReactor, make);
