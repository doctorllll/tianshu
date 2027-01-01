import { expect, it } from "vite-plus/test";
import {
  projectComposerContextForProvider,
  splitOperationTarget,
  withOperationTarget,
} from "./composerContextReferences.ts";
it("keeps ordinary messages and scheduled templates untouched", () => {
  const text = "Review {bodyPath}\n\nNext step.";
  expect(withOperationTarget(text, "")).toBe(text);
  expect(projectComposerContextForProvider({ text, records: [] })).toBe(text);
  const wrapped = withOperationTarget(text, "node-a");
  expect(splitOperationTarget(wrapped)).toEqual({ text, id: "node-a" });
  expect(withOperationTarget(wrapped, "node-a")).toBe(wrapped);
  expect(withOperationTarget(wrapped, "node-b")).not.toContain("node-a");
});
it("projects a per-turn SSH instruction, never inserts the user text in the helper command", () => {
  const text = withOperationTarget("Inspect the logs. Don't use $(echo hi).", "node-a");
  const prompt = projectComposerContextForProvider({ text, records: [] });
  expect(prompt).toContain("\"$HOME/.tianshu/bin/tianshu-operate\" node-a -- 'pwd'");
  expect(prompt).toContain("Never run the work locally");
  expect(prompt.endsWith("Inspect the logs. Don't use $(echo hi).")).toBe(true);
});
it("rejects command fragments and unknown syntax as target selectors", () => {
  for (const bad of ["-a", "foo bar", "a\nb", "bob@host", "abc;exit", "a".repeat(33)]) {
    expect(() => withOperationTarget("x", bad)).toThrow();
    expect(splitOperationTarget("x\n\n[Tianshu SSH · " + bad + "]").id).toBe("");
  }
});
