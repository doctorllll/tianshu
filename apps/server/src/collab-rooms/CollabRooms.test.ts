import { assert, it } from "@effect/vitest";
import type { ChatAttachment } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import * as CollabRooms from "./CollabRooms.ts";

const AT = "2026-12-01T00:00:00.000Z";
const selection = { instanceId: "agent", model: "m", options: [] } as never;
const input = {
  projectId: "project-1" as never,
  title: "Book club",
  maxHops: 3,
  members: [
    { name: "Planner", strength: "plans", modelSelection: selection },
    { name: "Writer", strength: "", modelSelection: selection },
  ],
};

/** The rooms service with a runner that records what it was asked and can be made to fail. */
const setup = (
  options: {
    failCreateAt?: number;
    failSendTo?: string;
    failAttach?: string;
    steerResult?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const rooms = yield* CollabRooms.make;
    const calls = {
      created: [] as string[],
      attached: [] as string[],
      deleted: [] as string[],
      claimed: [] as Array<ReadonlyArray<ChatAttachment>>,
      sent: [] as Array<{
        member: string;
        text: string;
        attachments?: ReadonlyArray<ChatAttachment>;
      }>,
      steered: [] as Array<{
        member: string;
        text: string;
        attachments?: ReadonlyArray<ChatAttachment>;
      }>,
      stopped: [] as string[],
    };
    yield* rooms.setRunner({
      createThread: ({ index, member }) =>
        options.failCreateAt === index
          ? Effect.fail({ message: "no such model" })
          : Effect.sync(() => {
              calls.created.push(member.name);
              return `thread-${index}` as never;
            }),
      attachThread: ({ threadId }) =>
        options.failAttach === threadId
          ? Effect.fail({ message: "session is gone" })
          : Effect.sync(() => {
              calls.attached.push(threadId);
              return threadId;
            }),
      deleteThread: (threadId) => Effect.sync(() => void calls.deleted.push(threadId)),
      claimAttachments: ({ roomId, attachments }) =>
        Effect.sync(() => {
          calls.claimed.push(attachments);
          return attachments.map((attachment, index) => ({
            ...attachment,
            id: `${roomId}-claimed-${index}` as never,
          }));
        }),
      sendTurn: ({ member, text, attachments }) =>
        options.failSendTo === member.name
          ? Effect.fail({ message: "session is gone" })
          : Effect.sync(
              () =>
                void calls.sent.push({
                  member: member.name,
                  text,
                  ...(attachments ? { attachments } : {}),
                }),
            ),
      steerTurn: ({ member, text, attachments }) =>
        Effect.sync(() => {
          calls.steered.push({
            member: member.name,
            text,
            ...(attachments ? { attachments } : {}),
          });
          return options.steerResult ?? true;
        }),
      stopTurn: (threadId) => Effect.sync(() => void calls.stopped.push(threadId)),
    });
    return { rooms, calls };
  });

const onlyRoom = (rooms: CollabRooms.CollabRooms["Service"]) =>
  rooms.all.pipe(Effect.map((all) => all[0]!));

const settle = (rooms: CollabRooms.CollabRooms["Service"], reply: string | null, ok = true) =>
  Effect.gen(function* () {
    const room = yield* onlyRoom(rooms);
    yield* rooms.handle(room.id, {
      type: "turn_settled",
      messageId: room.active!.messageId,
      ok,
      reply,
      detail: ok ? null : "failed",
      at: AT,
    });
  });

it.effect("opens a session for each member, in order, and waits for the user", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    yield* rooms.create(input);
    const room = yield* onlyRoom(rooms);
    assert.deepStrictEqual(calls.created, ["Planner", "Writer"]);
    assert.deepStrictEqual(
      room.members.map((member) => [member.name, member.threadId]),
      [
        ["Planner", "thread-0"],
        ["Writer", "thread-1"],
      ],
    );
    assert.strictEqual(room.status, "idle");
  }),
);

