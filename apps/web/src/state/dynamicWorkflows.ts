import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createDynamicWorkflowAtoms } from "@t3tools/client-runtime/state/dynamic-workflows";
import type { DynamicWorkflowSnapshot, EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const dynamicWorkflows = createDynamicWorkflowAtoms(connectionAtomRuntime);

const EMPTY_SNAPSHOT: DynamicWorkflowSnapshot = {
  proposals: [],
  runs: [],
  saved: [],
};

/** Snapshot of waiting workflow proposals, runs, and saved reusable templates. */
export function useDynamicWorkflowSnapshot(
  environmentId: EnvironmentId | null,
): DynamicWorkflowSnapshot {
  const query = useEnvironmentQuery(
    environmentId === null ? null : dynamicWorkflows.snapshot({ environmentId, input: {} }),
  );
  return query.data ?? EMPTY_SNAPSHOT;
}

/** Step worker sessions owned by dynamic workflows, so sidebars keep them under workflow cards. */
export function useDynamicWorkflowThreadKeys(
  environmentId: EnvironmentId | null,
): ReadonlySet<string> {
  const snapshot = useDynamicWorkflowSnapshot(environmentId);
  if (environmentId === null) return new Set();
  const keys = new Set<string>();
  for (const run of snapshot.runs) {
    for (const step of run.steps) {
      if (step.threadId !== null) {
        keys.add(scopedThreadKey(scopeThreadRef(environmentId, step.threadId)));
      }
    }
  }
  return keys;
}
