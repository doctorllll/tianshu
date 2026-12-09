/**
 * A collaboration room: several agents, each in a session of its own, talk with the user and with
 * one another as equals. Nobody directs anybody; a member speaks when the user or another member
 * hands it the floor with an @name, one member at a time, and the floor goes back to the user
 * when a reply hands it to no one or the turns of one chain run out.
 */
import * as Schema from "effect/Schema";

import {
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ChatAttachment } from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const COLLAB_ROOM_MIN_MEMBERS = 2;
export const COLLAB_ROOM_MAX_MEMBERS = 6;
/** Member turns one user message may set going before the floor goes back to the user. */
export const COLLAB_ROOM_DEFAULT_MAX_HOPS = 8;
export const COLLAB_ROOM_MAX_HOPS_LIMIT = 30;

export const CollabRoomMember = Schema.Struct({
  /** What others write after @ to hand this member the floor; unique in the room. */
  name: TrimmedNonEmptyString,
  /** What this member is good at, in the user's words; every member is told it. */
  strength: Schema.String,
  /** The member's own session, an ordinary thread in the room's project. */
  threadId: ThreadId,
  /** Whether the member has been told how the room works. */
  introduced: Schema.Boolean,
  /** The last message of the room this member was shown. */
  seen: NonNegativeInt,
});
export type CollabRoomMember = typeof CollabRoomMember.Type;

/**
 * Something the room itself says, not a person. The web turns the code into words.
 * hop_limit: a chain of member turns reached its limit; stopped: the user stopped it;
 * turn_failed: a member's run did not finish; not_started: a member could not be asked.
 */
export const CollabRoomNoteCode = Schema.Literals([
  "hop_limit",
  "stopped",
  "turn_failed",
  "not_started",
]);
export type CollabRoomNoteCode = typeof CollabRoomNoteCode.Type;

export const CollabRoomNote = Schema.Struct({
  code: CollabRoomNoteCode,
  member: Schema.NullOr(TrimmedNonEmptyString),
  detail: Schema.NullOr(Schema.String),
  /** Members who were waiting for the floor when a chain paused (e.g. hop_limit). */
  pending: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type CollabRoomNote = typeof CollabRoomNote.Type;

export const CollabRoomMessage = Schema.Struct({
  /** Counts up from 1 and is never reused, even after old messages are dropped. */
  seq: PositiveInt,
  at: Schema.String,
  author: Schema.Literals(["user", "member", "note"]),
  /** The speaking member; for a note, the member it is about. */
  member: Schema.NullOr(TrimmedNonEmptyString),
  text: Schema.String,
  /** Files or images posted with this message. */
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  note: Schema.NullOr(CollabRoomNote),
  /** The members this message hands the floor to. */
  to: Schema.Array(TrimmedNonEmptyString),
});
export type CollabRoomMessage = typeof CollabRoomMessage.Type;

/** The member working now, and the message that asked it, to tell its run from any other. */
export const CollabRoomTurn = Schema.Struct({
  member: TrimmedNonEmptyString,
  messageId: MessageId,
});
export type CollabRoomTurn = typeof CollabRoomTurn.Type;

/** idle: the floor is with the user. running: a member is working or waiting for its turn. */
export const CollabRoomStatus = Schema.Literals(["idle", "running"]);
export type CollabRoomStatus = typeof CollabRoomStatus.Type;

export const CollabRoom = Schema.Struct({
  id: TrimmedNonEmptyString,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  members: Schema.Array(CollabRoomMember),
  messages: Schema.Array(CollabRoomMessage),
  status: CollabRoomStatus,
  active: Schema.NullOr(CollabRoomTurn),
  /** Parallel in-flight turns when multiple members were asked at once. */
  activeTurns: Schema.optional(Schema.Array(CollabRoomTurn)),
  /** Members waiting for the floor, in order. */
  queue: Schema.Array(TrimmedNonEmptyString),
  /** Member turns finished since the user last spoke. */
  hops: NonNegativeInt,
  maxHops: PositiveInt,
  /** The member who spoke last: the one a message without an @ goes to. */
  lastSpeaker: Schema.NullOr(TrimmedNonEmptyString),
  /**
   * Whom each member is working for: the member that handed it the floor. A member not listed
   * works for the user. A reply that names no one goes back to the one it works for.
   */
  askers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** The user left the room unnamed: its first message names it, as a new thread is named. */
  titleAuto: Schema.optional(Schema.Boolean),
  /** Pinned rooms float near the top of active room lists. */
  pinnedAt: Schema.optional(Schema.NullOr(Schema.String)),
  /** Archived rooms leave the active sidebar list but keep all history and sessions intact. */
  archivedAt: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CollabRoom = typeof CollabRoom.Type;

export const CollabRoomList = Schema.Array(CollabRoom);
export type CollabRoomList = typeof CollabRoomList.Type;

export const CollabRoomMemberInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  strength: Schema.String,
  modelSelection: ModelSelection,
  /** Reuses an existing thread in the same project as this member's session instead of opening a new one. */
  existingThreadId: Schema.optional(ThreadId),
  /** What the member may do without asking; absent, full access, as the user works unattended. */
  runtimeMode: Schema.optional(RuntimeMode),
});
export type CollabRoomMemberInput = typeof CollabRoomMemberInput.Type;

export const CreateCollabRoomInput = Schema.Struct({
  projectId: ProjectId,
  /** Shown until the first message names the room, when `autoTitle` is set. */
  title: TrimmedNonEmptyString,
  /** The user gave no name: title the room from its first message. */
  autoTitle: Schema.optional(Schema.Boolean),
  maxHops: PositiveInt,
  members: Schema.Array(CollabRoomMemberInput),
});
export type CreateCollabRoomInput = typeof CreateCollabRoomInput.Type;

export const CreateCollabRoomResult = Schema.Struct({ roomId: TrimmedNonEmptyString });
export type CreateCollabRoomResult = typeof CreateCollabRoomResult.Type;

export const PostCollabRoomMessageInput = Schema.Struct({
  roomId: TrimmedNonEmptyString,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  /** When true and multiple members are targeted, ask them all concurrently before merging. */
  parallel: Schema.optional(Schema.Boolean),
});
export type PostCollabRoomMessageInput = typeof PostCollabRoomMessageInput.Type;

export const UpdateCollabRoomInput = Schema.Struct({
  roomId: TrimmedNonEmptyString,
  title: Schema.optional(TrimmedNonEmptyString),
  maxHops: Schema.optional(PositiveInt),
  pinned: Schema.optional(Schema.Boolean),
  archived: Schema.optional(Schema.Boolean),
  addMembers: Schema.optional(Schema.Array(CollabRoomMemberInput)),
  removeMemberNames: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type UpdateCollabRoomInput = typeof UpdateCollabRoomInput.Type;

export const CollabRoomIdInput = Schema.Struct({ roomId: TrimmedNonEmptyString });
export type CollabRoomIdInput = typeof CollabRoomIdInput.Type;

export const CollabRoomAckResult = Schema.Struct({});
export type CollabRoomAckResult = typeof CollabRoomAckResult.Type;

export class CollabRoomError extends Schema.TaggedError<CollabRoomError>()("CollabRoomError", {
  message: Schema.String,
}) {}
