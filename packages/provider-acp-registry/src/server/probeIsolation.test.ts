import { describe, expect, it } from "@effect/vitest";

import { antigravityProbeIsolation } from "./probe.ts";

const join = (...parts: Array<string>) => parts.join("/").replaceAll(/\/+/gu, "/");

describe("antigravityProbeIsolation", () => {
  it("gives an agy probe a throwaway app data dir beneath the gemini dir", () => {
    expect(
      antigravityProbeIsolation(
        "/h/.local/bin/agy",
        { command: "/h/.local/bin/agy", args: ["acp"] },
        "/h",
        "antigravity-cli-probe-x",
        join,
      ),
    ).toEqual({
      args: ["acp", "--app-data-dir", "antigravity-cli-probe-x"],
      directory: "/h/.gemini/antigravity-cli-probe-x",
    });
    expect(
      antigravityProbeIsolation(
        "agy",
        { command: "agy", args: ["acp", "--gemini-dir=/g"] },
        "/h",
        "p",
        join,
      )?.directory,
    ).toBe("/g/p");
  });

  it("leaves other agents, other subcommands and a chosen app data dir alone", () => {
    const leave = (commandPath: string, args: Array<string>) =>
      antigravityProbeIsolation(commandPath, { command: commandPath, args }, "/h", "p", join);
    expect(leave("/x/bridges/antigravity-acp", [])).toBeUndefined();
    expect(leave("/h/.local/bin/agy", ["models"])).toBeUndefined();
    expect(leave("/h/.local/bin/agy", ["acp", "--app-data-dir", "mine"])).toBeUndefined();
    expect(leave("/h/.local/bin/agy", ["acp", "--app_data_dir=mine"])).toBeUndefined();
  });
});
