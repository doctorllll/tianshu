import { createOrchestrationLoopAtoms } from "@t3tools/client-runtime/state/orchestration-loops";

import { connectionAtomRuntime } from "../connection/runtime";

export const orchestrationLoops = createOrchestrationLoopAtoms(connectionAtomRuntime);
