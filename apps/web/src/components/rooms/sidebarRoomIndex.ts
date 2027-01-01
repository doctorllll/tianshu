import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { CollabRoom, EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { subtaskThreadKey } from "../../sidebarSubtasks";
import type { SidebarThreadSummary } from "../../types";
import { isRoomArchived, roomLastActivityIso } from "./collabRoomManagement";

export interface SidebarRoom {
  readonly environmentId: EnvironmentId;
  readonly room: CollabRoom;
  readonly children: readonly SidebarThreadSummary[];
  readonly needsAttention: boolean;
}

export function sidebarRoomIndex(
  snapshots: ReadonlyMap<EnvironmentId, readonly CollabRoom[] | null>,
  threads: readonly SidebarThreadSummary[],
) {
  type Entry = {
    environmentId: EnvironmentId;
    room: CollabRoom;
    children: SidebarThreadSummary[];
    needsAttention: boolean;
  };
  const rooms = new Map<string, Entry>();
  for (const [environmentId, list] of snapshots) {
    for (const room of list ?? []) {
      const key = JSON.stringify([environmentId, room.id]);
      const previous = rooms.get(key);
      if (!previous || previous.room.updatedAt < room.updatedAt) {
        rooms.set(key, { environmentId, room, children: [], needsAttention: false });
      }
    }
  }
  const byThread = new Map<string, Entry>();
  // The record outlives a member shell. Attached chats need not have reserved ids.
  for (const entry of rooms.values()) {
    for (const member of entry.room.members) {
      byThread.set(scopedThreadKey(scopeThreadRef(entry.environmentId, member.threadId)), entry);
    }
  }
  const roomThreadKeys = new Set(byThread.keys());
  const byKey = new Map(threads.map((thread) => [subtaskThreadKey(thread), thread]));
  for (const [key, thread] of byKey) {
    if (thread.deletedAt) continue;
    if (thread.id.startsWith("thread:room:") && snapshots.get(thread.environmentId) == null) {
      // Only a successful snapshot can distinguish a removed room from a slow subscription.
      roomThreadKeys.add(key);
    }
    let owner = byThread.get(key);
    if (!owner && (thread.delegatedFrom || thread.lineage.relationshipToParent === "subagent")) {
      let cursor: SidebarThreadSummary | undefined = thread;
      const seen = new Set<string>([key]);
      while (cursor) {
        const { delegatedFrom, lineage }: SidebarThreadSummary = cursor;
        if (lineage.relationshipToParent === "fork") break;
        const parent: string | null = delegatedFrom
          ? scopedThreadKey(delegatedFrom)
          : lineage.relationshipToParent === "subagent" && lineage.parentThreadId
            ? scopedThreadKey(scopeThreadRef(cursor.environmentId, lineage.parentThreadId))
            : null;
        if (parent && seen.has(parent)) break;
        if (parent) {
          seen.add(parent);
          owner = byThread.get(parent);
          if (owner) break;
          const ancestor: SidebarThreadSummary | undefined = byKey.get(parent);
          if (ancestor) {
            cursor = ancestor;
            continue;
          }
        }
        if (lineage.relationshipToParent === "subagent") {
          owner = byThread.get(
            scopedThreadKey(scopeThreadRef(cursor.environmentId, lineage.rootThreadId)),
          );
        }
        break;
      }
      if (owner) {
        byThread.set(key, owner);
        roomThreadKeys.add(key);
        if (!thread.lineage.sideChat && !thread.archivedAt) owner.children.push(thread);
      }
    }
    if (owner && (thread.hasPendingApprovals || thread.hasPendingUserInput))
      owner.needsAttention = true;
  }
  return { rooms: [...rooms.values()] as readonly SidebarRoom[], roomThreadKeys };
}

type Project = {
  readonly projectKey: string;
  readonly memberProjectRefs: readonly ScopedProjectRef[];
};

export function roomsByProject(rooms: readonly SidebarRoom[], projects: readonly Project[]) {
  const owners = new Map<string, string>();
  for (const project of projects) {
    for (const ref of project.memberProjectRefs) {
      const key = scopedProjectKey(ref);
      if (!owners.has(key)) owners.set(key, project.projectKey);
    }
  }
  const result = new Map<string, SidebarRoom[]>();
  for (const entry of rooms) {
    const owner = owners.get(
      scopedProjectKey(scopeProjectRef(entry.environmentId, entry.room.projectId)),
    );
    if (owner === undefined) continue;
    const bucket = result.get(owner) ?? [];
    bucket.push(entry);
    result.set(owner, bucket);
  }
  return result;
}

export function latestRoomActivity(entries: readonly SidebarRoom[] | undefined): number {
  let latest = 0;
  for (const { room } of entries ?? []) {
    const at = Date.parse(isRoomArchived(room) ? room.archivedAt! : roomLastActivityIso(room));
    if (Number.isFinite(at)) latest = Math.max(latest, at);
  }
  return latest;
}
