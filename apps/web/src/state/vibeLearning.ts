import { createVibeLearningAtoms } from "@t3tools/client-runtime/state/vibe-learning";
import type { EnvironmentId, VibeLearningSession } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const vibeLearning = createVibeLearningAtoms(connectionAtomRuntime);

const NONE: ReadonlyArray<VibeLearningSession> = [];

/** The environment's Vibe Learning sessions, most recently updated first. */
export function useVibeLearningSessions(
  environmentId: EnvironmentId | null,
): ReadonlyArray<VibeLearningSession> {
  const query = useEnvironmentQuery(
    environmentId === null ? null : vibeLearning.snapshot({ environmentId, input: {} }),
  );
  return (query.data?.sessions ?? NONE).toSorted((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}
