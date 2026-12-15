import type { ChatAttachment, CollabRoom, CollabRoomMember } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KEPT_MESSAGES,
  type RoomAction,
  activeTurnsOf,
  handoffsIn,
  memberProblem,
  mentionsIn,
  relayAttachments,
  relayText,
  step,
} from "./roomMachine.ts";

const AT = "2026-12-01T00:00:00.000Z";

const member = (name: string, strength = ""): CollabRoomMember => ({
  name,
  strength,
  threadId: `thread-${name}` as never,
  introduced: false,
  seen: 0,
});

const room = (patch: Partial<CollabRoom> = {}): CollabRoom => ({
  id: "room-1",
  projectId: "project-1" as never,
  title: "Book club",
  members: [
    member("Planner", "careful, good at planning"),
    member("Writer", "good prose"),
    member("Checker"),
  ],
  messages: [],
  status: "idle",
  active: null,
  queue: [],
  hops: 0,
  maxHops: 4,
  lastSpeaker: null,
  createdAt: AT,
  updatedAt: AT,
  ...patch,
});

const sent = (actions: ReadonlyArray<RoomAction>) =>
  actions.flatMap((action) => (action.type === "send_turn" ? [action] : []));

describe("mentionsIn", () => {
  const { members } = room();

  it("finds the named members in order, each once, ignoring case", () => {
    expect(mentionsIn("@writer first, then @Planner and @WRITER again", members)).toEqual([
      "Writer",
      "Planner",
    ]);
  });

  it("does not take an e-mail address or an unknown name for a mention", () => {
    expect(mentionsIn("mail me at a@Planner.test or ask @Nobody", members)).toEqual([]);
  });

  it("prefers the longest name when one starts another", () => {
    const names = [member("Ab"), member("Abc")];
    expect(mentionsIn("@Abc please", names)).toEqual(["Abc"]);
  });

  it("works for names written in Chinese, with no space after them", () => {
    const names = [member("规划"), member("写作")];
    expect(mentionsIn("@规划先出个提纲，@写作再动笔", names)).toEqual(["规划", "写作"]);
  });

  it("expands @all across every member once, ignoring email addresses and prefix lookalikes", () => {
    expect(mentionsIn("@Writer first, then @all", members)).toEqual([
      "Writer",
      "Planner",
      "Checker",
    ]);
    expect(mentionsIn("mail user@all.com or ask @allen", members)).toEqual([]);
  });
});

describe("handoffsIn", () => {
  const { members } = room();

  it("hands over to the members named at the start of a line", () => {
    expect(
      handoffsIn("Here is the outline.\n@Writer please draft chapter one.", members, "Planner"),
    ).toEqual(["Writer"]);
  });

  it("takes several names on one line, through quoting marks and bold", () => {
    expect(handoffsIn("> **@Writer** @Checker: go on", members, "Planner")).toEqual([
      "Writer",
      "Checker",
    ]);
  });

  it("does not wake a member who is only mentioned inside a sentence, or the speaker itself", () => {
    expect(handoffsIn("As @Writer said, it works.\n@Planner noted.", members, "Planner")).toEqual(
      [],
    );
  });
});

