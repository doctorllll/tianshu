/**
 * What a mention of a thread shows. Status comes from the same signals as the sidebar row, so a
 * thread reads the same in both places; the notes derive nothing of their own.
 */
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type {
  CollabRoom,
  EnvironmentId,
  OrchestrationV2ThreadLinkMetadata,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import {
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  resolveThreadLastVisitedAt,
} from "~/components/Sidebar.logic";
import { useNowMinute } from "~/hooks/useNowMinute";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { collabRooms } from "~/state/collabRooms";
import {
  readThreadShell,
  useAllEnvironmentShellsBootstrapped,
  useQuietThreadShells,
  useThreadShell,
} from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { useUiStateStore } from "~/uiStateStore";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { decodeRoomMentionId, decodeThreadMentionId } from "../thread-mention";

/** The one leading icon a mention shows, in priority order. */
export type ThreadMentionStatus = "waiting" | "running" | "later" | "done" | "unread" | "idle";

export type ThreadMentionDisplay =
  | { state: "loading" }
  | { state: "missing" }
  | {
      state: "ok";
      title: string;
      status: ThreadMentionStatus;
      /** Has output not yet seen: the menu offers Mark as read. */
      unread: boolean;
      /** Snoozed or settled: the menu offers Move to Focus. */
      parked: boolean;
      /** When a snoozed thread wakes. */
      snoozedUntil: string | null;
    };

export interface ThreadMentionMetadataLookup {
  readonly data: Readonly<Record<string, OrchestrationV2ThreadLinkMetadata>> | null;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly isSuccess: boolean;
}

export function threadMentionRef(mentionId: string): ScopedThreadRef | null {
  const ref = decodeThreadMentionId(mentionId);
  return ref ? scopeThreadRef(ref.environmentId as EnvironmentId, ref.threadId as ThreadId) : null;
}

/**
 * Priority: waiting > running > later > done > unread > idle. Archived or deleted threads are
 * missing; off-shell active or settled threads fall back to link metadata once the stores settle.
 */
export function resolveThreadMentionDisplay(input: {
  ref: ScopedThreadRef | null;
  shell: EnvironmentThreadShell | null;
  shellsSettled: boolean;
  lookup: ThreadMentionMetadataLookup | null;
  lastVisitedAt: string | undefined;
  now: string;
}): ThreadMentionDisplay {
  const { ref, shell } = input;
  if (ref === null) return { state: "missing" };
  if (shell !== null) {
    if (shell.deletedAt !== null || shell.archivedAt !== null) return { state: "missing" };
    const rowStatus = resolveSidebarRowStatus({ ...shell, lastVisitedAt: input.lastVisitedAt });
    const unread = hasUnseenCompletion({ ...shell, lastVisitedAt: input.lastVisitedAt });
    const snoozed = effectiveSnoozed(shell, { now: input.now });
    const settled = shell.settledOverride === "settled";
    const status: ThreadMentionStatus =
      rowStatus === "approval" || rowStatus === "input" || rowStatus === "request"
        ? "waiting"
        : rowStatus === "preparing" || rowStatus === "working" || rowStatus === "waiting"
          ? "running"
          : snoozed
            ? "later"
            : settled
              ? "done"
              : unread
                ? "unread"
                : "idle";
    return {
      state: "ok",
      title: shell.title.trim(),
      status,
      unread,
      parked: snoozed || settled,
      snoozedUntil: snoozed ? shell.snoozedUntil : null,
    };
  }
  if (!input.shellsSettled) return { state: "loading" };
  if (input.lookup === null) return { state: "missing" };
  if (input.lookup.isSuccess) {
    const metadata = input.lookup.data?.[ref.threadId];
    if (metadata !== undefined && metadata.archived !== true) {
      const settled = metadata.settled !== false;
      return {
        state: "ok",
        title: metadata.title.trim(),
        status: settled ? "done" : "idle",
        unread: false,
        parked: settled,
        snoozedUntil: null,
      };
    }
    return input.lookup.isPending ? { state: "loading" } : { state: "missing" };
  }
  return input.lookup.error !== null && !input.lookup.isPending
    ? { state: "missing" }
    : { state: "loading" };
}

/** Reads the cached title of a mentioned thread for plain-text copy, skipping deleted/archived ones. */
export function readThreadMentionTitle(ref: ScopedThreadRef): string | null {
  const shell = readThreadShell(ref);
  if (shell !== null) {
    return shell.archivedAt !== null || shell.deletedAt !== null ? null : shell.title;
  }
  const cached = appAtomRegistry.get(
    orchestrationEnvironment.threadLinkMetadata({
      environmentId: ref.environmentId,
      input: { threadIds: [ref.threadId] },
    }),
  );
  if (!AsyncResult.isSuccess(cached)) return null;
  const metadata = cached.value[ref.threadId];
  return metadata !== undefined && metadata.archived !== true ? metadata.title : null;
}

/** A thread mention's display, following the thread live. */
export function useThreadMentionDisplay(mentionId: string): ThreadMentionDisplay {
  const ref = threadMentionRef(mentionId);
  const shell = useThreadShell(ref);
  const localLastVisitedAt = useUiStateStore((state) =>
    ref ? state.threadLastVisitedAtById[scopedThreadKey(ref)] : undefined,
  );
  const shellsSettled = useAllEnvironmentShellsBootstrapped();
  const saved = useEnvironmentIdentities().some(
    (env) => ref !== null && env.environmentId === ref.environmentId,
  );
  const lookup = useEnvironmentQuery(
    shell === null && ref !== null && shellsSettled && saved
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: ref.environmentId,
          input: { threadIds: [ref.threadId] },
        })
      : null,
  );
  const now = useNowMinute();
  return resolveThreadMentionDisplay({
    ref,
    shell,
    shellsSettled,
    lookup: saved ? lookup : null,
    lastVisitedAt: resolveThreadLastVisitedAt(shell?.lastVisitedAt, localLastVisitedAt),
    now,
  });
}

