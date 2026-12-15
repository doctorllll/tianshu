/**
 * Swarms: coordinator-proposed (or user-launched) agent teams with editable role slots
 * (Agent / Model / Thinking / Worktree), independent worker sessions, and a shared message
 * board supporting @member, @all, and @coordinator wakeups.
 */
import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { WorkflowRoleSlot, WorkflowRoleWorkspace } from "./dynamicWorkflow.ts";
import { ProviderOptionSelection } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const SWARM_MAX_MEMBERS = 12;

export const SwarmMemberStatus = Schema.Literals(["working", "waiting", "stopped", "failed"]);
export type SwarmMemberStatus = typeof SwarmMemberStatus.Type;

export const SwarmStatus = Schema.Literals(["active", "completed", "stopped"]);
export type SwarmStatus = typeof SwarmStatus.Type;

export const SwarmMember = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  brief: Schema.String,
  providerInstanceId: ProviderInstanceId,
  model: Schema.NullOr(TrimmedNonEmptyString),
  options: Schema.Array(ProviderOptionSelection),
  workspace: WorkflowRoleWorkspace,
  worktreePath: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  threadId: ThreadId,
  status: SwarmMemberStatus,
  seenSeq: NonNegativeInt,
  lastError: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type SwarmMember = typeof SwarmMember.Type;

export const SwarmBoardMessageAuthorType = Schema.Literals([
  "user",
  "coordinator",
  "member",
  "system",
]);
export type SwarmBoardMessageAuthorType = typeof SwarmBoardMessageAuthorType.Type;

export const SwarmBoardMessage = Schema.Struct({
  seq: PositiveInt,
  at: Schema.String,
  authorType: SwarmBoardMessageAuthorType,
  authorId: TrimmedNonEmptyString,
  authorLabel: Schema.String,
  text: Schema.String,
  mentions: Schema.Array(TrimmedNonEmptyString),
});
export type SwarmBoardMessage = typeof SwarmBoardMessage.Type;

export const SwarmProposal = Schema.Struct({
  id: TrimmedNonEmptyString,
  parentThreadId: ThreadId,
  projectId: ProjectId,
  proposedBy: ProviderInstanceId,
  createdAt: Schema.String,
  title: TrimmedNonEmptyString,
  goal: Schema.String,
  members: Schema.Array(WorkflowRoleSlot),
});
export type SwarmProposal = typeof SwarmProposal.Type;

export const SwarmSession = Schema.Struct({
  id: TrimmedNonEmptyString,
  parentThreadId: ThreadId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  goal: Schema.String,
  status: SwarmStatus,
  members: Schema.Array(SwarmMember),
  board: Schema.Array(SwarmBoardMessage),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  completedAt: Schema.NullOr(Schema.String),
});
export type SwarmSession = typeof SwarmSession.Type;

export const SwarmSnapshot = Schema.Struct({
  proposals: Schema.Array(SwarmProposal),
  swarms: Schema.Array(SwarmSession),
});
export type SwarmSnapshot = typeof SwarmSnapshot.Type;

export const RespondSwarmProposalInput = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
  decision: Schema.Literals(["launch", "decline"]),
  title: Schema.optional(TrimmedNonEmptyString),
  goal: Schema.optional(Schema.String),
  members: Schema.optional(Schema.Array(WorkflowRoleSlot)),
});
export type RespondSwarmProposalInput = typeof RespondSwarmProposalInput.Type;

export const RespondSwarmProposalResult = Schema.Struct({
  swarmId: Schema.NullOr(TrimmedNonEmptyString),
});
export type RespondSwarmProposalResult = typeof RespondSwarmProposalResult.Type;

export const StartSwarmInput = Schema.Struct({
  parentThreadId: ThreadId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  goal: Schema.String,
  members: Schema.Array(WorkflowRoleSlot),
});
export type StartSwarmInput = typeof StartSwarmInput.Type;

export const StartSwarmResult = Schema.Struct({
  swarmId: TrimmedNonEmptyString,
});
export type StartSwarmResult = typeof StartSwarmResult.Type;

export const PostSwarmMessageInput = Schema.Struct({
  swarmId: TrimmedNonEmptyString,
  text: TrimmedNonEmptyString,
});
export type PostSwarmMessageInput = typeof PostSwarmMessageInput.Type;

export const PostSwarmMessageResult = Schema.Struct({
  seq: PositiveInt,
});
export type PostSwarmMessageResult = typeof PostSwarmMessageResult.Type;

export const StopSwarmMemberInput = Schema.Struct({
  swarmId: TrimmedNonEmptyString,
  memberId: TrimmedNonEmptyString,
});
export type StopSwarmMemberInput = typeof StopSwarmMemberInput.Type;

export const StopSwarmInput = Schema.Struct({
  swarmId: TrimmedNonEmptyString,
  summary: Schema.optional(Schema.String),
});
export type StopSwarmInput = typeof StopSwarmInput.Type;

export const SwarmAckResult = Schema.Struct({
  ok: Schema.Boolean,
});
export type SwarmAckResult = typeof SwarmAckResult.Type;

export class SwarmError extends Schema.TaggedError<SwarmError>()("SwarmError", {
  message: Schema.String,
}) {}

export const OrchestratorMcpSwarmMemberInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  brief: Schema.String,
  providerInstanceId: Schema.optional(ProviderInstanceId),
  model: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  workspace: Schema.optional(WorkflowRoleWorkspace),
});
export type OrchestratorMcpSwarmMemberInput = typeof OrchestratorMcpSwarmMemberInput.Type;

export const OrchestratorMcpProposeSwarmInput = Schema.Struct({
  title: TrimmedNonEmptyString,
  goal: Schema.String,
  members: Schema.Array(OrchestratorMcpSwarmMemberInput),
});
export type OrchestratorMcpProposeSwarmInput = typeof OrchestratorMcpProposeSwarmInput.Type;

export const OrchestratorMcpProposeSwarmResult = Schema.Struct({
  status: Schema.Literal("awaiting_user_confirmation"),
  proposalId: TrimmedNonEmptyString,
  message: Schema.String,
});
export type OrchestratorMcpProposeSwarmResult = typeof OrchestratorMcpProposeSwarmResult.Type;

export const OrchestratorMcpSwarmBoardAction = Schema.Literals(["status", "post", "stop"]);
export type OrchestratorMcpSwarmBoardAction = typeof OrchestratorMcpSwarmBoardAction.Type;

export const OrchestratorMcpSwarmBoardInput = Schema.Struct({
  action: OrchestratorMcpSwarmBoardAction,
  swarmId: Schema.optional(TrimmedNonEmptyString),
  text: Schema.optional(Schema.String),
  memberId: Schema.optional(TrimmedNonEmptyString),
  summary: Schema.optional(Schema.String),
});
export type OrchestratorMcpSwarmBoardInput = typeof OrchestratorMcpSwarmBoardInput.Type;

export const OrchestratorMcpSwarmBoardResult = Schema.Struct({
  swarm: SwarmSession,
  seq: Schema.optional(PositiveInt),
});
export type OrchestratorMcpSwarmBoardResult = typeof OrchestratorMcpSwarmBoardResult.Type;
