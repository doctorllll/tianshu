import type { ModelSelection } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { usePlanModeStore } from "./planModeStore";

const pick = (instanceId: string, model: string) => ({ instanceId, model }) as ModelSelection;

describe("plan mode picks", () => {
  beforeEach(() => {
    usePlanModeStore.setState({ planPick: null, executePick: null, executePickByThreadKey: {} });
  });

  it("keeps the execution pick and hands back the planning pick", () => {
    const work = pick("claudeAgent", "sonnet");
    const plan = pick("zcode", "glm-5.4");
    const store = usePlanModeStore.getState();
    // Nothing remembered for planning yet: the pick stays where it is.
    expect(store.enter("t1", work)).toBeNull();
    expect(store.leave("t1", plan)).toEqual(work);
    // The next time, planning comes back on the pick it last ran on.
    expect(usePlanModeStore.getState().enter("t1", work)).toEqual(plan);
  });

  it("returns each thread to its own execution pick", () => {
    const store = usePlanModeStore.getState();
    store.enter("a", pick("claudeAgent", "sonnet"));
    store.enter("b", pick("codex", "gpt"));
    expect(usePlanModeStore.getState().leave("a", pick("zcode", "glm-5.4"))).toEqual(
      pick("claudeAgent", "sonnet"),
    );
  });

  it("falls back to the last execution pick when a thread was started after entering", () => {
    const work = pick("claudeAgent", "sonnet");
    usePlanModeStore.getState().enter("draft-1", work);
    // The draft became a thread, so its key changed.
    expect(usePlanModeStore.getState().leave("thread-1", pick("zcode", "glm-5.4"))).toEqual(work);
  });
});