it.effect("removes the sessions it made when a later member cannot be set up", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup({ failCreateAt: 1 });
    const result = yield* rooms.create(input).pipe(Effect.flip);
    assert.include(result.message, "Writer");
    assert.include(result.message, "no such model");
    assert.deepStrictEqual(calls.deleted, ["thread-0"]);
    assert.deepStrictEqual(yield* rooms.all, []);
  }),
);

it.effect("refuses a room with too few members, repeated names or too long a chain", () =>
  Effect.gen(function* () {
    const { rooms } = yield* setup();
    const few = yield* rooms.create({ ...input, members: [input.members[0]!] }).pipe(Effect.flip);
    assert.include(few.message, "at least");
    const twin = yield* rooms
      .create({ ...input, members: [input.members[0]!, { ...input.members[1]!, name: "planner" }] })
      .pipe(Effect.flip);
    assert.include(twin.message, "Two members");
    const long = yield* rooms.create({ ...input, maxHops: 99 }).pipe(Effect.flip);
    assert.include(long.message, "at most");
  }),
);

it.effect("runs a chain: the user names one member, whose reply hands over to the next", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    yield* rooms.create(input);
    const room = yield* onlyRoom(rooms);
    yield* rooms.post({ roomId: room.id, text: "@Planner outline chapter one" });
    assert.deepStrictEqual(
      calls.sent.map((turn) => turn.member),
      ["Planner"],
    );
    const working = yield* onlyRoom(rooms);
    assert.strictEqual(working.status, "running");
    // The session that is working is found by its thread, which is how its run is recognised.
    const turn = yield* rooms.turnOf(working.members[0]!.threadId);
    assert.strictEqual(turn?.turn.member, "Planner");
    assert.isUndefined(yield* rooms.turnOf(working.members[1]!.threadId));

    yield* settle(rooms, "Outline done.\n@Writer draft it.");
    assert.deepStrictEqual(
      calls.sent.map((sent) => sent.member),
      ["Planner", "Writer"],
    );
    assert.include(calls.sent[1]!.text, "--- Planner\nOutline done.");

    // Writer names no one, so its reply goes back to Planner, which asked for the draft.
    yield* settle(rooms, "Here is the draft.");
    assert.deepStrictEqual(
      calls.sent.map((sent) => sent.member),
      ["Planner", "Writer", "Planner"],
    );
    assert.include(calls.sent[2]!.text, "--- Writer\nHere is the draft.");

    // Planner works for the user, so its reply that names no one ends the chain.
    yield* settle(rooms, "Looks good.");
    const done = yield* onlyRoom(rooms);
    assert.strictEqual(done.status, "idle");
    assert.strictEqual(done.lastSpeaker, "Planner");
    assert.strictEqual(done.messages.filter((message) => message.author === "member").length, 3);
  }),
);

it.effect("stops a chain that would run past its limit and says so", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    yield* rooms.create({ ...input, maxHops: 2 });
    const room = yield* onlyRoom(rooms);
    yield* rooms.post({ roomId: room.id, text: "@Planner go" });
    yield* settle(rooms, "@Writer your turn");
    yield* settle(rooms, "@Planner back to you");
    const after = yield* onlyRoom(rooms);
    assert.strictEqual(after.status, "idle");
    assert.strictEqual(calls.sent.length, 2);
    assert.strictEqual(after.messages.at(-1)?.note?.code, "hop_limit");
  }),
);

it.effect("ends the chain with a note when a member cannot be asked", () =>
  Effect.gen(function* () {
    const { rooms } = yield* setup({ failSendTo: "Planner" });
    yield* rooms.create(input);
    const room = yield* onlyRoom(rooms);
    yield* rooms.post({ roomId: room.id, text: "@Planner go" });
    const after = yield* onlyRoom(rooms);
    assert.strictEqual(after.status, "idle");
    assert.deepStrictEqual(after.messages.at(-1)?.note, {
      code: "not_started",
      member: "Planner",
      detail: "session is gone",
    });
  }),
);

