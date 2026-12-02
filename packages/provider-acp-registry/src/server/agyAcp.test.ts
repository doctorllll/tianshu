import { describe, expect, it } from "@effect/vitest";

import { agyLaunchArgs, agyRunsTurbo, isAgyAcpCommand } from "./agyAcp.ts";

const policy = (runtimeMode: "full-access" | "auto" | "approval-required", extra = {}) => ({
  runtimeMode,
  interactionMode: "default" as const,
  cwd: null,
  ...extra,
});

describe("agy acp", () => {
  it("is known by the agy executable started with acp", () => {
    expect(isAgyAcpCommand("/h/.local/bin/agy", ["acp"])).toBe(true);
    expect(isAgyAcpCommand("agy", ["models"])).toBe(false);
    expect(isAgyAcpCommand("/x/bridges/antigravity-acp", [])).toBe(false);
  });

  it("runs Turbo only in full access", () => {
    expect(agyRunsTurbo(policy("full-access"))).toBe(true);
    expect(agyRunsTurbo(policy("auto"))).toBe(false);
    expect(agyRunsTurbo(policy("approval-required"))).toBe(false);
    expect(agyRunsTurbo(policy("full-access", { maxRuntimeMode: "auto" }))).toBe(false);
    expect(agyRunsTurbo(policy("full-access", { approvalPolicy: "on-request" }))).toBe(false);
  });

  it("adds the Turbo flag once, and drops one a user wrote when the policy asks", () => {
    expect(agyLaunchArgs(["acp"], true)).toEqual(["acp", "--dangerously-skip-permissions"]);
    expect(agyLaunchArgs(["acp", "--dangerously-skip-permissions"], true)).toEqual([
      "acp",
      "--dangerously-skip-permissions",
    ]);
    expect(agyLaunchArgs(["acp", "--dangerously-skip-permissions"], false)).toEqual(["acp"]);
  });
});
