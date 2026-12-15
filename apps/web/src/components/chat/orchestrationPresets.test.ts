import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildOrchestrationPresetConfig } from "./orchestrationPresets";

function makeProvider(
  instanceId: string,
  models: ReadonlyArray<{ slug: string; name: string; isDefault?: boolean }>,
): ServerProvider {
  return {
    instanceId: instanceId as ProviderInstanceId,
    driver: "claudeAgent",
    displayName: instanceId,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: models.map((model) => ({
      slug: model.slug,
      name: model.name,
      isDefault: model.isDefault ?? false,
      supportsThinking: false,
      capabilities: { optionDescriptors: [] },
    })),
    supportedRuntimeModes: ["full-access", "approval-required"],
    usageLimits: null,
  } as unknown as ServerProvider;
}

describe("buildOrchestrationPresetConfig", () => {
  it("picks mid-tier Builder, light Explorer, and strongest Advisor for advisor-trio", () => {
    const claude = makeProvider("claudeAgent", [
      { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
      { slug: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", isDefault: true },
      { slug: "claude-opus-4-5", name: "Claude Opus 4.5" },
    ]);
    const config = buildOrchestrationPresetConfig("advisor-trio", [claude]);
    expect(config).not.toBeNull();
    expect(config?.mode).toBe("advisor");
    expect(config?.confirmPlan).toBe(false);
    expect(config?.planner.model).toBe("claude-opus-4-5");
    expect(config?.executor.model).toBe("claude-sonnet-4-5");
    expect(config?.explorer?.model).toBe("claude-haiku-4-5");
  });

  it("picks two distinct providers for cross-vendor when multiple are enabled", () => {
    const codex = makeProvider("codex", [
      { slug: "gpt-5.3-codex", name: "GPT-5.3 Codex", isDefault: true },
    ]);
    const claude = makeProvider("claudeAgent", [
      { slug: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", isDefault: true },
      { slug: "claude-opus-4-5", name: "Claude Opus 4.5" },
    ]);
    const config = buildOrchestrationPresetConfig("cross-vendor", [codex, claude]);
    expect(config?.mode).toBe("advisor");
    expect(config?.executor.providerInstanceId).toBe("codex");
    expect(config?.planner.providerInstanceId).toBe("claudeAgent");
    expect(config?.planner.model).toBe("claude-opus-4-5");
    expect(config?.explorer).toBeNull();
  });

  it("sets classic confirm-first mode for classic-gate", () => {
    const codex = makeProvider("codex", [
      { slug: "gpt-5.3-codex", name: "GPT-5.3 Codex", isDefault: true },
    ]);
    const config = buildOrchestrationPresetConfig("classic-gate", [codex]);
    expect(config?.mode).toBe("classic");
    expect(config?.confirmPlan).toBe(true);
    expect(config?.explorer).toBeNull();
  });
});
