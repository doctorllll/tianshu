/**
 * A thread's composer says how it starts an implementation (leave plan mode, return to the
 * execution model, put the plan in the prompt); a plan card, which does not hold any of that,
 * asks for it by thread key.
 */
type Implementer = (planMarkdown: string) => void;

const implementers = new Map<string, Implementer>();

export function registerPlanImplementer(threadKey: string, implementer: Implementer): () => void {
  implementers.set(threadKey, implementer);
  return () => {
    if (implementers.get(threadKey) === implementer) implementers.delete(threadKey);
  };
}

/** True when the thread's composer took the request. */
export function requestImplementPlan(threadKey: string, planMarkdown: string): boolean {
  const implementer = implementers.get(threadKey);
  if (implementer === undefined) return false;
  implementer(planMarkdown);
  return true;
}