export type RoomMentionStatus = "waiting" | "running" | "archived" | "idle";

export type RoomMentionDisplay =
  | { state: "loading" }
  | { state: "missing" }
  | {
      state: "ok";
      title: string;
      status: RoomMentionStatus;
    };

export type RoomMentionRefScoped = {
  readonly environmentId: EnvironmentId;
  readonly roomId: string;
};

export function roomMentionRef(mentionId: string): RoomMentionRefScoped | null {
  const ref = decodeRoomMentionId(mentionId);
  return ref ? { environmentId: ref.environmentId as EnvironmentId, roomId: ref.roomId } : null;
}

export function resolveRoomMentionDisplay(input: {
  ref: RoomMentionRefScoped | null;
  rooms: ReadonlyArray<CollabRoom> | null;
  isPending: boolean;
  shells: ReadonlyArray<
    Pick<
      EnvironmentThreadShell,
      "environmentId" | "id" | "hasPendingApprovals" | "hasPendingUserInput"
    >
  >;
}): RoomMentionDisplay {
  const { ref } = input;
  if (ref === null) return { state: "missing" };
  if (input.rooms === null) {
    return input.isPending ? { state: "loading" } : { state: "missing" };
  }
  const room = input.rooms.find((candidate) => candidate.id === ref.roomId);
  if (room === undefined) {
    return input.isPending ? { state: "loading" } : { state: "missing" };
  }
  const memberThreadIds = new Set(room.members.map((member) => member.threadId));
  const waiting = input.shells.some(
    (shell) =>
      shell.environmentId === ref.environmentId &&
      memberThreadIds.has(shell.id) &&
      (shell.hasPendingApprovals || shell.hasPendingUserInput),
  );
  const status: RoomMentionStatus = waiting
    ? "waiting"
    : room.status === "running"
      ? "running"
      : room.archivedAt != null
        ? "archived"
        : "idle";
  return {
    state: "ok",
    title: room.title.trim(),
    status,
  };
}

/** Reads the cached title of a mentioned collaboration room for plain-text copy. */
export function readRoomMentionTitle(ref: RoomMentionRefScoped): string | null {
  const cached = appAtomRegistry.get(
    collabRooms.list({ environmentId: ref.environmentId, input: {} }),
  );
  if (!AsyncResult.isSuccess(cached)) return null;
  const room = cached.value.find((candidate) => candidate.id === ref.roomId);
  return room ? room.title : null;
}

/** A collaboration room mention's display, following the room live. */
export function useRoomMentionDisplay(mentionId: string): RoomMentionDisplay {
  const ref = roomMentionRef(mentionId);
  const query = useEnvironmentQuery(
    ref === null ? null : collabRooms.list({ environmentId: ref.environmentId, input: {} }),
  );
  const shells = useQuietThreadShells();
  return resolveRoomMentionDisplay({
    ref,
    rooms: query.data ?? null,
    isPending: query.isPending,
    shells,
  });
}
