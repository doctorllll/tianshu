import { describe, expect, it } from "vite-plus/test";

import { planModeNote } from "./planMode.ts";

describe("planModeNote", () => {
  it("tells an agent without a plan mode to clarify ambiguities and plan without acting", () => {
    const note = planModeNote({ interactionMode: "plan", driver: "acpRegistry" });
    expect(note).toContain("<plan_mode>");
    expect(note).toContain("Do not edit");
    expect(note).toContain("Clarify before guessing");
  });

  it("leaves Claude and Codex to their own plan modes", () => {
    expect(planModeNote({ interactionMode: "plan", driver: "claudeAgent" })).toBe("");
    expect(planModeNote({ interactionMode: "plan", driver: "codex" })).toBe("");
  });

  it("says nothing outside plan mode", () => {
    expect(planModeNote({ interactionMode: "default", driver: "acpRegistry" })).toBe("");
  });
});
