/**
 * A note mentions a Tianshu thread or collaboration room by one marked character in the node text
 * (`{ kind: "session" | "room", id }`). The id packs the environment and target ids so
 * the mention survives moves.
 */
export const THREAD_MENTION_KIND = "session";
export const ROOM_MENTION_KIND = "room";
export const ROOM_MENTION_DRAG_TYPE = "application/x-t3-sidebar-room";

export type ThreadMentionRef = { environmentId: string; threadId: string };
export type RoomMentionRef = { environmentId: string; roomId: string };

export function encodeThreadMentionId(ref: ThreadMentionRef): string {
  return `${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.threadId)}`;
}

export function decodeThreadMentionId(id: string): ThreadMentionRef | null {
  const parts = id.split("/");
  if (parts.length !== 2) return null;
  try {
    const environmentId = decodeURIComponent(parts[0]!);
    const threadId = decodeURIComponent(parts[1]!);
    return environmentId && threadId ? { environmentId, threadId } : null;
  } catch {
    return null;
  }
}

export function encodeRoomMentionId(ref: RoomMentionRef): string {
  return `${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.roomId)}`;
}

export function decodeRoomMentionId(id: string): RoomMentionRef | null {
  const parts = id.split("/");
  if (parts.length !== 2) return null;
  try {
    const environmentId = decodeURIComponent(parts[0]!);
    const roomId = decodeURIComponent(parts[1]!);
    return environmentId && roomId ? { environmentId, roomId } : null;
  } catch {
    return null;
  }
}

const THREAD_LINK_PATTERN = /^tianshu:\/\/thread\/([^/\s?#]+)\/([^/\s?#]+)$/u;
const ROOM_LINK_PATTERN = /^tianshu:\/\/room\/([^/\s?#]+)\/([^/\s?#]+)$/u;

/** `tianshu://thread/<environmentId>/<threadId>`: the plain-text form of a thread mention. */
export function buildThreadLink(ref: ThreadMentionRef): string {
  return `tianshu://thread/${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.threadId)}`;
}

/** `tianshu://room/<environmentId>/<roomId>`: the plain-text form of a room mention. */
export function buildRoomLink(ref: RoomMentionRef): string {
  return `tianshu://room/${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.roomId)}`;
}

/** The mention id a pasted thread link points at, or null for any other text. */
export function readPastedThreadMentionId(raw: string): string | null {
  const match = THREAD_LINK_PATTERN.exec(raw.trim());
  if (!match) return null;
  try {
    return encodeThreadMentionId({
      environmentId: decodeURIComponent(match[1]!),
      threadId: decodeURIComponent(match[2]!),
    });
  } catch {
    return null;
  }
}

/** The mention id a pasted room link points at, or null for any other text. */
function readPastedRoomMentionId(raw: string): string | null {
  const match = ROOM_LINK_PATTERN.exec(raw.trim());
  if (!match) return null;
  try {
    return encodeRoomMentionId({
      environmentId: decodeURIComponent(match[1]!),
      roomId: decodeURIComponent(match[2]!),
    });
  } catch {
    return null;
  }
}

/** Resolves either a pasted thread link or a pasted room link into a mention target. */
export function readPastedMentionTarget(
  raw: string,
): { kind: typeof THREAD_MENTION_KIND | typeof ROOM_MENTION_KIND; id: string } | null {
  const threadId = readPastedThreadMentionId(raw);
  if (threadId !== null) return { kind: THREAD_MENTION_KIND, id: threadId };
  const roomId = readPastedRoomMentionId(raw);
  if (roomId !== null) return { kind: ROOM_MENTION_KIND, id: roomId };
  return null;
}
