import type {
  CollabRoom,
  CollabRoomMember,
  CollabRoomMessage,
  CollabRoomTurn,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  RunId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { chineseDuration } from "~/i18n/conversationLabel";

/** Returns every active turn in the room (single or parallel fan-out), preserving legacy `active`. */
export function activeTurnsOf(
  room: Pick<CollabRoom, "active" | "activeTurns">,
): ReadonlyArray<CollabRoomTurn> {
  if (room.activeTurns !== undefined && room.activeTurns.length > 0) {
    return room.activeTurns;
  }
  return room.active !== null ? [room.active] : [];
}

export interface ActiveMemberProgress {
  readonly streamingText: string | null;
  readonly activeToolTitle: string | null;
  readonly completedToolCount: number;
}

const EMPTY_PROGRESS: ActiveMemberProgress = {
  streamingText: null,
  activeToolTitle: null,
  completedToolCount: 0,
};

const ACTIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

const WORK_ITEM_TYPES = new Set<OrchestrationV2TurnItem["type"]>([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
  "proposed_plan",
  "todo_list",
  "compaction",
]);

function clampLabel(text: string): string {
  const firstLine = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return firstLine.length > 64 ? `${firstLine.slice(0, 61)}...` : firstLine;
}

function workItemLabel(item: OrchestrationV2TurnItem): string | null {
  if (typeof item.title === "string" && item.title.trim() !== "") {
    return clampLabel(item.title);
  }
  switch (item.type) {
    case "dynamic_tool":
      return item.toolName ? clampLabel(item.toolName) : null;
    case "file_change":
      return clampLabel(item.fileName);
    case "command_execution":
      return item.input.trim() !== "" ? clampLabel(item.input) : null;
    case "file_search":
      return item.pattern ? clampLabel(item.pattern) : null;
    case "web_search":
      return item.patterns?.[0] ? clampLabel(item.patterns[0]) : null;
    default:
      return null;
  }
}

export type ActiveMemberProgressSource = Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "messages" | "turnItems"
>;

/**
 * Extracts the active turn's live streaming reply and running/completed tool summary for the
 * collaboration room speaker bubble, following any restart-continuation chain from `messageId`.
 */
export function extractActiveMemberProgress(
  projection: ActiveMemberProgressSource | null,
  messageId: string,
): ActiveMemberProgress {
  if (projection === null) return EMPTY_PROGRESS;

  const rootRun = projection.runs.find((candidate) => candidate.userMessageId === messageId);
  let targetRun = rootRun;
  if (targetRun !== undefined) {
    for (let hops = 0; hops < projection.runs.length; hops++) {
      const next = projection.runs.find(
        (candidate) => candidate.restartContinuationOfRunId === targetRun?.id,
      );
      if (next === undefined) break;
      targetRun = next;
    }
  } else {
    targetRun = projection.runs
      .filter((candidate) => ACTIVE_RUN_STATUSES.has(candidate.status))
      .toSorted((left, right) => right.ordinal - left.ordinal)[0];
  }

  if (targetRun === undefined) return EMPTY_PROGRESS;

  const latestReply = projection.messages
    .filter(
      (message) =>
        message.role === "assistant" &&
        message.runId === targetRun.id &&
        message.text.trim() !== "",
    )
    .at(-1);

  const runWorkItems = projection.turnItems
    .filter((item) => item.runId === targetRun.id && WORK_ITEM_TYPES.has(item.type))
    .toSorted((left, right) => left.ordinal - right.ordinal);

  let completedToolCount = 0;
  let activeToolTitle: string | null = null;
  for (const item of runWorkItems) {
    if (item.status === "completed") {
      completedToolCount += 1;
    } else if (item.status === "running" || item.status === "waiting") {
      activeToolTitle = workItemLabel(item) ?? activeToolTitle;
    }
  }

  return {
    streamingText: latestReply?.text ?? null,
    activeToolTitle,
    completedToolCount,
  };
}

const EMAIL_CHAR = /[A-Za-z0-9._%+-]/;

export interface DraftRoutingPreview {
  readonly recipients: ReadonlyArray<string>;
  readonly isAll: boolean;
  readonly isDefault: boolean;
}

/**
 * Mirrors `roomMachine.mentionsIn` + default fallback so the composer previews who will receive
 * the user's draft (including `@all`).
 */
export function resolveDraftRecipients(
  text: string,
  members: ReadonlyArray<Pick<CollabRoomMember, "name">>,
  lastSpeaker: string | null,
  activeMembers?: ReadonlyArray<string>,
): DraftRoutingPreview {
  const names = members.map((member) => member.name).toSorted((a, b) => b.length - a.length);
  const lower = text.toLowerCase();
  const found: string[] = [];
  let isAll = false;
  for (let index = 0; index < lower.length; index += 1) {
    if (lower[index] !== "@") continue;
    const before = index === 0 ? "" : text.charAt(index - 1);
    if (before !== "" && EMAIL_CHAR.test(before)) continue;
    const rest = lower.slice(index + 1);
    const hit = names.find((name) => rest.startsWith(name.toLowerCase()));
    if (hit !== undefined) {
      if (!found.includes(hit)) found.push(hit);
      continue;
    }
    if (/^all(?![a-z0-9_])/i.test(rest)) {
      isAll = true;
      for (const member of members) {
        if (!found.includes(member.name)) found.push(member.name);
      }
      index += 3;
    }
  }
  if (found.length > 0) {
    return { recipients: found, isAll, isDefault: false };
  }
  const fallback =
    activeMembers !== undefined && activeMembers.length === 1
      ? activeMembers[0]
      : (lastSpeaker ?? members[0]?.name);
  return {
    recipients: fallback === undefined ? [] : [fallback],
    isAll: false,
    isDefault: true,
  };
}

/**
 * Resolves who was next in line when a `hop_limit` note paused the chain, supporting both new
 * notes (`note.pending`) and historical notes by inspecting the preceding message's `to` list.
 */
export function resolveHopLimitPending(
  messages: ReadonlyArray<Pick<CollabRoomMessage, "author" | "note" | "to">>,
  noteIndex: number,
): ReadonlyArray<string> {
  const note = messages[noteIndex]?.note;
  if (note?.code !== "hop_limit") return [];
  if (note.pending !== undefined && note.pending.length > 0) {
    return note.pending;
  }
  for (let index = noteIndex - 1; index >= 0; index -= 1) {
    const candidate = messages[index]!;
    if (candidate.author !== "note") {
      return candidate.to;
    }
  }
  return [];
}

const MAX_TURN_DURATION_MS = 6 * 60 * 60 * 1000;

/** Computes the elapsed duration for a member's reply relative to the preceding timeline entry. */
export function computeTurnDurationMs(
  messages: ReadonlyArray<Pick<CollabRoomMessage, "author" | "at">>,
  index: number,
): number | null {
  if (index <= 0 || messages[index]?.author !== "member") return null;
  const end = Date.parse(messages[index]!.at);
  const start = Date.parse(messages[index - 1]!.at);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  const delta = end - start;
  return delta >= 1_000 && delta <= MAX_TURN_DURATION_MS ? delta : null;
}

export function formatTurnDuration(durationMs: number, isZh: boolean): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  let formatted: string;
  if (totalSeconds < 60) {
    formatted = `${totalSeconds}s`;
  } else {
    const totalMinutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (totalMinutes < 60) {
      formatted = `${totalMinutes}m ${seconds}s`;
    } else {
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      formatted = `${hours}h ${String(minutes).padStart(2, "0")}m`;
    }
  }
  return isZh ? chineseDuration(formatted) : formatted;
}

