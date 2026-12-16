import { describe, expect, it } from "@effect/vitest";

import { agyAcpArguments, isAgyAcpCommand } from "./agyCommand.ts";

describe("agy acp command", () => {
  it("is known by the agy executable started with acp", () => {
    expect(isAgyAcpCommand("/h/.local/bin/agy", ["acp"])).toBe(true);
    expect(isAgyAcpCommand("C:\\tools\\agy.exe", ["acp"])).toBe(true);
    expect(isAgyAcpCommand("agy", ["models"])).toBe(false);
    expect(isAgyAcpCommand("/x/bridges/antigravity-acp", [])).toBe(false);
  });

  it("is known by the skills wrapper too, which runs `agy acp` itself", () => {
    expect(isAgyAcpCommand("/x/bridges/agy-acp-skills", [])).toBe(true);
    expect(isAgyAcpCommand("/usr/bin/env", ["python3", "/x/bridges/agy-acp-skills.py"])).toBe(true);
    expect(isAgyAcpCommand("/x/bridges/agy-acp-skills-old", [])).toBe(false);
  });

  it("names what agy is started with, wherever the command came from", () => {
    expect(agyAcpArguments("/h/.local/bin/agy", ["acp", "--gemini-dir", "/g"])).toEqual([
      "acp",
      "--gemini-dir",
      "/g",
    ]);
    // The wrapper puts `acp` first and hands on whatever follows it.
    expect(agyAcpArguments("/x/bridges/agy-acp-skills", [])).toEqual(["acp"]);
    expect(
      agyAcpArguments("/usr/bin/env", ["python3", "/x/bridges/agy-acp-skills.py", "--model", "m"]),
    ).toEqual(["acp", "--model", "m"]);
    expect(agyAcpArguments("agy", ["models"])).toBeUndefined();
    expect(agyAcpArguments("/x/bridges/antigravity-acp", [])).toBeUndefined();
  });

  it("does not take an argument that happens to be named like the wrapper for the wrapper", () => {
    expect(agyAcpArguments("agy", ["acp", "--gemini-dir", "/x/agy-acp-skills"])).toEqual([
      "acp",
      "--gemini-dir",
      "/x/agy-acp-skills",
    ]);
  });
});
