/**
 * Tianshu's plan mode. Claude and Codex have a plan mode of their own, which the thread's
 * interaction mode already drives. Every other agent has none, so a plan-mode turn tells it, in
 * the prompt, to plan without acting; the thread's model and agent are whatever the user picked.
 */
const NATIVE_PLAN_MODE_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

const NOTE = [
  "<plan_mode>",
  "This turn is plan mode: the user wants a plan, not the work.",
  "- Do not edit, create, move or delete project files, and do not run commands that change anything (installs, git writes, migrations, deploys). Reading, searching and read-only commands are fine; the thread plan (plan_write) is yours to keep.",
  "- Clarify before guessing: if the request has material ambiguities or design trade-offs that would lead to meaningfully different implementations, ask 2–3 brief, concrete clarifying questions (each with a recommended default) and wait for answers before writing the full plan. If the goal is clear or the user asks to plan directly, skip straight to the plan.",
  "- Reply with a concrete plan: the goal, decisions/assumptions, ordered steps, exact files each step touches, risks, and how each step is verified. Say plainly what you could not check.",
  "- Another agent, an orchestration loop, or a collaboration room may carry out or review the plan, so write it to stand on its own.",
  "- Stop after the plan and wait for the user's go-ahead.",
  "</plan_mode>",
].join("\n");

/** What goes with a turn's prompt: the plan-mode note for an agent without a plan mode, else nothing. */
export function planModeNote(input: {
  readonly interactionMode: string;
  readonly driver: string;
}): string {
  if (input.interactionMode !== "plan") return "";
  return NATIVE_PLAN_MODE_DRIVERS.has(input.driver) ? "" : NOTE;
}
