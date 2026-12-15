/**
 * The rules of a collaboration room, as pure functions: whom a message is for, who takes the
 * floor next, when a chain of turns must stop. The service saves rooms and carries out the
 * actions; the reactor says when a member's run ended.
 */
import {
  type ChatAttachment,
  type CollabRoom,
  type CollabRoomMember,
  type CollabRoomMessage,
  type CollabRoomNote,
  type CollabRoomTurn,
  type MessageId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type ThreadId,
} from "@t3tools/contracts";

/** Messages kept in a room; older ones are dropped, and numbers are not reused. */
export const KEPT_MESSAGES = 300;

/** Returns every active turn in the room (single or parallel fan-out), preserving legacy `active`. */
export function activeTurnsOf(
  room: Pick<CollabRoom, "active" | "activeTurns">,
): ReadonlyArray<CollabRoomTurn> {
  if (room.activeTurns !== undefined && room.activeTurns.length > 0) {
    return room.activeTurns;
  }
  return room.active !== null ? [room.active] : [];
}

export type RoomAction =
  /** Ask a member to take its turn: `text` goes to its session as a message. */
  | {
      readonly type: "send_turn";
      readonly member: CollabRoomMember;
      readonly messageId: MessageId;
      readonly text: string;
      readonly attachments?: ReadonlyArray<ChatAttachment>;
    }
  /** Steer a member's currently running turn with a mid-turn interjection. */
  | {
      readonly type: "steer_turn";
      readonly member: CollabRoomMember;
      readonly previousSeen: number;
      readonly messageId: MessageId;
      readonly text: string;
      readonly attachments?: ReadonlyArray<ChatAttachment>;
    }
  /** Interrupt the member working now. */
  | { readonly type: "stop_turn"; readonly threadId: ThreadId };

export type RoomEvent =
  | {
      readonly type: "user_posted";
      readonly text: string;
      readonly attachments?: ReadonlyArray<ChatAttachment>;
      readonly at: string;
      readonly parallel?: boolean;
    }
  | {
      readonly type: "turn_settled";
      readonly messageId: MessageId;
      readonly ok: boolean;
      readonly reply: string | null;
      /** Why the run did not finish, when it did not. */
      readonly detail: string | null;
      readonly at: string;
    }
  /** The member could not be asked at all. */
  | {
      readonly type: "turn_not_started";
      readonly messageId: MessageId;
      readonly detail: string;
      readonly at: string;
    }
  /** A mid-turn steer could not be delivered live; fall back to queuing the member. */
  | {
      readonly type: "steer_not_delivered";
      readonly member: string;
      readonly previousSeen: number;
      readonly at: string;
    }
  | { readonly type: "stop"; readonly at: string };

export interface RoomStep {
  readonly room: CollabRoom;
  readonly actions: ReadonlyArray<RoomAction>;
}

const lastSeq = (room: CollabRoom) => room.messages.at(-1)?.seq ?? 0;

const memberNamed = (room: CollabRoom, name: string) =>
  room.members.find((member) => member.name === name);

/** Names, longest first, so that a name that starts another does not win by accident. */
const namesLongestFirst = (members: ReadonlyArray<CollabRoomMember>) =>
  members.map((member) => member.name).toSorted((a, b) => b.length - a.length);

const EMAIL_CHAR = /[A-Za-z0-9._%+-]/;

/** The members a user's message names with @ (or @all), in the order they appear; each once. */
export function mentionsIn(text: string, members: ReadonlyArray<CollabRoomMember>): string[] {
  const names = namesLongestFirst(members);
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (let index = 0; index < lower.length; index += 1) {
    if (lower[index] !== "@") continue;
    // An @ glued to a word before it is an address, not a mention.
    const before = index === 0 ? "" : text.charAt(index - 1);
    if (before !== "" && EMAIL_CHAR.test(before)) continue;
    const rest = lower.slice(index + 1);
    const hit = names.find((name) => rest.startsWith(name.toLowerCase()));
    if (hit !== undefined) {
      if (!found.includes(hit)) found.push(hit);
      continue;
    }
    if (/^all(?![a-z0-9_])/i.test(rest)) {
      for (const member of members) {
        if (!found.includes(member.name)) found.push(member.name);
      }
      index += 3;
    }
  }
  return found;
}

