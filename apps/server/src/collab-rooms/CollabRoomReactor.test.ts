import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as CollabRoomReactor from "./CollabRoomReactor.ts";
import * as CollabRooms from "./CollabRooms.ts";

const THREAD = "thread-planner";

/** A room waiting on the Planner's turn `m-turn`, and what the Planner's session holds. */
const fixture = (reply: string) => {
  const handled: unknown[] = [];
  const projections = {
    getThreadRecords: () =>
      Effect.succeed({
        messages: [
          { id: "m-turn", role: "user", runId: "run-1", text: "your turn" },
          { id: "m-a", role: "assistant", runId: "run-1", text: "thinking..." },
          { id: "m-b", role: "assistant", runId: "run-1", text: reply },
          { id: "m-other", role: "assistant", runId: "run-9", text: "another run" },
        ],
      }),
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
        Layer.succeed(Orchestrator.OrchestratorV2, {} as never),
        Layer.succeed(ProjectionStore.ProjectionStoreV2, projections as never),
        Layer.succeed(CollabRooms.CollabRooms, rooms as never),
      ),
    ),
  );
  return { handled, layer };
};

const ended = (patch: { threadId?: string; status?: string; userMessageId?: string }) =>
  ({
    type: "run.updated",
    threadId: patch.threadId ?? THREAD,
    payload: {
      id: "run-1",
      status: patch.status ?? "completed",
      userMessageId: patch.userMessageId ?? "m-turn",
    },
  }) as never;

const react = (event: never, reply = "The outline.") => {
  const { handled, layer } = fixture(reply);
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
