import { createCollabRoomAtoms } from "@t3tools/client-runtime/state/collab-rooms";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { CollabRoom, EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const collabRooms = createCollabRoomAtoms(connectionAtomRuntime);

const NONE: ReadonlyArray<CollabRoom> = [];

/** The environment's rooms, the most recently active first. */
export function useCollabRooms(environmentId: EnvironmentId | null): ReadonlyArray<CollabRoom> {
  const query = useEnvironmentQuery(
    environmentId === null ? null : collabRooms.list({ environmentId, input: {} }),
  );
  return (query.data ?? NONE).toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

/** The sessions that belong to rooms, as scoped thread keys: the sidebar keeps them out of its list. */
export function useCollabRoomThreadKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const rooms = useCollabRooms(environmentId);
  if (environmentId === null) return new Set();
  return new Set(
    rooms.flatMap((room) =>
      room.members.map((member) => scopedThreadKey(scopeThreadRef(environmentId, member.threadId))),
    ),
  );
}
