/**
 * A thread's composer says how it starts an implementation (leave plan mode, return to the
 * execution model, put the plan in the prompt, launch an orchestration loop, or send to a
 * collaboration room); a plan card, which does not hold any of that, asks for it by thread key.
 */
export type PlanLaunchAction = "implement" | "orchestrate" | "collab_room";

type Implementer = (planMarkdown: string, action: PlanLaunchAction) => void;

const implementers = new Map<string, Implementer>();

export function registerPlanImplementer(threadKey: string, implementer: Implementer): () => void {
  implementers.set(threadKey, implementer);
  return () => {
    if (implementers.get(threadKey) === implementer) implementers.delete(threadKey);
  };
}

/** True when the thread's composer took the request. */
export function requestLaunchPlan(
  threadKey: string,
  planMarkdown: string,
  action: PlanLaunchAction = "implement",
): boolean {
  const implementer = implementers.get(threadKey);
  if (implementer === undefined) return false;
  implementer(planMarkdown, action);
  return true;
}