export function buildRoomTranscriptMarkdown(
  room: Pick<CollabRoom, "title" | "members" | "messages">,
  options?: {
    readonly userLabel?: string;
    readonly membersLabel?: string;
  },
): string {
  const userLabel = options?.userLabel ?? "You";
  const membersLabel = options?.membersLabel ?? "Members";
  const lines = [
    `# ${room.title}`,
    "",
    `${membersLabel}: ${room.members.map((member) => member.name).join(", ")}`,
  ];
  for (const message of room.messages) {
    if (message.author === "note" || message.text.trim() === "") continue;
    const speaker = message.author === "user" ? userLabel : (message.member ?? "Member");
    lines.push("", `## ${speaker} (${message.at})`, "", message.text.trim());
  }
  return lines.join("\n");
}

export type CollabPlaybookId = "blind_review" | "pipeline" | "synthesize";

export function buildCollabPlaybookDraft(
  id: CollabPlaybookId,
  members: ReadonlyArray<Pick<CollabRoomMember, "name">>,
  lastSpeaker: string | null,
  templates: {
    readonly blindReview: string;
    readonly pipeline: string;
    readonly synthesize: string;
  },
): { readonly text: string; readonly parallel: boolean } {
  switch (id) {
    case "blind_review":
      return {
        text: `@all ${templates.blindReview}`,
        parallel: true,
      };
    case "pipeline": {
      const first = members[0]?.name;
      const second = members[1]?.name ?? first;
      if (first === undefined || second === undefined) {
        return { text: "", parallel: false };
      }
      return {
        text: templates.pipeline.replace("{first}", `@${first}`).replace("{second}", `@${second}`),
        parallel: false,
      };
    }
    case "synthesize": {
      const target = lastSpeaker ?? members[0]?.name;
      if (target === undefined) {
        return { text: templates.synthesize, parallel: false };
      }
      return {
        text: `@${target} ${templates.synthesize}`,
        parallel: false,
      };
    }
  }
}