describe("step: the user speaks", () => {
  it("gives the floor to whoever the user names and tells it what the room holds", () => {
    const result = step(room(), { type: "user_posted", text: "@Planner plan chapter one", at: AT });
    expect(result.room.status).toBe("running");
    expect(result.room.active?.member).toBe("Planner");
    const [turn] = sent(result.actions);
    expect(turn?.member.name).toBe("Planner");
    // The first time a member is asked, it is told who is in the room and what each is good at.
    expect(turn?.text).toContain('You are "Planner"');
    expect(turn?.text).toContain("- Writer: good prose");
    expect(turn?.text).toContain("@Planner plan chapter one");
    expect(result.room.members.find((m) => m.name === "Planner")).toMatchObject({
      introduced: true,
      seen: 1,
    });
  });

  it("gives a message with no @ to the member who spoke last, or the first in a new room", () => {
    const fresh = step(room(), { type: "user_posted", text: "hello", at: AT });
    expect(fresh.room.active?.member).toBe("Planner");
    const later = step(room({ lastSpeaker: "Writer" }), {
      type: "user_posted",
      text: "more please",
      at: AT,
    });
    expect(later.room.active?.member).toBe("Writer");
  });

  it("replaces what was waiting and starts a new chain, without cutting off who is working", () => {
    const busy = step(room(), { type: "user_posted", text: "@Planner go", at: AT }).room;
    const queued = { ...busy, queue: ["Checker"], hops: 2 };
    const result = step(queued, { type: "user_posted", text: "@Writer wait", at: AT });
    expect(result.actions).toEqual([]);
    expect(result.room.active?.member).toBe("Planner");
    expect(result.room.queue).toEqual(["Writer"]);
    expect(result.room.hops).toBe(0);
  });

  it("steers an active member immediately when @mentioned mid-turn and defaults plain interjections to a solo active speaker", () => {
    const busy = step(room({ lastSpeaker: "Writer" }), {
      type: "user_posted",
      text: "@Planner go",
      at: AT,
    }).room;
    const steered = step(busy, {
      type: "user_posted",
      text: "@Planner @Writer adjust the plan first",
      at: AT,
    });
    expect(steered.actions).toHaveLength(1);
    expect(steered.actions[0]).toMatchObject({
      type: "steer_turn",
      member: { name: "Planner", seen: 2 },
      previousSeen: 1,
    });
    if (steered.actions[0]?.type === "steer_turn") {
      expect(steered.actions[0].text).toContain("Mid-turn interjection");
      expect(steered.actions[0].text).toContain("adjust the plan first");
    }
    expect(steered.room.queue).toEqual(["Writer"]);
    expect(steered.room.hops).toBe(0);

    // Without an @, a solo active speaker (Planner) receives the steer even when lastSpeaker was Writer.
    const plainInterjection = step(steered.room, {
      type: "user_posted",
      text: "keep section two short",
      at: AT,
    });
    expect(plainInterjection.actions).toMatchObject([
      {
        type: "steer_turn",
        member: { name: "Planner", seen: 3 },
        previousSeen: 2,
      },
    ]);
    expect(plainInterjection.room.queue).toEqual([]);
  });

  it("falls back cleanly when steer_not_delivered fires while active or after turning idle", () => {
    const busy = step(room(), { type: "user_posted", text: "@Planner go", at: AT }).room;
    const steered = step(busy, {
      type: "user_posted",
      text: "@Planner @Writer adjust",
      at: AT,
    });
    const activeFallback = step(steered.room, {
      type: "steer_not_delivered",
      member: "Planner",
      previousSeen: 1,
      at: AT,
    });
    expect(activeFallback.actions).toEqual([]);
    expect(activeFallback.room.members[0]?.seen).toBe(1);
    expect(activeFallback.room.queue).toEqual(["Planner", "Writer"]);

    // If the turn finished just before the steer ran, steer_not_delivered starts the queued follow-up immediately.
    const idleRoom = {
      ...steered.room,
      status: "idle" as const,
      active: null,
      activeTurns: [],
    };
    const idleFallback = step(idleRoom, {
      type: "steer_not_delivered",
      member: "Planner",
      previousSeen: 1,
      at: AT,
    });
    expect(idleFallback.room.status).toBe("running");
    expect(idleFallback.room.active?.member).toBe("Planner");
    expect(sent(idleFallback.actions)).toHaveLength(1);
  });
});

