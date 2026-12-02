import { isRuntimeModeAbove } from "@t3tools/contracts";
import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";

/** Antigravity's official CLI run as an ACP server (`agy acp …`). */
export function isAgyAcpCommand(commandPath: string, commandArgs: ReadonlyArray<string>): boolean {
  const executable = commandPath.split(/[\\/]/u).at(-1) ?? "";
  return /^agy(?:\.exe)?$/iu.test(executable) && commandArgs[0] === "acp";
}

/**
 * Full access is the CLI's `always-proceed` (the App's Turbo preset). ACP offers no option for it,
 * only the launch flag, so the agent is started with it.
 */
export function agyRunsTurbo(policy: ProviderAdapterV2RuntimePolicy): boolean {
  const mode =
    policy.maxRuntimeMode !== undefined &&
    isRuntimeModeAbove(policy.runtimeMode, policy.maxRuntimeMode)
      ? policy.maxRuntimeMode
      : policy.runtimeMode;
  return (
    mode === "full-access" &&
    (policy.approvalPolicy === undefined || policy.approvalPolicy === "never")
  );
}

export const AGY_TURBO_FLAG = "--dangerously-skip-permissions";

/** The launch arguments for the policy: the Turbo flag in full access, never otherwise. */
export function agyLaunchArgs(args: ReadonlyArray<string>, turbo: boolean): ReadonlyArray<string> {
  const rest = args.filter((arg) => arg !== AGY_TURBO_FLAG);
  return turbo ? [...rest, AGY_TURBO_FLAG] : rest;
}
