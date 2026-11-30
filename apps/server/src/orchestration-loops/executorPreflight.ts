/**
 * What the user should know before the executor starts, so a plan is not found out to be stuck
 * only after a round: things that would stop the executor or make it wait. Read-only. Another
 * agent's own settings are the user's to change in that agent's app, so they are only reported.
 */
import type {
  OrchestrationLoop,
  OrchestrationLoopFinding,
  RuntimeMode,
  ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";

export const FINDINGS = {
  asks: "The executor is set to ask before it acts, so it will wait for you at each step. Choose full access to run it unattended.",
  sandbox:
    "Antigravity's terminal sandbox is on, so the executor's commands may be refused. Turn it off in Antigravity's permission settings.",
  outside:
    "Antigravity denies file access outside the project, so the executor cannot read or write there. Allow it in Antigravity's permission settings.",
} as const;

/** The mode the executor will run at: the one chosen (full access when none), as far as its agent offers. */
export function effectiveRuntimeMode(
  chosen: RuntimeMode | undefined,
  supported: ReadonlyArray<RuntimeMode> | undefined,
): RuntimeMode {
  const wanted = chosen ?? "full-access";
  if (supported === undefined || supported.length === 0 || supported.includes(wanted)) {
    return wanted;
  }
  return (
    supported
      .filter((mode) => runtimeModeRank(mode) <= runtimeModeRank(wanted))
      .toSorted((left, right) => runtimeModeRank(right) - runtimeModeRank(left))[0] ??
    "approval-required"
  );
}

/** Antigravity is a bridge-backed agent instance, so it is recognised by what the user named it. */
export function isAntigravity(
  provider: Pick<ServerProvider, "driver" | "instanceId" | "displayName">,
): boolean {
  return `${provider.driver} ${provider.instanceId} ${provider.displayName ?? ""}`
    .toLowerCase()
    .includes("antigravity");
}

/**
 * Antigravity's own permission settings that stop an unattended executor. A policy that only asks
 * is not one: the question reaches Tianshu, which answers it for a full-access executor.
 */
export function antigravityFindings(configText: string): ReadonlyArray<OrchestrationLoopFinding> {
  let settings: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = JSON.parse(configText);
    const user = (parsed as { userSettings?: unknown } | null)?.userSettings;
    settings =
      typeof user === "object" && user !== null ? (user as Record<string, unknown>) : undefined;
  } catch {
    return [];
  }
  if (settings === undefined) return [];
  const findings: OrchestrationLoopFinding[] = [];
  if (settings["enableTerminalSandbox"] === true) {
    findings.push({ level: "warning", message: FINDINGS.sandbox });
  }
  const outside = settings["nonWorkspaceFileAccessPolicy"];
  if (typeof outside === "string" && !/ALLOW|ASK|PROMPT/i.test(outside)) {
    findings.push({ level: "warning", message: FINDINGS.outside });
  }
  return findings;
}

/** The text of Antigravity's settings file, or nothing when it cannot be read. */
export const readAntigravityConfig = (
  fileSystem: FileSystem.FileSystem,
  configPath: string,
): Effect.Effect<string | undefined> =>
  fileSystem.readFileString(configPath).pipe(Effect.orElseSucceed(() => undefined));

export const executorPreflight = Effect.fn("executorPreflight")(function* (input: {
  readonly loop: Pick<OrchestrationLoop, "executor">;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly readAntigravityConfig: Effect.Effect<string | undefined>;
}) {
  const provider = input.providers.find(
    (candidate) => candidate.instanceId === input.loop.executor.providerInstanceId,
  );
  const findings: OrchestrationLoopFinding[] = [];
  const mode = effectiveRuntimeMode(
    input.loop.executor.runtimeMode,
    provider?.supportedRuntimeModes,
  );
  if (mode !== "full-access") findings.push({ level: "info", message: FINDINGS.asks });
  if (provider !== undefined && isAntigravity(provider)) {
    const text = yield* input.readAntigravityConfig;
    if (text !== undefined) findings.push(...antigravityFindings(text));
  }
  return findings;
});