describe("step: a member's turn ends", () => {
  const started = () => step(room(), { type: "user_posted", text: "@Planner go", at: AT }).room;

  it("posts the reply and passes the floor on to who it names", () => {
    const before = started();
    const result = step(before, {
      type: "turn_settled",
      messageId: before.active!.messageId,
      ok: true,
      reply: "Outline done.\n@Writer draft chapter one.",
      detail: null,
      at: AT,
    });
    expect(result.room.messages.at(-1)).toMatchObject({
      author: "member",
      member: "Planner",
      to: ["Writer"],
    });
    expect(result.room.lastSpeaker).toBe("Planner");
    expect(result.room.active?.member).toBe("Writer");
    const [turn] = sent(result.actions);
    // The next member sees what was said since it last spoke, from everyone else.
    expect(turn?.text).toContain("--- The user\n@Planner go");
    expect(turn?.text).toContain("--- Planner\nOutline done.");
  });

  it("gives the floor back to the user when the reply names no one", () => {
    const before = started();
    const result = step(before, {
      type: "turn_settled",
      messageId: before.active!.messageId,
      ok: true,
      reply: "Nothing more from me.",
      detail: null,
      at: AT,
    });
    expect(result.room.status).toBe("idle");
    expect(result.room.active).toBeNull();
    expect(result.actions).toEqual([]);
  });

  it("stops a chain at its limit, says so, and waits for the user", () => {
    let current = room({ maxHops: 2 });
    current = step(current, { type: "user_posted", text: "@Planner go", at: AT }).room;
    current = step(current, {
      type: "turn_settled",
      messageId: current.active!.messageId,
      ok: true,
      reply: "@Writer your turn",
      detail: null,
      at: AT,
    }).room;
    const result = step(current, {
      type: "turn_settled",
      messageId: current.active!.messageId,
      ok: true,
      reply: "@Planner back to you",
      detail: null,
      at: AT,
    });
    expect(result.room.status).toBe("idle");
    expect(result.room.queue).toEqual([]);
    expect(result.room.messages.at(-1)).toMatchObject({
      author: "note",
      note: { code: "hop_limit", detail: "2", pending: ["Planner"] },
    });
    expect(result.actions).toEqual([]);
  });

  it("ends the chain with a note when the run failed or said nothing", () => {
    const before = { ...started(), queue: ["Checker"] };
    const failed = step(before, {
      type: "turn_settled",
      messageId: before.active!.messageId,
      ok: false,
      reply: null,
      detail: "failed",
      at: AT,
    });
    expect(failed.room.status).toBe("idle");
    expect(failed.room.queue).toEqual([]);
    expect(failed.room.messages.at(-1)?.note).toEqual({
      code: "turn_failed",
      member: "Planner",
      detail: "failed",
    });
    const silent = step(before, {
      type: "turn_settled",
      messageId: before.active!.messageId,
      ok: true,
      reply: "  ",
      detail: null,
      at: AT,
    });
    expect(silent.room.messages.at(-1)?.note?.code).toBe("turn_failed");
  });

  it("ignores a run that is not the one it asked for", () => {
    const before = started();
    const result = step(before, {
      type: "turn_settled",
      messageId: "message:other" as never,
      ok: true,
      reply: "stray",
      detail: null,
      at: AT,
    });
    expect(result.room).toBe(before);
  });

  it("records that a member could not be asked", () => {
    const before = started();
    const result = step(before, {
      type: "turn_not_started",
      messageId: before.active!.messageId,
      detail: "gone",
      at: AT,
    });
    expect(result.room.status).toBe("idle");
    expect(result.room.messages.at(-1)?.note).toEqual({
      code: "not_started",
      member: "Planner",
      detail: "gone",
    });
  });
});

describe("step: stop", () => {
  it("clears the queue, interrupts the member working, and ignores its run afterwards", () => {
    const busy = { ...step(room(), { type: "user_posted", text: "@Planner go", at: AT }).room };
    const queued = { ...busy, queue: ["Writer"] };
    const turn = queued.active!;
    const result = step(queued, { type: "stop", at: AT });
    expect(result.room.status).toBe("idle");
    expect(result.room.queue).toEqual([]);
    expect(result.actions).toEqual([{ type: "stop_turn", threadId: "thread-Planner" }]);
    const late = step(result.room, {
      type: "turn_settled",
      messageId: turn.messageId,
      ok: false,
      reply: null,
      detail: "interrupted",
      at: AT,
    });
    expect(late.room).toBe(result.room);
  });

  it("does nothing in a room that is already waiting for the user", () => {
    const idle = room();
    expect(step(idle, { type: "stop", at: AT }).room).toBe(idle);
  });
});

describe("relayText", () => {
  it("reminds a member that was already introduced, and shows only what it has not seen", () => {
    const base = room({
      members: [{ ...member("Planner"), introduced: true, seen: 1 }, member("Writer")],
      messages: [
        { seq: 1, at: AT, author: "user", member: null, text: "old", note: null, to: [] },
        {
          seq: 2,
          at: AT,
          author: "member",
          member: "Writer",
          text: "new draft",
          note: null,
          to: [],
        },
        { seq: 3, at: AT, author: "member", member: "Planner", text: "mine", note: null, to: [] },
        {
          seq: 4,
          at: AT,
          author: "note",
          member: null,
          text: "",
          note: { code: "stopped", member: null, detail: null },
          to: [],
        },
      ],
    });
    const text = relayText(base, base.members[0]!);
    expect(text).toContain("--- Writer\nnew draft");
    expect(text).not.toContain("old");
    expect(text).not.toContain("mine");
    expect(text).not.toContain('You are "Planner"');
  });
});

describe("messages kept", () => {
  it("drops the oldest and keeps numbering", () => {
    let current = room();
    for (let index = 0; index < KEPT_MESSAGES + 5; index += 1) {
      current = step(
        { ...current, status: "idle", active: null },
        {
          type: "user_posted",
          text: `m${index}`,
          at: AT,
        },
      ).room;
    }
    expect(current.messages).toHaveLength(KEPT_MESSAGES);
    expect(current.messages.at(-1)?.seq).toBe(KEPT_MESSAGES + 5);
  });
});

