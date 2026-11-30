import { describe, expect, it } from "vite-plus/test";

import {
  antigravityFindings,
  effectiveRuntimeMode,
  FINDINGS,
  isAntigravity,
} from "./executorPreflight.ts";

const config = (userSettings: Record<string, unknown>) => JSON.stringify({ userSettings });

describe("antigravityFindings", () => {
  it("says nothing when the app's settings are open", () => {
    expect(
      antigravityFindings(
        config({
          enableTerminalSandbox: false,
          nonWorkspaceFileAccessPolicy: "AGENT_SETTING_POLICY_ALLOW",
          autoExecutionPolicy: "CASCADE_COMMANDS_AUTO_EXECUTION_EAGER",
        }),
      ),
    ).toEqual([]);
  });

  it("warns about a terminal sandbox that is on", () => {
    expect(antigravityFindings(config({ enableTerminalSandbox: true }))).toEqual([
      { level: "warning", message: FINDINGS.sandbox },
    ]);
  });

  it("warns about outside access that is denied, not about one that only asks", () => {
    expect(
      antigravityFindings(config({ nonWorkspaceFileAccessPolicy: "AGENT_SETTING_POLICY_DENY" })),
    ).toEqual([{ level: "warning", message: FINDINGS.outside }]);
    expect(
      antigravityFindings(config({ nonWorkspaceFileAccessPolicy: "AGENT_SETTING_POLICY_ASK" })),
    ).toEqual([]);
  });

  it("does not guess from a file it cannot read", () => {
    expect(antigravityFindings("not json")).toEqual([]);
    expect(antigravityFindings("{}")).toEqual([]);
    expect(antigravityFindings("null")).toEqual([]);
  });
});

describe("effectiveRuntimeMode", () => {
  it("defaults to full access and steps down to what the agent offers", () => {
    expect(effectiveRuntimeMode(undefined, undefined)).toBe("full-access");
    expect(effectiveRuntimeMode("approval-required", ["full-access"])).toBe("approval-required");
    expect(effectiveRuntimeMode(undefined, ["approval-required", "auto-accept-edits"])).toBe(
      "auto-accept-edits",
    );
  });
});

describe("isAntigravity", () => {
  it("recognises the agent by its driver, id or name", () => {
    const named = (instanceId: string, displayName?: string) =>
      ({ driver: "acpRegistry", instanceId, displayName }) as never;
    expect(isAntigravity(named("antigravity", "Antigravity"))).toBe(true);
    expect(isAntigravity(named("custom", "My Antigravity bridge"))).toBe(true);
    expect(isAntigravity(named("claudeAgent", "Claude"))).toBe(false);
  });
});
