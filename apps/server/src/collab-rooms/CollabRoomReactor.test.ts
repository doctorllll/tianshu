import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as CollabRoomReactor from "./CollabRoomReactor.ts";
import * as CollabRooms from "./CollabRooms.ts";

const THREAD = "thread-planner";

/** A room waiting on the Planner's turn `m-turn`, and what the Planner's session holds. */
const fixture = (
  reply: string,
  options?: {
    readonly runs?: ReadonlyArray<Record<string, unknown>>;
    readonly messages?: ReadonlyArray<Record<string, unknown>>;
    /** Stands in for the server: the runs it holds now, and a continuation it still has queued. */
    readonly currentRuns?: () => ReadonlyArray<Record<string, unknown>>;
    readonly continuationPending?: (runId: string) => boolean;
    readonly awaitContinuation?: Effect.Effect<void>;
  },
) => {
  const handled: unknown[] = [];
  const defaultMessages = [
    { id: "m-turn", role: "user", runId: "run-1", text: "your turn" },
    { id: "m-a", role: "assistant", runId: "run-1", text: "thinking..." },
    { id: "m-b", role: "assistant", runId: "run-1", text: reply },
    { id: "m-other", role: "assistant", runId: "run-9", text: "another run" },
  ];
  const projections = {
    getThreadRecords: () =>
      Effect.sync(() => ({
        runs: options?.currentRuns?.() ?? options?.runs ?? [],
        messages: options?.messages ?? defaultMessages,
      })),
  };
  const engine = {
    restartContinuationPending: (run: { readonly id: string }) =>
      Effect.succeed(options?.continuationPending?.(run.id) ?? false),
    awaitRestartContinuation: () => options?.awaitContinuation ?? Effect.void,
  };
  const rooms = {
    turnOf: (threadId: string) =>
      Effect.succeed(
        threadId === THREAD
          ? { roomId: "room-1", turn: { member: "Planner", messageId: "m-turn" } }
          : undefined,
      ),
    handle: (roomId: string, event: unknown) =>
      Effect.sync(() => void handled.push({ roomId, event })),
    all: Effect.succeed([]),
  };
  const layer = CollabRoomReactor.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Orchestrator.OrchestratorV2, engine as never),
        Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
        Layer.succeed(CollabRooms.CollabRooms, rooms as never),
      ),
    ),
  );
  return { handled, layer };
};

const ended = (patch: {
  id?: string;
  threadId?: string;
  status?: string;
  userMessageId?: string;
  restartContinuationOfRunId?: string;
}) =>
  ({
    type: "run.updated",
    threadId: patch.threadId ?? THREAD,
    payload: {
      id: patch.id ?? "run-1",
      status: patch.status ?? "completed",
      userMessageId: patch.userMessageId ?? "m-turn",
      ...(patch.restartContinuationOfRunId === undefined
        ? {}
        : { restartContinuationOfRunId: patch.restartContinuationOfRunId }),
    },
  }) as never;

const react = (event: never, reply = "The outline.", options?: Parameters<typeof fixture>[1]) => {
  const { handled, layer } = fixture(reply, options);
  return Effect.gen(function* () {
    const reactor = yield* CollabRoomReactor.CollabRoomReactor;
    yield* reactor.handle(event);
    return handled as Array<{ roomId: string; event: Record<string, unknown> }>;
  }).pipe(Effect.provide(layer));
};

it.effect("gives the room the member's last reply of the run it asked for", () =>
  Effect.gen(function* () {
    const handled = yield* react(ended({}));
    assert.strictEqual(handled.length, 1);
    assert.strictEqual(handled[0]!.roomId, "room-1");
    assert.deepInclude(handled[0]!.event, {
      type: "turn_settled",
      messageId: "m-turn",
      ok: true,
      reply: "The outline.",
    });
  }),
);

it.effect("reports a run that did not complete, with how it ended", () =>
  Effect.gen(function* () {
    const handled = yield* react(ended({ status: "failed" }));
    assert.deepInclude(handled[0]!.event, { ok: false, reply: null, detail: "failed" });
  }),
);

it.effect("ignores other runs of the member's session, other sessions, and runs still going", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* react(ended({ userMessageId: "m-someone-typed" })), []);
    assert.deepStrictEqual(yield* react(ended({ threadId: "thread-elsewhere" })), []);
    assert.deepStrictEqual(yield* react(ended({ status: "running" })), []);
  }),
);