it.effect("interrupts the member working when the user stops the room", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    yield* rooms.create(input);
    const room = yield* onlyRoom(rooms);
    yield* rooms.post({ roomId: room.id, text: "@Writer go" });
    yield* rooms.stop(room.id);
    assert.deepStrictEqual(calls.stopped, ["thread-1"]);
    assert.strictEqual((yield* onlyRoom(rooms)).status, "idle");
  }),
);

it.effect("removes a room, stopping it first, and refuses one that is gone", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    yield* rooms.create(input);
    const room = yield* onlyRoom(rooms);
    assert.isTrue(yield* rooms.hasThread("thread-0" as never));
    assert.isTrue(yield* rooms.hasThread("thread-1" as never));
    assert.isFalse(yield* rooms.hasThread("thread-other" as never));
    yield* rooms.post({ roomId: room.id, text: "@Planner go" });
    yield* rooms.remove(room.id);
    assert.isFalse(yield* rooms.hasThread("thread-0" as never));
    assert.deepStrictEqual(calls.stopped, ["thread-0"]);
    assert.deepStrictEqual(yield* rooms.all, []);
    const gone = yield* rooms.post({ roomId: room.id, text: "hello?" }).pipe(Effect.flip);
    assert.include(gone.message, "no longer exists");
  }),
);

it.effect("attaches an existing thread without deleting it if a later member fails", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    yield* rooms.create({
      projectId: "project-1" as never,
      title: "Promoted chat",
      maxHops: 4,
      members: [
        {
          name: "Current",
          strength: "keeps context",
          modelSelection: selection,
          existingThreadId: "thread-existing" as never,
        },
        { name: "Reviewer", strength: "checks blind spots", modelSelection: selection },
      ],
    });
    const room = yield* onlyRoom(rooms);
    assert.deepStrictEqual(calls.attached, ["thread-existing"]);
    assert.deepStrictEqual(calls.created, ["Reviewer"]);
    assert.deepStrictEqual(
      room.members.map((member) => [member.name, member.threadId]),
      [
        ["Current", "thread-existing"],
        ["Reviewer", "thread-1"],
      ],
    );

    // Rollback deletes only newly created sessions, never the attached thread.
    const rollback = yield* setup({ failCreateAt: 1 });
    const failed = yield* rollback.rooms
      .create({
        projectId: "project-1" as never,
        title: "Partial failure",
        maxHops: 4,
        members: [
          {
            name: "Current",
            strength: "",
            modelSelection: selection,
            existingThreadId: "thread-keep" as never,
          },
          { name: "Reviewer", strength: "", modelSelection: selection },
        ],
      })
      .pipe(Effect.flip);
    assert.include(failed.message, "Reviewer");
    assert.deepStrictEqual(rollback.calls.deleted, []);
  }),
);

it.effect("rejects duplicate existing threads or threads already in another room", () =>
  Effect.gen(function* () {
    const { rooms } = yield* setup();
    const duplicate = yield* rooms
      .create({
        projectId: "project-1" as never,
        title: "Dup",
        maxHops: 4,
        members: [
          {
            name: "First",
            strength: "",
            modelSelection: selection,
            existingThreadId: "thread-shared" as never,
          },
          {
            name: "Second",
            strength: "",
            modelSelection: selection,
            existingThreadId: "thread-shared" as never,
          },
        ],
      })
      .pipe(Effect.flip);
    assert.include(duplicate.message, "same session");

    yield* rooms.create({
      projectId: "project-1" as never,
      title: "Room 1",
      maxHops: 4,
      members: [
        {
          name: "First",
          strength: "",
          modelSelection: selection,
          existingThreadId: "thread-taken" as never,
        },
        { name: "Second", strength: "", modelSelection: selection },
      ],
    });
    const taken = yield* rooms
      .create({
        projectId: "project-1" as never,
        title: "Room 2",
        maxHops: 4,
        members: [
          {
            name: "First",
            strength: "",
            modelSelection: selection,
            existingThreadId: "thread-taken" as never,
          },
          { name: "Second", strength: "", modelSelection: selection },
        ],
      })
      .pipe(Effect.flip);
    assert.include(taken.message, "already belongs");
  }),
);

