import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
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
  };
}
