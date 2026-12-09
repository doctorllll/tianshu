import { createVibeLearningAtoms } from "@t3tools/client-runtime/state/vibe-learning";
import type {
  EnvironmentId,
  VibeLearningDomainSynthesis,
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
  VibeLearningSession,
  WikiMemoryVault,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const vibeLearning = createVibeLearningAtoms(connectionAtomRuntime);

const NONE: ReadonlyArray<VibeLearningSession> = [];
const NONE_NODES: ReadonlyArray<VibeLearningKnowledgeNode> = [];
const NONE_EDGES: ReadonlyArray<VibeLearningKnowledgeEdge> = [];
const NONE_SYNTHESES: ReadonlyArray<VibeLearningDomainSynthesis> = [];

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

/** The environment's Vibe Learning knowledge graph (concepts, semantic edges, and domain syntheses). */
export function useVibeLearningKnowledge(environmentId: EnvironmentId | null): {
  readonly nodes: ReadonlyArray<VibeLearningKnowledgeNode>;
  readonly edges: ReadonlyArray<VibeLearningKnowledgeEdge>;
  readonly syntheses: ReadonlyArray<VibeLearningDomainSynthesis>;
} {
  const query = useEnvironmentQuery(
    environmentId === null ? null : vibeLearning.snapshot({ environmentId, input: {} }),
  );
  return {
    nodes: (query.data?.nodes ?? NONE_NODES).toSorted((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    ),
    edges: query.data?.edges ?? NONE_EDGES,
    syntheses: (query.data?.syntheses ?? NONE_SYNTHESES).toSorted((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    ),
  };
}

/** Shared ~/llm-wiki health, graph, and entity conflict overview via wiki-engine. */
export function useWikiMemoryOverview(
  environmentId: EnvironmentId | null,
  vault: WikiMemoryVault = "memory",
) {
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : vibeLearning.wikiOverview({
          environmentId,
          input: { vault, limit: 500, minConflictDocs: 2, conflictLimit: 25 },
        }),
  );
}

/** Full Markdown detail and backlinks for a single ~/llm-wiki note. */
export function useWikiMemoryNote(
  environmentId: EnvironmentId | null,
  slug: string | null,
  vault: WikiMemoryVault = "memory",
) {
  return useEnvironmentQuery(
    environmentId === null || !slug
      ? null
      : vibeLearning.wikiRead({
          environmentId,
          input: { slug, vault },
        }),
  );
}
