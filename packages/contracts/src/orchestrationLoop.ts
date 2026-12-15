/**
 * A plan → execute → review loop on one thread: the thread's agent (the planner) plans, the
 * server hands the plan to a delegated sub-session (the executor), the planner reviews what the
 * executor did, and a failed review goes back to the same sub-session until it passes or the
 * rounds run out. The user confirms the plan before anything runs, and may revise it first.
 */
import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderOptionSelection } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const OrchestrationLoopMode = Schema.Literals(["classic", "advisor"]);
export type OrchestrationLoopMode = typeof OrchestrationLoopMode.Type;

export const OrchestrationLoopTarget = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.Array(ProviderOptionSelection),
  /**
   * What the agent may do without asking, chosen by the user for this role. Absent: follow the
   * thread (the planner) or full access (the executor, which works unattended). An executor's
   * mode is not held to its parent's, because the user set it here.
   */
  runtimeMode: Schema.optional(RuntimeMode),
});
export type OrchestrationLoopTarget = typeof OrchestrationLoopTarget.Type;

/**
 * planning: the planner is working on, or waiting for, the user's next message.
 * plan_ready: a plan is waiting for the user to start it or to ask for changes.
 * executing / reviewing: the executor is working / the planner is checking its work.
 * blocked: the executor could not do the work; the user fixes what blocks it and goes again.
 */
export const OrchestrationLoopStatus = Schema.Literals([
  "planning",
  "plan_ready",
  "executing",
  "reviewing",
  "passed",
  "exhausted",
  "blocked",
  "stopped",
  "failed",
]);
export type OrchestrationLoopStatus = typeof OrchestrationLoopStatus.Type;

export const OrchestrationLoopVerdict = Schema.Struct({
  round: PositiveInt,
  verdict: Schema.Literals(["pass", "fail", "blocked", "missing"]),
  at: Schema.String,
});
export type OrchestrationLoopVerdict = typeof OrchestrationLoopVerdict.Type;

export const OrchestrationLoop = Schema.Struct({
  id: TrimmedNonEmptyString,
  threadId: ThreadId,
  mode: Schema.optional(OrchestrationLoopMode),
  planner: OrchestrationLoopTarget,
  executor: OrchestrationLoopTarget,
  explorer: Schema.optional(OrchestrationLoopTarget),
  maxRounds: PositiveInt,
  /** When false the loop starts the executor as soon as the first plan is written. */
  confirmPlan: Schema.Boolean,
  status: OrchestrationLoopStatus,
  /** The executor round in progress or last finished; 0 before the executor first starts. */
  round: NonNegativeInt,
  /** The latest plan the planner wrote. */
  plan: Schema.NullOr(Schema.String),
  /** The executor's sub-session once it exists. */
  childThreadId: Schema.NullOr(ThreadId),
  /** The executor's task in progress; each round after a failed review is a new task. */
  taskId: Schema.NullOr(TrimmedNonEmptyString),
  verdicts: Schema.Array(OrchestrationLoopVerdict),
  /** Why the loop ended badly, or what the user may need to retry. */
  note: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type OrchestrationLoop = typeof OrchestrationLoop.Type;

export const OrchestrationLoopList = Schema.Array(OrchestrationLoop);
export type OrchestrationLoopList = typeof OrchestrationLoopList.Type;

export const StartOrchestrationLoopInput = Schema.Struct({
  threadId: ThreadId,
  mode: Schema.optional(OrchestrationLoopMode),
  planner: OrchestrationLoopTarget,
  executor: OrchestrationLoopTarget,
  explorer: Schema.optional(OrchestrationLoopTarget),
  maxRounds: PositiveInt,
  confirmPlan: Schema.Boolean,
  /** When provided, skips the planning stage and starts executing this finalized plan directly. */
  initialPlan: Schema.optional(Schema.String),
});
export type StartOrchestrationLoopInput = typeof StartOrchestrationLoopInput.Type;

export const SteerOrchestrationLoopInput = Schema.Struct({
  threadId: ThreadId,
  text: TrimmedNonEmptyString,
});
export type SteerOrchestrationLoopInput = typeof SteerOrchestrationLoopInput.Type;

export const StartOrchestrationLoopResult = Schema.Struct({ loopId: TrimmedNonEmptyString });
export type StartOrchestrationLoopResult = typeof StartOrchestrationLoopResult.Type;

export const OrchestrationLoopThreadInput = Schema.Struct({ threadId: ThreadId });
export type OrchestrationLoopThreadInput = typeof OrchestrationLoopThreadInput.Type;

export const OrchestrationLoopAckResult = Schema.Struct({});
export type OrchestrationLoopAckResult = typeof OrchestrationLoopAckResult.Type;

/** Something to know before the executor starts: what would stop it, or make it wait. */
export const OrchestrationLoopFinding = Schema.Struct({
  level: Schema.Literals(["warning", "info"]),
  message: Schema.String,
});
export type OrchestrationLoopFinding = typeof OrchestrationLoopFinding.Type;

export const OrchestrationLoopPreflight = Schema.Struct({
  findings: Schema.Array(OrchestrationLoopFinding),
});
export type OrchestrationLoopPreflight = typeof OrchestrationLoopPreflight.Type;

export class OrchestrationLoopError extends Schema.TaggedError<OrchestrationLoopError>()(
  "OrchestrationLoopError",
  { message: Schema.String },
) {}
