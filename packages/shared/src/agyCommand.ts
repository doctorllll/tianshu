const baseName = (part: string) => part.split(/[\\/]/u).at(-1) ?? "";

/** `bridges/agy-acp-skills` starts `agy acp` itself and hands `agy` every argument that follows it. */
const SKILLS_WRAPPER = /^agy-acp-skills(?:\.py)?$/iu;

/**
 * What `agy` is started with when this command runs its ACP server, as `agy acp …` or through the
 * skills wrapper, and nothing for any other command. Everything Antigravity-specific asks here.
 * The wrapper's `AGY_ACP_ARGS` is invisible here, so flags that move agy's data go in the arguments.
 */
export function agyAcpArguments(
  commandPath: string,
  commandArgs: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  if (/^agy(?:\.exe|\.cmd)?$/iu.test(baseName(commandPath))) {
    return commandArgs[0] === "acp" ? commandArgs : undefined;
  }
  const parts = [commandPath, ...commandArgs];
  const wrapper = parts.findIndex((part) => SKILLS_WRAPPER.test(baseName(part)));
  return wrapper >= 0 ? ["acp", ...parts.slice(wrapper + 1)] : undefined;
}

/** Antigravity's official CLI run as an ACP server, directly or through the skills wrapper. */
export function isAgyAcpCommand(commandPath: string, commandArgs: ReadonlyArray<string>): boolean {
  return agyAcpArguments(commandPath, commandArgs) !== undefined;
}
