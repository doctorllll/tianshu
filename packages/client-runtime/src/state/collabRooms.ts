import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Collaboration rooms, and the commands that open one, speak in it, stop it and remove it. */
export function createCollabRoomAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:collab-rooms",
      tag: WS_METHODS.subscribeCollabRooms,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:collab-rooms:create",
      tag: WS_METHODS.createCollabRoom,
    }),
    post: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:collab-rooms:post",
      tag: WS_METHODS.postCollabRoomMessage,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:collab-rooms:update",
      tag: WS_METHODS.updateCollabRoom,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:collab-rooms:stop",
      tag: WS_METHODS.stopCollabRoom,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:collab-rooms:remove",
      tag: WS_METHODS.removeCollabRoom,
    }),
  };
}
