import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Plan → execute → review loops on threads, and the commands that start, confirm and stop them. */
export function createOrchestrationLoopAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:orchestration-loops",
      tag: WS_METHODS.subscribeOrchestrationLoops,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:orchestration-loops:start",
      tag: WS_METHODS.startOrchestrationLoop,
    }),
    confirm: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:orchestration-loops:confirm",
      tag: WS_METHODS.confirmOrchestrationLoop,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:orchestration-loops:stop",
      tag: WS_METHODS.stopOrchestrationLoop,
    }),
  };
}
