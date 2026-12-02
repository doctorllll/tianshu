import { expect, it } from "@effect/vitest";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { Tool } from "effect/ai";

import { PlanToolkit } from "./tools.ts";

// A string branch in expectedVersion (Number's JSON form adds "Infinity" / "-Infinity" / "NaN")
// led GLM-5.4 through claude-magpie to send "null" and "3" as strings, so no write ever landed.
it("offers plan_write's expectedVersion as an integer or null, with no string form", () => {
  const schema = Tool.getJsonSchema(PlanToolkit.tools.plan_write) as {
    readonly properties: Readonly<Record<string, unknown>>;
  };
  const expectedVersion = JSON.stringify(schema.properties.expectedVersion);
  expect(expectedVersion).toContain('"integer"');
  expect(expectedVersion).toContain('"null"');
  expect(expectedVersion).not.toContain('"string"');
});

it("refuses a version sent as a string", () => {
  const decode = Schema.decodeUnknownExit(
    Schema.toCodecJson(PlanToolkit.tools.plan_write.parametersSchema),
  );
  expect(Exit.isSuccess(decode({ markdown: "# Plan", expectedVersion: null }))).toBe(true);
  expect(Exit.isSuccess(decode({ markdown: "# Plan", expectedVersion: 3 }))).toBe(true);
  for (const expectedVersion of ["null", "3", "NaN"]) {
    expect(Exit.isFailure(decode({ markdown: "# Plan", expectedVersion })), expectedVersion).toBe(
      true,
    );
  }
});