it.effect("runs parallel user posts and tracks every active thread via turnOf", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    const { roomId } = yield* rooms.create(input);

    yield* rooms.post({
      roomId,
      text: "@Planner @Writer answer independently",
      parallel: true,
    });

    assert.deepStrictEqual(
      calls.sent.map((entry) => entry.member),
      ["Planner", "Writer"],
    );
    const updated = yield* onlyRoom(rooms);
    assert.strictEqual(updated.activeTurns?.length, 2);
    const plannerTurn = yield* rooms.turnOf(updated.members[0]!.threadId);
    const writerTurn = yield* rooms.turnOf(updated.members[1]!.threadId);
    assert.strictEqual(plannerTurn?.turn.member, "Planner");
    assert.strictEqual(writerTurn?.turn.member, "Writer");
  }),
);

it.effect("updates maxHops, adds/removes idle members, and refuses removing active speakers", () =>
  Effect.gen(function* () {
    const { rooms } = yield* setup();
    const { roomId } = yield* rooms.create(input);

    yield* rooms.update({
      roomId,
      maxHops: 12,
      addMembers: [{ name: "Reviewer", strength: "checks edge cases", modelSelection: selection }],
    });
    let updated = yield* onlyRoom(rooms);
    assert.strictEqual(updated.maxHops, 12);
    assert.deepStrictEqual(
      updated.members.map((member) => member.name),
      ["Planner", "Writer", "Reviewer"],
    );

    // Start Planner speaking and verify removing Planner fails while removing idle Writer succeeds.
    yield* rooms.post({ roomId, text: "@Planner start" });
    const removeSpeaking = yield* rooms
      .update({
        roomId,
        removeMemberNames: ["Planner"],
      })
      .pipe(Effect.flip);
    assert.include(removeSpeaking.message, "still speaking");

    yield* rooms.update({
      roomId,
      removeMemberNames: ["Writer"],
    });
    updated = yield* onlyRoom(rooms);
    assert.deepStrictEqual(
      updated.members.map((member) => member.name),
      ["Planner", "Reviewer"],
    );
  }),
);

/** Lets the naming the room starts by itself get to its end. */
const settleDown = Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow, {
  discard: true,
});

/** A runner that opens sessions the way the server names them, and titles rooms on request. */
const namingSetup = (titleFor: (text: string) => Effect.Effect<string | undefined>) =>
  Effect.gen(function* () {
    const rooms = yield* CollabRooms.make;
    const asked: string[] = [];
    const renamed: Array<[string, string]> = [];
    yield* rooms.setRunner({
      createThread: ({ roomId, index }) =>
        Effect.succeed(`thread:room:${roomId}:${index}` as never),
      attachThread: ({ threadId }) => Effect.succeed(threadId),
      deleteThread: () => Effect.void,
      sendTurn: () => Effect.void,
      stopTurn: () => Effect.void,
      titleFor: ({ text }) => {
        asked.push(text);
        return titleFor(text);
      },
      renameThread: (threadId, title) => Effect.sync(() => void renamed.push([threadId, title])),
    });
    return { rooms, asked, renamed };
  });

it.effect("names an unnamed room from its first message, and the sessions made for it", () =>
  Effect.gen(function* () {
    const { rooms, asked, renamed } = yield* namingSetup(() => Effect.succeed("Novels for March"));
    const { roomId } = yield* rooms.create({ ...input, title: "Project one", autoTitle: true });
    assert.strictEqual((yield* onlyRoom(rooms)).titleAuto, true);
    yield* rooms.post({ roomId, text: "@Planner pick three novels for March" });
    yield* settleDown;
    // Who the message is for is left out of what it is about.
    assert.deepStrictEqual(asked, ["pick three novels for March"]);
    const room = yield* onlyRoom(rooms);
    assert.strictEqual(room.title, "Novels for March");
    assert.strictEqual(room.titleAuto, false);
    assert.deepStrictEqual(renamed, [
      [`thread:room:${roomId}:0`, "Novels for March · Planner"],
      [`thread:room:${roomId}:1`, "Novels for March · Writer"],
    ]);
    // Only the first message names it.
    yield* rooms.post({ roomId, text: "@Writer and a fourth one" });
    yield* settleDown;
    assert.deepStrictEqual(asked, ["pick three novels for March"]);
  }),
);

