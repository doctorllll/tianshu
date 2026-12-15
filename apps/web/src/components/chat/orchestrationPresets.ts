import type {
  OrchestrationLoopMode,
  OrchestrationLoopTarget,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";

import type { OrchestrationConfig } from "~/orchestrationStore";
import { defaultEffort, subSessionEffortControl } from "./SubSessionButton";
import { defaultSubSessionModel, rankSubSessionAgents } from "./subSessionPrompt";

export type OrchestrationPresetId = "advisor-trio" | "cross-vendor" | "classic-gate";

export interface OrchestrationPresetMeta {
  readonly id: OrchestrationPresetId;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly mode: OrchestrationLoopMode;
  readonly confirmPlan: boolean;
  readonly maxRounds: number;
}

export const ORCHESTRATION_PRESETS: ReadonlyArray<OrchestrationPresetMeta> = [
  {
    id: "advisor-trio",
    labelKey: "Builder + Explorer + Advisor",
    descriptionKey: "Mid-tier builds, light explores, top model audits",
    mode: "advisor",
    confirmPlan: false,
    maxRounds: 3,
  },
  {
    id: "cross-vendor",
    labelKey: "Cross-vendor pair",
    descriptionKey: "Two distinct agents: one builds, the other audits",
    mode: "advisor",
    confirmPlan: false,
    maxRounds: 3,
  },
  {
    id: "classic-gate",
    labelKey: "Plan & approve first",
    descriptionKey: "Review the full plan before execution starts",
    mode: "classic",
    confirmPlan: true,
    maxRounds: 3,
  },
];

function targetFor(
  provider: ServerProvider,
  modelSlug: string,
  preferHighestEffort = false,
): OrchestrationLoopTarget {
  const control = subSessionEffortControl(provider, modelSlug);
  const level =
    preferHighestEffort && control !== undefined
      ? (control.options.at(-1)?.id ?? defaultEffort(control))
      : defaultEffort(control);
  return {
    providerInstanceId: provider.instanceId as ProviderInstanceId,
    model: modelSlug,
    options: control !== undefined && level !== null ? [{ id: control.id, value: level }] : [],
  };
}

function findMatchingModel(
  provider: ServerProvider,
  patterns: ReadonlyArray<RegExp>,
): string | null {
  for (const pattern of patterns) {
    const match = provider.models.find(
      (model) => pattern.test(model.slug) || pattern.test(model.name),
    );
    if (match !== undefined) return match.slug;
  }
  return null;
}

const STRONG_PATTERNS = [/\bopus\b/i, /\bo3\b/i, /\bmax\b/i, /\bpro\b/i, /\bhigh\b/i];
const BUILDER_PATTERNS = [/\bsonnet\b/i, /\bcodex[- ]mini\b/i, /\bcodex\b/i, /\bflash\b/i];
const EXPLORER_PATTERNS = [/\bhaiku\b/i, /\bflash[- ]?lite\b/i, /\bmini\b/i, /\bfast\b/i];

function pickAdvisorTarget(
  providers: ReadonlyArray<ServerProvider>,
): OrchestrationLoopTarget | null {
  for (const provider of providers) {
    const strong = findMatchingModel(provider, STRONG_PATTERNS);
    if (strong !== null) return targetFor(provider, strong, true);
  }
  const first = providers[0];
  const fallback = defaultSubSessionModel(first);
  return first !== undefined && fallback !== null ? targetFor(first, fallback, true) : null;
}

function pickBuilderTarget(
  providers: ReadonlyArray<ServerProvider>,
): OrchestrationLoopTarget | null {
  for (const provider of providers) {
    const builder = findMatchingModel(provider, BUILDER_PATTERNS);
    if (builder !== null) return targetFor(provider, builder, false);
  }
  const first = providers[0];
  const fallback = defaultSubSessionModel(first);
  return first !== undefined && fallback !== null ? targetFor(first, fallback, false) : null;
}

function pickExplorerTarget(
  providers: ReadonlyArray<ServerProvider>,
  builder: OrchestrationLoopTarget,
): OrchestrationLoopTarget | null {
  for (const provider of providers) {
    const explorer = findMatchingModel(provider, EXPLORER_PATTERNS);
    if (
      explorer !== null &&
      !(provider.instanceId === builder.providerInstanceId && explorer === builder.model)
    ) {
      return targetFor(provider, explorer, false);
    }
  }
  return null;
}

/**
 * Builds a complete orchestration preset config from the enabled providers available right now,
 * gracefully falling back when fewer providers or model tiers exist.
 */
export function buildOrchestrationPresetConfig(
  presetId: OrchestrationPresetId,
  providers: ReadonlyArray<ServerProvider>,
): OrchestrationConfig | null {
  const ranked = rankSubSessionAgents(providers, 0)
    .map((entry) => entry.provider)
    .filter((provider) => defaultSubSessionModel(provider) !== null);
  if (ranked.length === 0) return null;

  const meta = ORCHESTRATION_PRESETS.find((preset) => preset.id === presetId)!;
  if (presetId === "cross-vendor") {
    const builderProvider = ranked[0]!;
    const advisorProvider = ranked[1] ?? ranked[0]!;
    const builderModel = defaultSubSessionModel(builderProvider)!;
    const advisorModel =
      findMatchingModel(advisorProvider, STRONG_PATTERNS) ??
      defaultSubSessionModel(advisorProvider)!;
    return {
      mode: meta.mode,
      planner: targetFor(advisorProvider, advisorModel, true),
      executor: targetFor(builderProvider, builderModel, false),
      explorer: null,
      maxRounds: meta.maxRounds,
      confirmPlan: meta.confirmPlan,
    };
  }

  if (presetId === "classic-gate") {
    const first = ranked[0]!;
    const defaultModel = defaultSubSessionModel(first)!;
    return {
      mode: meta.mode,
      planner: targetFor(first, defaultModel, true),
      executor: targetFor(first, defaultModel, false),
      explorer: null,
      maxRounds: meta.maxRounds,
      confirmPlan: meta.confirmPlan,
    };
  }

  const executor = pickBuilderTarget(ranked);
  const planner = pickAdvisorTarget(ranked);
  if (executor === null || planner === null) return null;
  const explorer = pickExplorerTarget(ranked, executor);
  return {
    mode: meta.mode,
    planner,
    executor,
    explorer,
    maxRounds: meta.maxRounds,
    confirmPlan: meta.confirmPlan,
  };
}