it.effect(
  "waits for a restart continuation chain instead of failing on the cancelled run, and settles on completion",
  () =>
    Effect.gen(function* () {
      const runs = [
        { id: "run-1", status: "cancelled", userMessageId: "m-turn" },
        {
          id: "run-2",
          status: "cancelled",
          userMessageId: "m-restart-1",
          restartContinuationOfRunId: "run-1",
        },
        {
          id: "run-3",
          status: "completed",
          userMessageId: "m-restart-2",
          restartContinuationOfRunId: "run-2",
        },
      ];
      const messages = [
        { id: "m-turn", role: "user", runId: "run-1", text: "your turn" },
        { id: "m-r3", role: "assistant", runId: "run-3", text: "Resumed and finished." },
      ];

      // Cancelled original run with continuation -> ignored so the room keeps waiting.
      assert.deepStrictEqual(
        yield* react(ended({ id: "run-1", status: "cancelled" }), "unused", { runs, messages }),
        [],
      );

      // Completed chained continuation -> settles the room for `m-turn` with run-3's reply.
      const settled = yield* react(
        ended({
          id: "run-3",
          status: "completed",
          userMessageId: "m-restart-2",
          restartContinuationOfRunId: "run-2",
        }),
        "unused",
        { runs, messages },
      );
      assert.strictEqual(settled.length, 1);
      assert.deepInclude(settled[0]!.event, {
        type: "turn_settled",
        messageId: "m-turn",
        ok: true,
        reply: "Resumed and finished.",
      });

      // Cancelled run without any continuation -> settles as cancelled.
      const cancelledAlone = yield* react(ended({ id: "run-1", status: "cancelled" }), "unused", {
        runs: [{ id: "run-1", status: "cancelled", userMessageId: "m-turn" }],
        messages,
      });
      assert.deepInclude(cancelledAlone[0]!.event, {
        type: "turn_settled",
        messageId: "m-turn",
        ok: false,
        reply: null,
        detail: "cancelled",
      });
    }),
);

it.effect("reconciles every finished branch among parallel activeTurns", () =>
  Effect.gen(function* () {
    const handled: unknown[] = [];
    const settledDone = yield* Deferred.make<void>();
    const parallelRoom = {
      id: "room-1",
      projectId: "project-1",
      title: "Parallel room",
      members: [
        { name: "Planner", strength: "", threadId: "thread-planner", introduced: true, seen: 1 },
        { name: "Writer", strength: "", threadId: "thread-writer", introduced: true, seen: 1 },
      ],
      messages: [],
      status: "running",
      active: { member: "Planner", messageId: "m-p" },
      activeTurns: [
        { member: "Planner", messageId: "m-p" },
        { member: "Writer", messageId: "m-w" },
      ],
      queue: [],
      hops: 0,
      maxHops: 4,
      lastSpeaker: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const projections = {
      getThreadRecords: (threadId: string) =>
        Effect.succeed(
          threadId === "thread-planner"
            ? {
                runs: [{ id: "run-p", status: "completed", userMessageId: "m-p" }],
                messages: [{ id: "m-p-reply", role: "assistant", runId: "run-p", text: "Plan ok" }],
              }
            : {
                runs: [{ id: "run-w", status: "running", userMessageId: "m-w" }],
                messages: [],
              },
        ),
    };
    const rooms = {
      turnOf: () => Effect.void,
      handle: (roomId: string, event: unknown) =>
        Effect.sync(() => void handled.push({ roomId, event })).pipe(
          Effect.andThen(Deferred.succeed(settledDone, undefined)),
        ),
      all: Effect.succeed([parallelRoom]),
    };
    const layer = CollabRoomReactor.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Orchestrator.OrchestratorV2, {
            streamDomainEvents: Stream.empty,
            restartContinuationPending: () => Effect.succeed(false),
            awaitRestartContinuation: () => Effect.void,
          } as never),
          Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
          Layer.succeed(CollabRooms.CollabRooms, rooms as never),
        ),
      ),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const reactor = yield* CollabRoomReactor.CollabRoomReactor;
        yield* reactor.start();
        yield* Deferred.await(settledDone);
      }).pipe(Effect.provide(layer)),
    );
    assert.strictEqual(handled.length, 1);
    assert.deepInclude((handled[0] as { event: Record<string, unknown> }).event, {
      type: "turn_settled",
      messageId: "m-p",
      ok: true,
      reply: "Plan ok",
    });
  }),
);

/** Lets a fiber the reactor left running get to its end. */
const settleDown = Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, {
  discard: true,
});