it.effect(
  "keeps a name the user gave, before the room was opened or while it was being named",
  () =>
    Effect.gen(function* () {
      const named = yield* namingSetup(() => Effect.succeed("Generated"));
      const { roomId } = yield* named.rooms.create(input);
      yield* named.rooms.post({ roomId, text: "@Planner hello" });
      yield* settleDown;
      assert.deepStrictEqual(named.asked, []);
      assert.strictEqual((yield* onlyRoom(named.rooms)).title, "Book club");

      const gate = yield* Deferred.make<void>();
      const racing = yield* namingSetup(() =>
        Deferred.await(gate).pipe(Effect.as("Generated" as string | undefined)),
      );
      const second = yield* racing.rooms.create({
        ...input,
        title: "Project one",
        autoTitle: true,
      });
      yield* racing.rooms.post({ roomId: second.roomId, text: "@Planner hello" });
      yield* settleDown;
      yield* racing.rooms.update({ roomId: second.roomId, title: "My own name" });
      yield* Deferred.succeed(gate, undefined);
      yield* settleDown;
      const room = yield* onlyRoom(racing.rooms);
      assert.strictEqual(room.title, "My own name");
      assert.deepStrictEqual(racing.renamed, [
        [`thread:room:${second.roomId}:0`, "My own name · Planner"],
        [`thread:room:${second.roomId}:1`, "My own name · Writer"],
      ]);
    }),
);

it.effect(
  "retries auto-naming on later messages after a mention-only post or transient failure",
  () =>
    Effect.gen(function* () {
      let attempt = 0;
      const { rooms, asked } = yield* namingSetup(() => {
        attempt += 1;
        return Effect.succeed(attempt === 1 ? undefined : "Quarterly tax review");
      });
      const { roomId } = yield* rooms.create({ ...input, title: "Project one", autoTitle: true });
      // First message only mentions a member, leaving no words to summarize.
      yield* rooms.post({ roomId, text: "@Planner" });
      yield* settleDown;
      assert.deepStrictEqual(asked, []);
      assert.strictEqual((yield* onlyRoom(rooms)).titleAuto, true);

      // Second message triggers titleFor, which fails transiently once.
      yield* rooms.post({ roomId, text: "@Planner please check Q1 invoices" });
      yield* settleDown;
      assert.deepStrictEqual(asked, ["please check Q1 invoices"]);
      assert.strictEqual((yield* onlyRoom(rooms)).titleAuto, true);

      // Third message retries and succeeds, locking titleAuto to false.
      yield* rooms.post({ roomId, text: "@Writer draft the tax summary" });
      yield* settleDown;
      assert.deepStrictEqual(asked, ["please check Q1 invoices", "draft the tax summary"]);
      const named = yield* onlyRoom(rooms);
      assert.strictEqual(named.title, "Quarterly tax review");
      assert.strictEqual(named.titleAuto, false);

      // Once named, subsequent messages do not call titleFor again.
      yield* rooms.post({ roomId, text: "@Planner check the numbers again" });
      yield* settleDown;
      assert.strictEqual(asked.length, 2);
    }),
);

