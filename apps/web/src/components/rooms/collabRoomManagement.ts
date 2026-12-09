import type { CollabRoom } from "@t3tools/contracts";

export type RoomsHubTab = "active" | "attention" | "pinned" | "archived";

export interface SidebarRoomsSelection {
  readonly visible: ReadonlyArray<CollabRoom>;
  readonly hiddenActiveCount: number;
  readonly totalActiveCount: number;
  readonly archivedCount: number;
  readonly attentionCount: number;
  readonly runningCount: number;
}

export interface RoomExcerpt {
  readonly author: "user" | "member";
  readonly name: string | null;
  readonly text: string;
}

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const EXCERPT_MAX_CHARS = 140;

/** Whether a room has been archived (hidden from the active sidebar list). */
export function isRoomArchived(room: Pick<CollabRoom, "archivedAt">): boolean {
  return room.archivedAt !== undefined && room.archivedAt !== null;
}

/** Whether a room is actively pinned near the top (archived rooms never count as pinned). */
export function isRoomPinned(room: Pick<CollabRoom, "pinnedAt" | "archivedAt">): boolean {
  return !isRoomArchived(room) && room.pinnedAt !== undefined && room.pinnedAt !== null;
}

/** Latest activity timestamp for a room: its newest message, else updatedAt, else createdAt. */
export function roomLastActivityIso(
  room: Pick<CollabRoom, "messages" | "updatedAt" | "createdAt">,
): string {
  return room.messages.at(-1)?.at ?? room.updatedAt ?? room.createdAt;
}

function parseIsoMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Priority rank for active rooms: needs attention (0) > running (1) > pinned (2) > idle (3). */
function roomPriorityRank(
  room: Pick<CollabRoom, "id" | "status" | "pinnedAt" | "archivedAt">,
  attentionIds: ReadonlySet<string>,
): number {
  if (attentionIds.has(room.id)) return 0;
  if (room.status === "running") return 1;
  if (isRoomPinned(room)) return 2;
  return 3;
}

/** Sorts rooms by priority rank, then latest activity descending, then id. */
export function sortRoomsForDisplay(
  rooms: ReadonlyArray<CollabRoom>,
  attentionIds: ReadonlySet<string>,
): ReadonlyArray<CollabRoom> {
  return rooms.toSorted((left, right) => {
    const rankDiff = roomPriorityRank(left, attentionIds) - roomPriorityRank(right, attentionIds);
    if (rankDiff !== 0) return rankDiff;
    const timeDiff = parseIsoMs(roomLastActivityIso(right)) - parseIsoMs(roomLastActivityIso(left));
    if (timeDiff !== 0) return timeDiff;
    return left.id.localeCompare(right.id);
  });
}

/**
 * Selects the rooms shown in the sidebar: active rooms only, always keeping rooms that need
 * attention, are running, or match `activeRoomId`, and filling up to `limit` with pinned and
 * most recently active rooms.
 */
export function selectSidebarRooms(
  rooms: ReadonlyArray<CollabRoom>,
  options: {
    readonly attentionIds: ReadonlySet<string>;
    readonly activeRoomId?: string | null | undefined;
    readonly limit?: number;
  },
): SidebarRoomsSelection {
  const limit = options.limit ?? 5;
  const active: Array<CollabRoom> = [];
  let archivedCount = 0;
  for (const room of rooms) {
    if (isRoomArchived(room)) {
      archivedCount += 1;
    } else {
      active.push(room);
    }
  }

  const sorted = sortRoomsForDisplay(active, options.attentionIds);
  const mustShow = new Set<string>();
  let attentionCount = 0;
  let runningCount = 0;
  for (const room of sorted) {
    const needsAttention = options.attentionIds.has(room.id);
    if (needsAttention) attentionCount += 1;
    if (room.status === "running") runningCount += 1;
    if (needsAttention || room.status === "running" || room.id === options.activeRoomId) {
      mustShow.add(room.id);
    }
  }

  const visible: Array<CollabRoom> = [];
  const chosenIds = new Set<string>();
  for (const room of sorted) {
    if (!mustShow.has(room.id)) continue;
    visible.push(room);
    chosenIds.add(room.id);
  }
  for (const room of sorted) {
    if (visible.length >= limit) break;
    if (chosenIds.has(room.id)) continue;
    visible.push(room);
    chosenIds.add(room.id);
  }

  // Re-sort selected rows by priority/recency so an opened idle room settles in natural order.
  const orderedVisible = sortRoomsForDisplay(visible, options.attentionIds);

  return {
    visible: orderedVisible,
    hiddenActiveCount: Math.max(0, sorted.length - orderedVisible.length),
    totalActiveCount: sorted.length,
    archivedCount,
    attentionCount,
    runningCount,
  };
}