describe("memberProblem", () => {
  const limits = { min: 2, max: 3 };

  it("accepts a good set", () => {
    expect(memberProblem([{ name: "A" }, { name: "B" }], limits)).toBeNull();
  });

  it("refuses too few, too many, repeated or unwritable names", () => {
    expect(memberProblem([{ name: "A" }], limits)).toContain("at least 2");
    expect(
      memberProblem([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }], limits),
    ).toContain("at most 3");
    expect(memberProblem([{ name: "A" }, { name: "a" }], limits)).toContain("Two members");
    expect(memberProblem([{ name: "A B" }, { name: "C" }], limits)).toContain("spaces");
    expect(memberProblem([{ name: "A" }, { name: "x".repeat(25) }], limits)).toContain("24");
  });
});

describe("parallel fan-out", () => {
  it("asks multiple mentioned members in parallel, settles independently, then hands off", () => {
    const start = step(room(), {
      type: "user_posted",
      text: "@Planner @Writer review this independently",
      at: AT,
      parallel: true,
    });
    expect(sent(start.actions).map((action) => action.member.name)).toEqual(["Planner", "Writer"]);
    expect(sent(start.actions)[0]?.text).toContain("independently");
    expect(activeTurnsOf(start.room).map((turn) => turn.member)).toEqual(["Planner", "Writer"]);
    expect(start.room.status).toBe("running");

    const plannerTurn = activeTurnsOf(start.room)[0]!;
    const writerTurn = activeTurnsOf(start.room)[1]!;

    const firstSettled = step(start.room, {
      type: "turn_settled",
      messageId: writerTurn.messageId,
      ok: true,
      reply: "Writer angle.\n@Checker should inspect next.",
      detail: null,
      at: AT,
    });
    expect(firstSettled.room.status).toBe("running");
    expect(sent(firstSettled.actions)).toEqual([]);
    expect(activeTurnsOf(firstSettled.room).map((turn) => turn.member)).toEqual(["Planner"]);
    expect(firstSettled.room.queue).toEqual(["Checker"]);

    const secondSettled = step(firstSettled.room, {
      type: "turn_settled",
      messageId: plannerTurn.messageId,
      ok: true,
      reply: "Planner angle done.",
      detail: null,
      at: AT,
    });
    expect(secondSettled.room.status).toBe("running");
    expect(sent(secondSettled.actions).map((action) => action.member.name)).toEqual(["Checker"]);
  });

  it("stops every active parallel turn on stop", () => {
    const start = step(room(), {
      type: "user_posted",
      text: "@Planner @Writer compare",
      at: AT,
      parallel: true,
    });
    const stopped = step(start.room, { type: "stop", at: AT });
    expect(stopped.room.status).toBe("idle");
    expect(activeTurnsOf(stopped.room)).toEqual([]);
    expect(stopped.actions).toEqual([
      { type: "stop_turn", threadId: "thread-Planner" },
      { type: "stop_turn", threadId: "thread-Writer" },
    ]);
  });

  it("relays attachments to unseen sequential, parallel, and handoff turns without repeating seen ones", () => {
    const mockDiagram: ChatAttachment = {
      type: "image",
      id: "room-1-00000000-0000-4000-8000-000000000001" as never,
      name: "diagram.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    };
    const mockNotes: ChatAttachment = {
      type: "file",
      id: "room-1-00000000-0000-4000-8000-000000000002" as never,
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 128,
    };
    // Sequential post + @handoff forwarding.
    const first = step(room(), {
      type: "user_posted",
      text: "@Planner inspect these",
      attachments: [mockDiagram, mockNotes],
      at: AT,
    });
    expect(first.room.messages[0]?.attachments).toEqual([mockDiagram, mockNotes]);
    const firstSend = sent(first.actions)[0]!;
    expect(firstSend.attachments).toEqual([mockDiagram, mockNotes]);
    expect(firstSend.text).toContain("[Attachments: diagram.png, notes.txt]");

    // Planner hands off to Writer: Writer has seen=0, so Writer also gets the unseen attachments.
    const handed = step(first.room, {
      type: "turn_settled",
      messageId: firstSend.messageId,
      ok: true,
      reply: "@Writer write it up",
      detail: null,
      at: AT,
    });
    const writerSend = sent(handed.actions)[0]!;
    expect(writerSend.member.name).toBe("Writer");
    expect(writerSend.attachments).toEqual([mockDiagram, mockNotes]);

    const settled = step(handed.room, {
      type: "turn_settled",
      messageId: writerSend.messageId,
      ok: true,
      reply: "Done.",
      detail: null,
      at: AT,
    });
    // Writer named no one, so the floor went back to Planner, which asked for the work.
    expect(settled.room.active?.member).toBe("Planner");
    const wrapped = step(settled.room, {
      type: "turn_settled",
      messageId: settled.room.active!.messageId,
      ok: true,
      reply: "Thanks, all set.",
      detail: null,
      at: AT,
    });
    // Later turn without new attachments does not repeat already-seen attachments.
    const second = step(wrapped.room, {
      type: "user_posted",
      text: "@Planner @Checker summarize",
      parallel: true,
      at: AT,
    });
    const parallelSends = sent(second.actions);
    expect(parallelSends.find((a) => a.member.name === "Planner")?.attachments).toBeUndefined();
    expect(parallelSends.find((a) => a.member.name === "Checker")?.attachments).toEqual([
      mockDiagram,
      mockNotes,
    ]);
    expect(relayAttachments(second.room, second.room.members[0]!)).toEqual([]);
  });
});

describe("step: a reply that names no one goes back to whoever asked for it", () => {
  const settle = (current: CollabRoom, reply: string) =>
    step(current, {
      type: "turn_settled",
      messageId: current.active!.messageId,
      ok: true,
      reply,
      detail: null,
      at: AT,
    });

  it("returns a worker's report to the member that handed it the work, then the summary to the user", () => {
    let current = room({ maxHops: 10 });
    current = step(current, {
      type: "user_posted",
      text: "@Planner sort the backlog",
      at: AT,
    }).room;
    // Planner hands an item to Writer.
    current = settle(current, "Item 1 first.\n@Writer fix item 1 and report.").room;
    expect(current.active?.member).toBe("Writer");
    // Writer reports without naming anyone: the floor goes back to Planner, not the user.
    const report = settle(current, "Item 1 fixed and deployed; waiting for the next run.");
    expect(report.room.messages.at(-1)).toMatchObject({ member: "Writer", to: ["Planner"] });
    expect(report.room.active?.member).toBe("Planner");
    const [toPlanner] = sent(report.actions);
    expect(toPlanner?.text).toContain("The user handed you the floor");
    current = report.room;
    // Planner sums up without naming anyone: it works for the user, so the chain ends.
    const summary = settle(current, "All done for now.");
    expect(summary.room.messages.at(-1)).toMatchObject({ member: "Planner", to: [] });
    expect(summary.room.status).toBe("idle");
    expect(summary.actions).toEqual([]);
  });

  it("tells a member who asked for its turn, and keeps the asker when the worker answers it by name", () => {
    let current = room({ maxHops: 10 });
    current = step(current, { type: "user_posted", text: "@Planner go", at: AT }).room;
    const handed = settle(current, "@Writer check the logs.");
    const [toWriter] = sent(handed.actions);
    expect(toWriter?.text).toContain("Planner handed you the floor");
    expect(toWriter?.text).toContain("nothing wakes you afterwards");
    current = handed.room;
    // Writer answers Planner by name: Planner still works for the user afterwards.
    current = settle(current, "@Planner logs are clean.").room;
    expect(current.askers?.["Planner"]).toBeUndefined();
    const done = settle(current, "Wrapping up.");
    expect(done.room.status).toBe("idle");
  });

  it("starts everyone working for the user again when the user speaks", () => {
    let current = room({ maxHops: 10 });
    current = step(current, { type: "user_posted", text: "@Planner go", at: AT }).room;
    current = settle(current, "@Writer do it.").room;
    current = settle(current, "@Checker please verify.").room;
    expect(current.askers).toMatchObject({ Writer: "Planner", Checker: "Writer" });
    current = settle(current, "Verified.").room;
    expect(current.active?.member).toBe("Writer");
    current = step(current, { type: "stop", at: AT }).room;
    current = step(current, { type: "user_posted", text: "@Writer one more thing", at: AT }).room;
    expect(current.askers).toEqual({});
    const end = settle(current, "Done.");
    expect(end.room.status).toBe("idle");
  });

  it("goes back to the user when the member that asked has left the room", () => {
    let current = room({ maxHops: 10 });
    current = step(current, { type: "user_posted", text: "@Planner go", at: AT }).room;
    current = settle(current, "@Writer do it.").room;
    current = { ...current, members: current.members.filter((m) => m.name !== "Planner") };
    const end = settle(current, "Done.");
    expect(end.room.status).toBe("idle");
    expect(end.room.messages.at(-1)).toMatchObject({ member: "Writer", to: [] });
  });
});
