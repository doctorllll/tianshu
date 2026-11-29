import { beforeEach, describe, expect, it } from "vite-plus/test";

import { type OrchestrationConfig, useOrchestrationStore } from "./orchestrationStore";

const target = (model: string) =>
  ({ providerInstanceId: "claudeAgent", model, options: [] }) as never;
const config = (planner: string, executor: string): OrchestrationConfig => ({
  planner: target(planner),
  executor: target(executor),
  maxRounds: 3,
  confirmPlan: true,
});

describe("orchestrationStore", () => {
  beforeEach(() => {
    useOrchestrationStore.setState({ configByKey: {}, last: null, dialogKey: null });
  });

  it("keeps each composer's choice apart and offers the latest one again", () => {
    const store = useOrchestrationStore.getState();
    store.enable("a", config("opus", "flash"));
    store.enable("b", config("fable", "flash"));
    const state = useOrchestrationStore.getState();
    expect(state.configByKey.a?.planner.model).toBe("opus");
    expect(state.configByKey.b?.planner.model).toBe("fable");
    expect(state.last?.planner.model).toBe("fable");
  });

  it("turns one composer off without touching the other or the offered choice", () => {
    const store = useOrchestrationStore.getState();
    store.enable("a", config("opus", "flash"));
    store.enable("b", config("fable", "flash"));
    store.disable("a");
    const state = useOrchestrationStore.getState();
    expect(state.configByKey.a).toBeUndefined();
    expect(state.configByKey.b).toBeDefined();
    expect(state.last?.planner.model).toBe("fable");
  });

  it("closes the dialog when a choice is saved", () => {
    const store = useOrchestrationStore.getState();
    store.openDialog("a");
    expect(useOrchestrationStore.getState().dialogKey).toBe("a");
    store.enable("a", config("opus", "flash"));
    expect(useOrchestrationStore.getState().dialogKey).toBeNull();
  });
});
