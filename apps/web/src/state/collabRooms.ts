import { createCollabRoomAtoms } from "@t3tools/client-runtime/state/collab-rooms";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import type { CollabRoom, EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { useVisibleThreadShells } from "./entities";
import { usePrimaryEnvironmentId } from "./environments";
import { conversationRows } from "./conversationRows";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const collabRooms = createCollabRoomAtoms(connectionAtomRuntime);

const NONE: ReadonlyArray<CollabRoom> = [];

/** The environment's rooms, the most recently active first. */
export function useCollabRooms(environmentId: EnvironmentId | null): ReadonlyArray<CollabRoom> {
  return (useRoomSnapshot(environmentId) ?? NONE).toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

function useRoomSnapshot(environmentId: EnvironmentId | null) {
  return useEnvironmentQuery(
    environmentId === null ? null : collabRooms.list({ environmentId, input: {} }),
  ).data;
}

/** Show each room once, including rooms linked to pre-existing conversations. */
export function useConversationRows(project: ScopedProjectRef | null) {
  const environmentId = usePrimaryEnvironmentId();
  return conversationRows(
    useVisibleThreadShells(),
    useRoomSnapshot(environmentId),
    environmentId,
    project,
  );
}

const sidebarRoomSnapshots = Atom.make((get) => {
  const ids = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
  const primary = get(primaryEnvironmentIdAtom);
  if (primary !== null) ids.add(primary);
  const snapshots = new Map<EnvironmentId, readonly CollabRoom[] | null>();
  for (const environmentId of ids) {
    const result = get(collabRooms.list({ environmentId, input: {} }));
    snapshots.set(
      environmentId,
      AsyncResult.getOrElse(result, () => null),
    );
  }
  return snapshots;
}).pipe(Atom.withLabel("web-sidebar-room-snapshots"));

export function useSidebarRoomSnapshots() {
  return useAtomValue(sidebarRoomSnapshots);
}
