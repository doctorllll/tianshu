import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as EffectAcpSchema from "effect-acp/compat";

import { normalizeAcpRegistryLiveConfiguration, withReasoningPerModel } from "./probe.ts";

const modelOption = (current: string): EffectAcpSchema.SessionConfigOption => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: current,
  options: [
    { value: "gemini-4-neon", name: "Gemini 4 Neon" },
    { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
  ],
});

const thoughtLevel = (
  levels: ReadonlyArray<string>,
  current: string,
): EffectAcpSchema.SessionConfigOption => ({
  id: "thought_level",
  name: "Thinking Level",
  category: "thought_level",
  type: "select",
  currentValue: current,
  options: levels.map((level) => ({ value: level, name: level })),
});

const mode: EffectAcpSchema.SessionConfigOption = {
  id: "mode",
  name: "Mode",
  category: "mode",
  type: "select",
  currentValue: "default",
  options: [
    { value: "default", name: "Default" },
    { value: "plan", name: "Plan" },
  ],
};

// What `agy acp` reports after switching the session to each model.
const reportedFor: Record<string, ReadonlyArray<EffectAcpSchema.SessionConfigOption>> = {
  "gemini-4-carbon": [
    modelOption("gemini-4-carbon"),
    thoughtLevel(["low", "medium", "high"], "high"),
    mode,
  ],
  "gemini-pro-orchestrator-neon": [modelOption("gemini-pro-orchestrator-neon"), mode],
};

describe("withReasoningPerModel", () => {
  it.effect("takes each model's own thinking levels, and none for a model without them", () =>
    Effect.gen(function* () {
      const session = normalizeAcpRegistryLiveConfiguration([
        modelOption("gemini-4-neon"),
        thoughtLevel(["low", "medium", "high", "xhigh"], "high"),
        mode,
      ]);
      // Before: only the session's current model knows its levels.
      assert.isTrue(session.models.every((model) => model.reasoningEffort === undefined));

      const asked: Array<string> = [];
      const filled = yield* withReasoningPerModel(session, (modelId) =>
        Effect.sync(() => {
          asked.push(modelId);
          return reportedFor[modelId];
        }),
      );

      assert.deepStrictEqual(asked, ["gemini-4-carbon", "gemini-pro-orchestrator-neon"]);
      const byId = new Map(filled.models.map((model) => [model.id, model]));
      assert.strictEqual(byId.get("gemini-4-neon")?.reasoningEffort, undefined);
      const carbon = byId.get("gemini-4-carbon")?.reasoningEffort;
      assert.strictEqual(carbon?.id, "thought_level");
      assert.strictEqual(carbon?.type, "select");
      assert.deepStrictEqual(
        carbon?.type === "select" ? carbon.options.map((option) => option.id) : [],
        ["low", "medium", "high"],
      );
      assert.strictEqual(carbon?.type === "select" ? carbon.currentValue : undefined, "high");
      assert.strictEqual(byId.get("gemini-pro-orchestrator-neon")?.reasoningEffort, null);
      assert.deepStrictEqual(filled.configOptions, session.configOptions);
      assert.strictEqual(filled.currentModelId, "gemini-4-neon");
    }),
  );

  it.effect("leaves a model as it was when switching to it fails", () =>
    Effect.gen(function* () {
      const session = normalizeAcpRegistryLiveConfiguration([
        modelOption("gemini-4-neon"),
        thoughtLevel(["low", "high"], "high"),
      ]);
      const filled = yield* withReasoningPerModel(session, () => Effect.undefined);
      assert.deepStrictEqual(filled.models, session.models);
    }),
  );
});
