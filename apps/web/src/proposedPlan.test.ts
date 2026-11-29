import { describe, expect, it } from "vite-plus/test";

import { latestImplementablePlan } from "./proposedPlan";

const item = (type: string, rest: Record<string, unknown> = {}) => ({ item: { type, ...rest } });

describe("latestImplementablePlan", () => {
  it("prefers the proposed plan over the line that follows it", () => {
    expect(
      latestImplementablePlan([
        item("user_message"),
        item("proposed_plan", { markdown: " # Plan " }),
        item("assistant_message", { text: "Plan submitted." }),
      ]),
    ).toBe("# Plan");
  });

  it("reads the last reply of an agent that has no plan mode", () => {
    expect(
      latestImplementablePlan([
        item("user_message"),
        item("assistant_message", { text: "Looking at it." }),
        item("assistant_message", { text: "1. Do this\n2. Do that" }),
      ]),
    ).toBe("1. Do this\n2. Do that");
  });

  it("ignores what came before the user's last message", () => {
    expect(
      latestImplementablePlan([
        item("proposed_plan", { markdown: "old" }),
        item("user_message"),
        item("assistant_message", { text: "" }),
      ]),
    ).toBeNull();
  });

  it("waits for a streaming reply to finish", () => {
    expect(
      latestImplementablePlan([
        item("user_message"),
        item("assistant_message", { text: "half a pla", streaming: true }),
      ]),
    ).toBeNull();
  });
});
