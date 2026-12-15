import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Dynamic workflows: pending proposals, live/finished runs, and saved reusable templates. */
export function createDynamicWorkflowAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:dynamic-workflows",
      tag: WS_METHODS.subscribeDynamicWorkflows,
    }),
    respondProposal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:dynamic-workflows:respond-proposal",
      tag: WS_METHODS.respondWorkflowProposal,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:dynamic-workflows:start",
      tag: WS_METHODS.startDynamicWorkflow,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:dynamic-workflows:stop",
      tag: WS_METHODS.stopDynamicWorkflow,
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:dynamic-workflows:save",
      tag: WS_METHODS.saveDynamicWorkflow,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:dynamic-workflows:delete",
      tag: WS_METHODS.deleteDynamicWorkflow,
    }),
  };
}