const LINE_DECORATION = /^[\s>*_\-→]+/;
const NAME_TRAILER = /^[\s*_:,，：、]+/;

/**
 * The members a reply hands the floor to: those named at the start of a line. A name inside a
 * sentence is only a mention, so a reply that talks about someone does not wake them.
 */
export function handoffsIn(
  reply: string,
  members: ReadonlyArray<CollabRoomMember>,
  self: string,
): string[] {
  const names = namesLongestFirst(members);
  const found: string[] = [];
  for (const line of reply.split("\n")) {
    let rest = line.replace(LINE_DECORATION, "");
    while (rest.startsWith("@")) {
      const lowerRest = rest.slice(1).toLowerCase();
      const hit = names.find((name) => lowerRest.startsWith(name.toLowerCase()));
      if (hit === undefined) break;
      if (hit !== self && !found.includes(hit)) found.push(hit);
      rest = rest.slice(1 + hit.length).replace(NAME_TRAILER, "");
    }
  }
  return found;
}

const withMessage = (room: CollabRoom, message: Omit<CollabRoomMessage, "seq">): CollabRoom => {
  const messages = [...room.messages, { ...message, seq: lastSeq(room) + 1 }];
  return {
    ...room,
    messages: messages.length > KEPT_MESSAGES ? messages.slice(-KEPT_MESSAGES) : messages,
    updatedAt: message.at,
  };
};

const withNote = (room: CollabRoom, at: string, note: CollabRoomNote): CollabRoom =>
  withMessage(room, {
    at,
    author: "note",
    member: note.member,
    text: "",
    note,
    to: [],
  });

const intro = (room: CollabRoom, me: CollabRoomMember) =>
  [
    `You are "${me.name}", a member of the collaboration room "${room.title}".`,
    "Everyone in the room is an equal: nobody directs anybody else, and each member has strengths of its own.",
    "Members:",
    ...room.members.map(
      (member) =>
        `- ${member.name}${member.name === me.name ? " (you)" : ""}: ${member.strength.trim() === "" ? "no note" : member.strength.trim()}`,
    ),
    "You all work in the same project folder, one member at a time.",
    "What you reply is posted to the room for the others to read. To hand the floor to another member, start a line with @name followed by what you need from them. A reply without such a line goes back to whoever handed you the floor: the user, or the member who asked you.",
    "Your turn ends when you reply, and nothing wakes you afterwards. Do not end it with a promise to wait and carry on later: if something must finish first, wait for it within this turn (sleep, then check) and report the result; if it cannot finish now, say what is still pending and hand back.",
    "Reply in the language the user writes in.",
  ].join("\n");

const reminder = (room: CollabRoom) =>
  `(Room "${room.title}", members: ${room.members.map((member) => member.name).join(", ")}. To hand the floor on, start a line with @name; a reply without such a line goes back to whoever handed you the floor. Nothing wakes you after you reply, so finish any waiting within your turn.)`;

/** The member `name` works for, while it is still in the room; none means the user. */
const askerOf = (room: CollabRoom, name: string): string | undefined => {
  const asker = room.askers?.[name];
  return asker !== undefined && asker !== name && memberNamed(room, asker) !== undefined
    ? asker
    : undefined;
};

/** Unseen non-note messages from others that this member has not seen yet. */
function unseenForMember(room: CollabRoom, me: CollabRoomMember): ReadonlyArray<CollabRoomMessage> {
  return room.messages.filter(
    (message) =>
      message.seq > me.seen &&
      message.author !== "note" &&
      !(message.author === "member" && message.member === me.name),
  );
}

/** Attachments from unseen messages, deduplicated by id in chronological order. */
export function relayAttachments(
  room: CollabRoom,
  me: CollabRoomMember,
): ReadonlyArray<ChatAttachment> {
  const seenIds = new Set<string>();
  const collected: Array<ChatAttachment> = [];
  for (const message of unseenForMember(room, me)) {
    for (const attachment of message.attachments ?? []) {
      if (seenIds.has(attachment.id)) continue;
      seenIds.add(attachment.id);
      collected.push(attachment);
      if (collected.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        return collected;
      }
    }
  }
  return collected;
}