export interface MemberChangedFile {
  readonly path: string;
  readonly displayPath: string;
  readonly additions: number;
  readonly deletions: number;
  readonly count: number;
  /** The run of the latest change to this file, to open its diff. */
  readonly runId: RunId | null;
  /** When that latest change was last updated, in epoch milliseconds (0 when unknown). */
  readonly updatedAtMs: number;
}

const MAX_MEMBER_CHANGED_FILES = 200;

type FileChangeTurnItem = Extract<OrchestrationV2TurnItem, { readonly type: "file_change" }>;
/**
 * What the changed-files views read from a turn item: the quiet thread structure
 * (which drops streamed text) fits as well as the full projection.
 */
export type ChangedFileSourceItem =
  | (Pick<FileChangeTurnItem, "type" | "fileName" | "additions" | "deletions"> &
      Partial<Pick<FileChangeTurnItem, "runId" | "updatedAt">>)
  | { readonly type: Exclude<OrchestrationV2TurnItem["type"], "file_change"> };

const epochMillisOf = (value: unknown): number => {
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

/** Files a member's session changed, newest first, one entry per path (a member session only ever works in its room). */
export function extractMemberChangedFiles(
  turnItems: ReadonlyArray<ChangedFileSourceItem> | undefined,
  cwd?: string,
  limit: number = MAX_MEMBER_CHANGED_FILES,
): ReadonlyArray<MemberChangedFile> {
  if (turnItems === undefined || turnItems.length === 0) return [];
  const normalizedCwd = cwd ? cwd.replace(/\/+$/, "") : "";
  const cwdPrefix = normalizedCwd ? `${normalizedCwd}/` : "";
  const toDisplayPath = (rawPath: string): string =>
    cwdPrefix !== "" && rawPath.startsWith(cwdPrefix) ? rawPath.slice(cwdPrefix.length) : rawPath;

  const byDisplay = new Map<string, MemberChangedFile>();
  const order: Array<string> = [];

  for (let index = turnItems.length - 1; index >= 0; index -= 1) {
    const item = turnItems[index]!;
    if (item.type !== "file_change") continue;
    const rawPath = item.fileName;
    const displayPath = toDisplayPath(rawPath);
    const additions = item.additions ?? 0;
    const deletions = item.deletions ?? 0;
    const existing = byDisplay.get(displayPath);
    if (existing !== undefined) {
      byDisplay.set(displayPath, {
        ...existing,
        additions: existing.additions + additions,
        deletions: existing.deletions + deletions,
        count: existing.count + 1,
      });
      continue;
    }
    order.push(displayPath);
    byDisplay.set(displayPath, {
      path: rawPath,
      displayPath,
      additions,
      deletions,
      count: 1,
      runId: item.runId ?? null,
      updatedAtMs: epochMillisOf(item.updatedAt),
    });
  }

  return order.slice(0, limit).map((key) => byDisplay.get(key)!);
}

export interface RoomChangedFileMember {
  readonly name: string;
  readonly path: string;
  readonly runId: RunId | null;
  readonly count: number;
  readonly updatedAtMs: number;
}

/** A file some members of the room changed, with who changed it (latest first). */
export interface RoomChangedFile {
  readonly displayPath: string;
  readonly additions: number;
  readonly deletions: number;
  readonly count: number;
  readonly updatedAtMs: number;
  readonly members: ReadonlyArray<RoomChangedFileMember>;
}

/** Merges every member's changed files into one list by path, most recently changed first. */
export function mergeRoomChangedFiles(
  perMember: ReadonlyArray<{
    readonly name: string;
    readonly files: ReadonlyArray<MemberChangedFile>;
  }>,
): ReadonlyArray<RoomChangedFile> {
  const byPath = new Map<string, RoomChangedFile>();
  for (const { name, files } of perMember) {
    for (const file of files) {
      const member: RoomChangedFileMember = {
        name,
        path: file.path,
        runId: file.runId,
        count: file.count,
        updatedAtMs: file.updatedAtMs,
      };
      const existing = byPath.get(file.displayPath);
      byPath.set(
        file.displayPath,
        existing === undefined
          ? {
              displayPath: file.displayPath,
              additions: file.additions,
              deletions: file.deletions,
              count: file.count,
              updatedAtMs: file.updatedAtMs,
              members: [member],
            }
          : {
              ...existing,
              additions: existing.additions + file.additions,
              deletions: existing.deletions + file.deletions,
              count: existing.count + file.count,
              updatedAtMs: Math.max(existing.updatedAtMs, file.updatedAtMs),
              members: [...existing.members, member].toSorted(
                (left, right) => right.updatedAtMs - left.updatedAtMs,
              ),
            },
      );
    }
  }
  return [...byPath.values()].toSorted(
    (left, right) =>
      right.updatedAtMs - left.updatedAtMs || left.displayPath.localeCompare(right.displayPath),
  );
}

/**
 * The path to reveal in a member's diff view, which names files from the session's folder:
 * a file outside that folder still shows as an absolute path, so it only opens the turn.
 */
export function memberDiffRevealPath(displayPath: string): string | undefined {
  return /^(?:\/|[A-Za-z]:[\\/])/.test(displayPath) ? undefined : displayPath;
}

/** What a member's session is doing now: the label of its latest running or waiting work item. */
export function latestMemberActivity(
  turnItems: ReadonlyArray<{ readonly type: string; readonly status: string }> | undefined,
): string | null {
  if (turnItems === undefined) return null;
  for (let index = turnItems.length - 1; index >= 0; index -= 1) {
    const item = turnItems[index]!;
    if (!WORK_ITEM_TYPES.has(item.type as OrchestrationV2TurnItem["type"])) continue;
    if (item.status !== "running" && item.status !== "waiting") continue;
    return workItemLabel(item as OrchestrationV2TurnItem);
  }
  return null;
}

/** How many times a member has spoken in the room (its posted replies). */
export function memberReplyCount(room: Pick<CollabRoom, "messages">, memberName: string): number {
  return room.messages.filter(
    (message) => message.author === "member" && message.member === memberName,
  ).length;
}

const MAX_QUOTE_EXCERPT_LENGTH = 160;

export function buildQuoteReplyDraft(memberName: string, messageText: string): string {
  const lines = messageText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (lines.length === 0) return `@${memberName} `;
  // A quoted "@name" would wake that member too; a full-width ＠ reads the same and wakes no one.
  const joined = lines.join(" ").replaceAll("@", "＠");
  const excerpt =
    joined.length > MAX_QUOTE_EXCERPT_LENGTH
      ? `${joined.slice(0, MAX_QUOTE_EXCERPT_LENGTH - 3)}...`
      : joined;
  return `@${memberName}\n> ${excerpt}\n\n`;
}

export interface CustomCollabPlaybook {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly parallel: boolean;
}

export const CUSTOM_PLAYBOOKS_STORAGE_KEY = "tianshu.collabRoom.customPlaybooks.v1";
const MAX_CUSTOM_PLAYBOOKS = 20;

export function loadCustomPlaybooks(
  storage: Pick<Storage, "getItem"> | null | undefined = globalThis.localStorage,
): ReadonlyArray<CustomCollabPlaybook> {
  if (!storage) return [];
  try {
    const raw = storage.getItem(CUSTOM_PLAYBOOKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: Array<CustomCollabPlaybook> = [];
    for (const candidate of parsed) {
      if (typeof candidate !== "object" || candidate === null) continue;
      const record = candidate as Record<string, unknown>;
      if (
        typeof record.id !== "string" ||
        typeof record.title !== "string" ||
        typeof record.prompt !== "string" ||
        typeof record.parallel !== "boolean"
      ) {
        continue;
      }
      const title = record.title.trim();
      const prompt = record.prompt.trim();
      if (record.id.trim() === "" || title === "" || prompt === "") continue;
      items.push({ id: record.id.trim(), title, prompt, parallel: record.parallel });
      if (items.length >= MAX_CUSTOM_PLAYBOOKS) break;
    }
    return items;
  } catch {
    return [];
  }
}

export function saveCustomPlaybooks(
  items: ReadonlyArray<CustomCollabPlaybook>,
  storage: Pick<Storage, "setItem"> | null | undefined = globalThis.localStorage,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      CUSTOM_PLAYBOOKS_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_CUSTOM_PLAYBOOKS)),
    );
  } catch {
    // Best-effort local persistence; ignore quota or restricted storage.
  }
}

export function addCustomPlaybook(
  list: ReadonlyArray<CustomCollabPlaybook>,
  input: {
    readonly title: string;
    readonly prompt: string;
    readonly parallel: boolean;
    readonly id?: string;
  },
): ReadonlyArray<CustomCollabPlaybook> {
  const title = input.title.trim();
  const prompt = input.prompt.trim();
  if (title === "" || prompt === "") return list;
  const id = input.id?.trim() || `pb-${Date.now().toString(36)}`;
  const next: CustomCollabPlaybook = {
    id,
    title,
    prompt,
    parallel: input.parallel,
  };
  return [next, ...list.filter((item) => item.id !== id)].slice(0, MAX_CUSTOM_PLAYBOOKS);
}

export function removeCustomPlaybook(
  list: ReadonlyArray<CustomCollabPlaybook>,
  id: string,
): ReadonlyArray<CustomCollabPlaybook> {
  return list.filter((item) => item.id !== id);
}