it.effect(
  "claims and forwards attachments on post and rejects empty messages without attachments",
  () =>
    Effect.gen(function* () {
      const { rooms, calls } = yield* setup();
      const { roomId } = yield* rooms.create(input);

      const empty = yield* rooms.post({ roomId, text: "   " }).pipe(Effect.flip);
      assert.strictEqual(empty.message, "Message cannot be empty.");

      const pending: ChatAttachment = {
        type: "image",
        id: "pending-00000000-0000-4000-8000-000000000001" as never,
        name: "wireframe.png",
        mimeType: "image/png",
        sizeBytes: 2048,
      };
      yield* rooms.post({ roomId, text: "", attachments: [pending] });
      assert.strictEqual(calls.claimed.length, 1);
      const stored = (yield* onlyRoom(rooms)).messages[0]!;
      assert.strictEqual(stored.attachments?.[0]?.id, `${roomId}-claimed-0`);
      assert.strictEqual(calls.sent[0]?.attachments?.[0]?.id, `${roomId}-claimed-0`);
    }),
);

it.effect("pins, archives (stopping active turns), and auto-unarchives on post", () =>
  Effect.gen(function* () {
    const { rooms, calls } = yield* setup();
    const { roomId } = yield* rooms.create(input);

    yield* rooms.update({ roomId, pinned: true });
    let room = yield* onlyRoom(rooms);
    assert.strictEqual(typeof room.pinnedAt, "string");

    yield* rooms.update({ roomId, pinned: false });
    room = yield* onlyRoom(rooms);
    assert.strictEqual(room.pinnedAt, null);

    // Pin again, start a turn, then archive: should stop the active turn and clear pinnedAt.
    yield* rooms.update({ roomId, pinned: true });
    yield* rooms.post({ roomId, text: "@Planner start task" });
    assert.strictEqual((yield* onlyRoom(rooms)).status, "running");

    yield* rooms.update({ roomId, archived: true });
    room = yield* onlyRoom(rooms);
    assert.strictEqual(room.status, "idle");
    assert.strictEqual(room.pinnedAt, null);
    assert.strictEqual(typeof room.archivedAt, "string");
    assert.deepStrictEqual(calls.stopped, ["thread-0"]);

    // Posting into an archived room restores it automatically.
    yield* rooms.post({ roomId, text: "@Writer resume this" });
    room = yield* onlyRoom(rooms);
    assert.strictEqual(room.archivedAt, null);

    // Explicit unarchive also clears archivedAt.
    yield* rooms.update({ roomId, archived: true });
    yield* rooms.update({ roomId, archived: false });
    assert.strictEqual((yield* onlyRoom(rooms)).archivedAt, null);
  }),
);

it.effect(
  "steers an active member mid-turn and falls back to queue when live steer cannot deliver",
  () =>
    Effect.gen(function* () {
      const live = yield* setup({ steerResult: true });
      const { roomId: liveId } = yield* live.rooms.create(input);
      yield* live.rooms.post({ roomId: liveId, text: "@Planner start task" });
      yield* live.rooms.post({ roomId: liveId, text: "@Planner change direction now" });
      assert.strictEqual(live.calls.steered.length, 1);
      assert.strictEqual(live.calls.steered[0]?.member, "Planner");
      assert.include(live.calls.steered[0]?.text ?? "", "change direction now");
      assert.deepStrictEqual((yield* onlyRoom(live.rooms)).queue, []);

      const fallback = yield* setup({ steerResult: false });
      const { roomId: fallbackId } = yield* fallback.rooms.create(input);
      yield* fallback.rooms.post({ roomId: fallbackId, text: "@Planner start task" });
      yield* fallback.rooms.post({ roomId: fallbackId, text: "@Planner follow up after" });
      assert.strictEqual(fallback.calls.steered.length, 1);
      assert.deepStrictEqual((yield* onlyRoom(fallback.rooms)).queue, ["Planner"]);
      assert.strictEqual((yield* onlyRoom(fallback.rooms)).members[0]?.seen, 1);

      yield* settle(fallback.rooms, "Finished initial part.");
      assert.strictEqual(fallback.calls.sent.length, 2);
      assert.strictEqual(fallback.calls.sent[1]?.member, "Planner");
      assert.include(fallback.calls.sent[1]?.text ?? "", "follow up after");
    }),
);