/** What a member is told when its turn comes: what it has not seen yet, from everyone else. */
export function relayText(
  room: CollabRoom,
  me: CollabRoomMember,
  options?: { readonly parallel?: boolean; readonly steer?: boolean },
): string {
  const unseen = unseenForMember(room, me);
  const said = unseen.map((message) => {
    const who = message.author === "user" ? "The user" : (message.member ?? "A member");
    const attachmentNames =
      message.attachments && message.attachments.length > 0
        ? `[Attachments: ${message.attachments.map((attachment) => attachment.name).join(", ")}]`
        : null;
    const body =
      attachmentNames === null
        ? message.text
        : message.text === ""
          ? attachmentNames
          : `${message.text}\n${attachmentNames}`;
    return `--- ${who}\n${body}`;
  });
  return [
    me.introduced ? reminder(room) : intro(room, me),
    "",
    me.introduced ? "New in the room:" : "In the room so far:",
    ...said,
    "",
    ...(options?.parallel
      ? [
          "(Parallel round: multiple members are answering this message independently at the same time.)",
        ]
      : []),
    options?.steer
      ? `(Mid-turn interjection from the user in room "${room.title}": incorporate this immediately into your current turn before finishing your reply.)`
      : `It is your turn, ${me.name}. ${
          askerOf(room, me.name) === undefined
            ? "The user handed you the floor; a reply that names no one goes back to the user."
            : `${askerOf(room, me.name)} handed you the floor; a reply that names no one goes back to ${askerOf(room, me.name)}.`
        }`,
  ].join("\n");
}

