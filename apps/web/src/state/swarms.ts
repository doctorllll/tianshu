import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createSwarmAtoms } from "@t3tools/client-runtime/state/swarms";
import type { EnvironmentId, SwarmSnapshot } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const swarms = createSwarmAtoms(connectionAtomRuntime);

const EMPTY_SNAPSHOT: SwarmSnapshot = {
  proposals: [],
  swarms: [],
};

/** Snapshot of waiting swarm proposals and active/finished swarms. */
export function useSwarmSnapshot(environmentId: EnvironmentId | null): SwarmSnapshot {
  const query = useEnvironmentQuery(
    environmentId === null ? null : swarms.snapshot({ environmentId, input: {} }),
  );
  return query.data ?? EMPTY_SNAPSHOT;
}

/** Worker sessions owned by swarms so sidebars group them under their swarm card instead of cluttering lists. */
export function useSwarmThreadKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const snapshot = useSwarmSnapshot(environmentId);
  if (environmentId === null) return new Set();
  const keys = new Set<string>();
  for (const swarm of snapshot.swarms) {
    for (const member of swarm.members) {
      keys.add(scopedThreadKey(scopeThreadRef(environmentId, member.threadId)));
    }
  }
  return keys;
}