/** Filters and orders rooms for the `/rooms` management hub page. */
export function filterRoomsForHub(
  rooms: ReadonlyArray<CollabRoom>,
  options: {
    readonly tab: RoomsHubTab;
    readonly projectId: string;
    readonly query: string;
    readonly attentionIds: ReadonlySet<string>;
    readonly projectTitlesById: ReadonlyMap<string, string>;
  },
): ReadonlyArray<CollabRoom> {
  const normalizedQuery = options.query.trim().toLowerCase();
  const matchesTab = (room: CollabRoom): boolean => {
    switch (options.tab) {
      case "active":
        return !isRoomArchived(room);
      case "attention":
        return (
          !isRoomArchived(room) && (options.attentionIds.has(room.id) || room.status === "running")
        );
      case "pinned":
        return isRoomPinned(room);
      case "archived":
        return isRoomArchived(room);
    }
  };

  const filtered = rooms.filter((room) => {
    if (!matchesTab(room)) return false;
    if (options.projectId !== "all" && room.projectId !== options.projectId) return false;
    if (normalizedQuery === "") return true;

    const projectTitle = options.projectTitlesById.get(room.projectId) ?? "";
    const lastExcerpt = extractRoomLastExcerpt(room)?.text ?? "";
    const searchable = [
      room.title,
      projectTitle,
      ...room.members.flatMap((member) => [member.name, member.strength]),
      lastExcerpt,
    ]
      .join(" ")
      .toLowerCase();
    return searchable.includes(normalizedQuery);
  });

  if (options.tab === "archived") {
    return filtered.toSorted((left, right) => {
      const rightAt = parseIsoMs(right.archivedAt ?? roomLastActivityIso(right));
      const leftAt = parseIsoMs(left.archivedAt ?? roomLastActivityIso(left));
      if (rightAt !== leftAt) return rightAt - leftAt;
      return left.id.localeCompare(right.id);
    });
  }
  return sortRoomsForDisplay(filtered, options.attentionIds);
}

/** Extracts a concise single-line preview of the newest user or member message in the room. */
export function extractRoomLastExcerpt(room: Pick<CollabRoom, "messages">): RoomExcerpt | null {
  for (let index = room.messages.length - 1; index >= 0; index -= 1) {
    const message = room.messages[index]!;
    if (message.author === "note") continue;
    const collapsed = message.text.replace(/\s+/g, " ").trim();
    const raw =
      collapsed !== ""
        ? collapsed
        : message.attachments && message.attachments.length > 0
          ? message.attachments.map((attachment) => attachment.name).join(", ")
          : "";
    if (raw === "") continue;
    const text = raw.length > EXCERPT_MAX_CHARS ? `${raw.slice(0, EXCERPT_MAX_CHARS - 1)}…` : raw;
    return {
      author: message.author,
      name: message.member,
      text,
    };
  }
  return null;
}

function interpolatePlain(source: string, values?: Readonly<Record<string, unknown>>): string {
  if (!values) return source;
  return source.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

/** Formats a compact relative timestamp for sidebar rows and hub cards. */
export function formatRoomRelativeTime(
  iso: string,
  format: (source: string, values?: Readonly<Record<string, unknown>>) => string = interpolatePlain,
  nowMs: number = Date.now(),
): string {
  const ts = parseIsoMs(iso);
  if (ts === 0) return "";
  const elapsed = Math.max(0, nowMs - ts);
  if (elapsed < MS_PER_MINUTE) return format("Just now");
  if (elapsed < MS_PER_HOUR) {
    return format("{count}m", { count: Math.floor(elapsed / MS_PER_MINUTE) });
  }
  if (elapsed < MS_PER_DAY) {
    return format("{count}h", { count: Math.floor(elapsed / MS_PER_HOUR) });
  }
  const days = Math.floor(elapsed / MS_PER_DAY);
  if (days === 1) return format("1d");
  if (days < 7) return format("{count}d", { count: days });
  const date = new Date(ts);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** Returns active, unpinned, idle rooms without pending requests older than `staleDays`. */
export function findStaleIdleRooms(
  rooms: ReadonlyArray<CollabRoom>,
  options: {
    readonly attentionIds: ReadonlySet<string>;
    readonly staleDays?: number;
    readonly nowMs?: number;
  },
): ReadonlyArray<CollabRoom> {
  const nowMs = options.nowMs ?? Date.now();
  const cutoffMs = (options.staleDays ?? 7) * MS_PER_DAY;
  return rooms.filter((room) => {
    if (isRoomArchived(room) || isRoomPinned(room)) return false;
    if (room.status === "running" || options.attentionIds.has(room.id)) return false;
    const activityMs = parseIsoMs(roomLastActivityIso(room));
    return activityMs > 0 && nowMs - activityMs > cutoffMs;
  });
}
