import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Swarms: pending team proposals and active/recent shared-board swarm sessions. */
export function createSwarmAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:swarms",
      tag: WS_METHODS.subscribeSwarms,
    }),
    respondProposal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:swarms:respond-proposal",
      tag: WS_METHODS.respondSwarmProposal,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:swarms:start",
      tag: WS_METHODS.startSwarm,
    }),
    postMessage: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:swarms:post-message",
      tag: WS_METHODS.postSwarmMessage,
    }),
    stopMember: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:swarms:stop-member",
      tag: WS_METHODS.stopSwarmMember,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:swarms:stop",
      tag: WS_METHODS.stopSwarm,
    }),
  };
}
