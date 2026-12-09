import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Vibe Learning interactive visual explanations, follow-ups, teach-back, and mental-model bookmarks. */
export function createVibeLearningAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:vibe-learning",
      tag: WS_METHODS.subscribeVibeLearning,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:start",
      tag: WS_METHODS.startVibeLearning,
    }),
    ask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:ask",
      tag: WS_METHODS.askVibeLearning,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:stop",
      tag: WS_METHODS.stopVibeLearning,
    }),
    toggleKept: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:toggleKept",
      tag: WS_METHODS.toggleVibeLearningKept,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:remove",
      tag: WS_METHODS.removeVibeLearningSession,
    }),
    saveConcept: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:saveConcept",
      tag: WS_METHODS.saveVibeLearningConcept,
    }),
    updateConcept: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:updateConcept",
      tag: WS_METHODS.updateVibeLearningConcept,
    }),
    removeConcept: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:removeConcept",
      tag: WS_METHODS.removeVibeLearningConcept,
    }),
    upsertEdge: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:upsertEdge",
      tag: WS_METHODS.upsertVibeLearningEdge,
    }),
    removeEdge: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:removeEdge",
      tag: WS_METHODS.removeVibeLearningEdge,
    }),
    synthesizeDomain: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:synthesizeDomain",
      tag: WS_METHODS.synthesizeVibeLearningDomain,
    }),
    extractHistory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:extractHistory",
      tag: WS_METHODS.extractVibeLearningHistory,
    }),
    syncMarkdown: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:syncMarkdown",
      tag: WS_METHODS.syncVibeLearningMarkdown,
    }),
    wikiOverview: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:vibe-learning:wikiOverview",
      tag: WS_METHODS.getWikiMemoryOverview,
      staleTimeMs: 30_000,
    }),
    wikiRead: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:vibe-learning:wikiRead",
      tag: WS_METHODS.readWikiMemoryNote,
      staleTimeMs: 15_000,
    }),
    wikiCommit: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:vibe-learning:wikiCommit",
      tag: WS_METHODS.commitWikiMemory,
    }),
  };
}