it.effect(
  "waits for a continuation still queued for a cut-short run, and keeps waiting if one starts",
  () =>
    Effect.gen(function* () {
      const decided = yield* Deferred.make<void>();
      let runs: ReadonlyArray<Record<string, unknown>> = [
        { id: "run-1", status: "cancelled", userMessageId: "m-turn" },
      ];
      const { handled, layer } = fixture("unused", {
        currentRuns: () => runs,
        continuationPending: (runId) => runId === "run-1",
        awaitContinuation: Deferred.await(decided),
      });
      yield* Effect.gen(function* () {
        const reactor = yield* CollabRoomReactor.CollabRoomReactor;
        yield* reactor.handle(ended({ id: "run-1", status: "cancelled" }));
        yield* settleDown;
        // The cancelled run does not end the turn while its continuation is still queued.
        assert.deepStrictEqual(handled, []);
        runs = [
          ...runs,
          {
            id: "run-2",
            status: "running",
            userMessageId: "m-restart",
            restartContinuationOfRunId: "run-1",
          },
        ];
        yield* Deferred.succeed(decided, undefined);
        yield* settleDown;
        // The continuation is going on: its own end settles the turn.
        assert.deepStrictEqual(handled, []);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect("settles a cut-short run as it ended once no continuation came of it", () =>
  Effect.gen(function* () {
    const decided = yield* Deferred.make<void>();
    const { handled, layer } = fixture("unused", {
      runs: [{ id: "run-1", status: "cancelled", userMessageId: "m-turn" }],
      continuationPending: (runId) => runId === "run-1",
      awaitContinuation: Deferred.await(decided),
    });
    yield* Effect.gen(function* () {
      const reactor = yield* CollabRoomReactor.CollabRoomReactor;
      yield* reactor.handle(ended({ id: "run-1", status: "cancelled" }));
      yield* settleDown;
      assert.deepStrictEqual(handled, []);
      yield* Deferred.succeed(decided, undefined);
      yield* settleDown;
    }).pipe(Effect.provide(layer));
    assert.strictEqual(handled.length, 1);
    assert.deepInclude((handled[0] as { event: Record<string, unknown> }).event, {
      type: "turn_settled",
      messageId: "m-turn",
      ok: false,
      detail: "cancelled",
    });
  }),
);

it.effect(
  "after a restart, a turn the restart cut short waits for its continuation instead of failing",
  () =>
    Effect.gen(function* () {
      const handled: unknown[] = [];
      const settledDone = yield* Deferred.make<void>();
      let runs: ReadonlyArray<Record<string, unknown>> = [
        { id: "run-1", status: "cancelled", userMessageId: "m-p" },
      ];
      const room = {
        id: "room-1",
        projectId: "project-1",
        title: "Restarted room",
        members: [
          { name: "Planner", strength: "", threadId: "thread-planner", introduced: true, seen: 1 },
        ],
        messages: [],
        status: "running",
        active: { member: "Planner", messageId: "m-p" },
        activeTurns: [{ member: "Planner", messageId: "m-p" }],
        queue: [],
        hops: 0,
        maxHops: 4,
        lastSpeaker: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      };
      const projections = {
        getThreadRecords: () =>
          Effect.sync(() => ({
            runs,
            messages: [
              { id: "m-p2-reply", role: "assistant", runId: "run-2", text: "Picked it up again" },
            ],
          })),
      };
      const rooms = {
        turnOf: () => Effect.void,
        handle: (roomId: string, event: unknown) =>
          Effect.sync(() => void handled.push({ roomId, event })).pipe(
            Effect.andThen(Deferred.succeed(settledDone, undefined)),
          ),
        all: Effect.succeed([room]),
      };
      const layer = CollabRoomReactor.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(Orchestrator.OrchestratorV2, {
              streamDomainEvents: Stream.empty,
              restartContinuationPending: (run: { readonly id: string }) =>
                Effect.succeed(run.id === "run-1"),
              // The server continues the run, and the continuation finishes, while the room waits.
              awaitRestartContinuation: () =>
                Effect.sync(() => {
                  runs = [
                    ...runs,
                    {
                      id: "run-2",
                      status: "completed",
                      userMessageId: "m-restart",
                      restartContinuationOfRunId: "run-1",
                    },
                  ];
                }),
            } as never),
            Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
            Layer.succeed(CollabRooms.CollabRooms, rooms as never),
          ),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const reactor = yield* CollabRoomReactor.CollabRoomReactor;
          yield* reactor.start();
          yield* Deferred.await(settledDone);
        }).pipe(Effect.provide(layer)),
      );
      assert.strictEqual(handled.length, 1);
      assert.deepInclude((handled[0] as { event: Record<string, unknown> }).event, {
        type: "turn_settled",
        messageId: "m-p",
        ok: true,
        reply: "Picked it up again",
      });
    }),
);