/** Gives the floor to the next member waiting, or back to the user when no one is. */
function startNext(room: CollabRoom, at: string): RoomStep {
  const [name, ...rest] = room.queue;
  const member = name === undefined ? undefined : memberNamed(room, name);
  if (name === undefined) {
    return {
      room: { ...room, status: "idle", active: null, activeTurns: [], queue: [], updatedAt: at },
      actions: [],
    };
  }
  if (member === undefined) return startNext({ ...room, queue: rest }, at);
  const messageId = `message:room:${room.id}:${lastSeq(room)}:${member.threadId}` as MessageId;
  const text = relayText(room, member);
  const attachments = relayAttachments(room, member);
  const asked: CollabRoomMember = { ...member, introduced: true, seen: lastSeq(room) };
  const turn: CollabRoomTurn = { member: member.name, messageId };
  return {
    room: {
      ...room,
      status: "running",
      active: turn,
      activeTurns: [turn],
      queue: rest,
      members: room.members.map((candidate) =>
        candidate.name === member.name ? asked : candidate,
      ),
      updatedAt: at,
    },
    actions: [
      {
        type: "send_turn",
        member: asked,
        messageId,
        text,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
    ],
  };
}

function startParallel(room: CollabRoom, targets: ReadonlyArray<string>, at: string): RoomStep {
  const resolved = targets
    .map((name) => memberNamed(room, name))
    .filter((member): member is CollabRoomMember => member !== undefined);
  if (resolved.length === 0) {
    return { room: ended(room, at), actions: [] };
  }
  if (resolved.length === 1) {
    return startNext({ ...room, queue: [resolved[0]!.name] }, at);
  }
  const baseSeq = lastSeq(room);
  const turns: Array<CollabRoomTurn> = [];
  const actions: Array<RoomAction> = [];
  const askedByName = new Map<string, CollabRoomMember>();
  for (const member of resolved) {
    const messageId = `message:room:${room.id}:${baseSeq}:${member.threadId}` as MessageId;
    const text = relayText(room, member, { parallel: true });
    const attachments = relayAttachments(room, member);
    const asked: CollabRoomMember = { ...member, introduced: true, seen: baseSeq };
    askedByName.set(member.name, asked);
    turns.push({ member: member.name, messageId });
    actions.push({
      type: "send_turn",
      member: asked,
      messageId,
      text,
      ...(attachments.length > 0 ? { attachments } : {}),
    });
  }
  return {
    room: {
      ...room,
      status: "running",
      active: turns[0] ?? null,
      activeTurns: turns,
      queue: [],
      members: room.members.map((candidate) => askedByName.get(candidate.name) ?? candidate),
      updatedAt: at,
    },
    actions,
  };
}

const ended = (room: CollabRoom, at: string): CollabRoom => ({
  ...room,
  status: "idle",
  active: null,
  activeTurns: [],
  queue: [],
  updatedAt: at,
});

/** Applies what happened to the room; says what the service must do about it. */
export function step(room: CollabRoom, event: RoomEvent): RoomStep {
  switch (event.type) {
    case "user_posted": {
      const named = mentionsIn(event.text, room.members);
      const activeNow = activeTurnsOf(room);
      // Without an @, an active solo speaker gets the interjection; otherwise the last speaker or first member.
      const fallback =
        activeNow.length === 1 ? activeNow[0]!.member : (room.lastSpeaker ?? room.members[0]?.name);
      const to = named.length > 0 ? named : fallback === undefined ? [] : [fallback];
      const postedBase = withMessage(room, {
        at: event.at,
        author: "user",
        member: null,
        text: event.text,
        ...(event.attachments && event.attachments.length > 0
          ? { attachments: event.attachments }
          : {}),
        note: null,
        to,
      });
      // Posting into an archived room restores it to the active list automatically.
      const posted =
        postedBase.archivedAt != null ? { ...postedBase, archivedAt: null } : postedBase;
      if (activeNow.length === 0) {
        if (event.parallel === true && to.length > 1) {
          return startParallel({ ...posted, queue: [], hops: 0, askers: {} }, to, event.at);
        }
        return startNext({ ...posted, queue: to, hops: 0, askers: {} }, event.at);
      }
      // The user's words replace whatever was waiting for the floor, and a new chain begins,
      // with everyone working for the user again. Targeted members who are currently running
      // receive the message immediately as a live steer; remaining targets wait in the queue.
      const activeNames = new Set(activeNow.map((turn) => turn.member));
      const steeredNames = to.filter((name) => activeNames.has(name));
      const queuedNames = to.filter((name) => !activeNames.has(name));
      if (steeredNames.length === 0) {
        return {
          room: { ...posted, queue: queuedNames, hops: 0, askers: {} },
          actions: [],
        };
      }
      const seq = lastSeq(posted);
      const steerActions: Array<RoomAction> = [];
      const updatedByName = new Map<string, CollabRoomMember>();
      for (const name of steeredNames) {
        const member = memberNamed(posted, name);
        if (member === undefined) continue;
        const previousSeen = member.seen;
        const messageId = `message:room:${posted.id}:${seq}:steer:${member.threadId}` as MessageId;
        const text = relayText(posted, member, { steer: true });
        const attachments = relayAttachments(posted, member);
        const updatedMember: CollabRoomMember = { ...member, seen: seq };
        updatedByName.set(member.name, updatedMember);
        steerActions.push({
          type: "steer_turn",
          member: updatedMember,
          previousSeen,
          messageId,
          text,
          ...(attachments.length > 0 ? { attachments } : {}),
        });
      }
      return {
        room: {
          ...posted,
          members: posted.members.map(
            (candidate) => updatedByName.get(candidate.name) ?? candidate,
          ),
          queue: queuedNames,
          hops: 0,
          askers: {},
        },
        actions: steerActions,
      };
    }
    case "turn_settled": {
      const currentTurns = activeTurnsOf(room);
      const turn = currentTurns.find((candidate) => candidate.messageId === event.messageId);
      if (turn === undefined) return { room, actions: [] };
      const remaining = currentTurns.filter((candidate) => candidate.messageId !== event.messageId);
      const reply = (event.reply ?? "").trim();
      if (!event.ok || reply === "") {
        const detail = event.ok ? "The member finished without a reply." : event.detail;
        const base =
          remaining.length > 0
            ? {
                ...room,
                status: "running" as const,
                active: remaining[0] ?? null,
                activeTurns: remaining,
                updatedAt: event.at,
              }
            : ended(room, event.at);
        return {
          room: withNote(base, event.at, {
            code: "turn_failed",
            member: turn.member,
            detail,
          }),
          actions: [],
        };
      }
      const runningNames = new Set(remaining.map((candidate) => candidate.member));
      const named = handoffsIn(reply, room.members, turn.member);
      const asker = askerOf(room, turn.member);
      // A reply that names no one goes back to the member that asked for it, not the user.
      const to = named.length > 0 ? named : asker === undefined ? [] : [asker];
      const askers = { ...room.askers };
      for (const name of named) {
        // Answering the one you work for hands back; it does not make you its asker.
        if (name !== asker) askers[name] = turn.member;
      }
      const spoke = withMessage(room, {
        at: event.at,
        author: "member",
        member: turn.member,
        text: reply,
        note: null,
        to,
      });
      const queue = [
        ...spoke.queue,
        ...to.filter((name) => !spoke.queue.includes(name) && !runningNames.has(name)),
      ];
      const hops = spoke.hops + 1;
      const next: CollabRoom = {
        ...spoke,
        active: remaining[0] ?? null,
        activeTurns: remaining,
        lastSpeaker: turn.member,
        queue,
        hops,
        askers,
      };
      if (remaining.length > 0) {
        return {
          room: { ...next, status: "running" },
          actions: [],
        };
      }
      if (queue.length > 0 && hops >= next.maxHops) {
        return {
          room: withNote(ended(next, event.at), event.at, {
            code: "hop_limit",
            member: null,
            detail: String(next.maxHops),
            pending: queue,
          }),
          actions: [],
        };
      }
      return startNext(next, event.at);
    }
    case "turn_not_started": {
      const currentTurns = activeTurnsOf(room);
      const turn = currentTurns.find((candidate) => candidate.messageId === event.messageId);
      if (turn === undefined) return { room, actions: [] };
      const remaining = currentTurns.filter((candidate) => candidate.messageId !== event.messageId);
      const base =
        remaining.length > 0
          ? {
              ...room,
              status: "running" as const,
              active: remaining[0] ?? null,
              activeTurns: remaining,
              updatedAt: event.at,
            }
          : ended(room, event.at);
      return {
        room: withNote(base, event.at, {
          code: "not_started",
          member: turn.member,
          detail: event.detail,
        }),
        actions: [],
      };
    }
    case "steer_not_delivered": {
      const target = memberNamed(room, event.member);
      if (target === undefined) return { room, actions: [] };
      const restoredRoom: CollabRoom = {
        ...room,
        members: room.members.map((candidate) =>
          candidate.name === event.member
            ? { ...candidate, seen: Math.min(candidate.seen, event.previousSeen) }
            : candidate,
        ),
        queue: room.queue.includes(event.member) ? room.queue : [event.member, ...room.queue],
        updatedAt: event.at,
      };
      return activeTurnsOf(restoredRoom).length === 0
        ? startNext(restoredRoom, event.at)
        : { room: restoredRoom, actions: [] };
    }
    case "stop": {
      if (room.status === "idle") return { room, actions: [] };
      const active = activeTurnsOf(room);
      const stopActions: Array<RoomAction> = [];
      for (const turn of active) {
        const working = memberNamed(room, turn.member);
        if (working !== undefined) {
          stopActions.push({ type: "stop_turn", threadId: working.threadId });
        }
      }
      return {
        room: withNote(ended(room, event.at), event.at, {
          code: "stopped",
          member: null,
          detail: null,
        }),
        actions: stopActions,
      };
    }
  }
}

/** Checks the members of a new room; the message is what the user is told. */
export function memberProblem(
  members: ReadonlyArray<{ readonly name: string }>,
  limits: { readonly min: number; readonly max: number },
): string | null {
  if (members.length < limits.min) return `A room needs at least ${limits.min} members.`;
  if (members.length > limits.max) return `A room holds at most ${limits.max} members.`;
  const seen = new Set<string>();
  for (const { name } of members) {
    if (/[\s@]/.test(name)) return `A member's name cannot hold spaces or @: "${name}".`;
    if (name.length > 24) return `A member's name is at most 24 characters: "${name}".`;
    const key = name.toLowerCase();
    if (seen.has(key)) return `Two members are called "${name}".`;
    seen.add(key);
  }
  return null;
}
