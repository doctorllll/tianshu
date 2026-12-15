/**
 * Dynamic workflows: agent-proposed Python control-flow scripts with editable role slots
 * (Agent / Model / Thinking level / Concurrency / Worktree), live step progress, and reusable
 * templates with optional auto-approve.
 */
import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderOptionSelection } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const WorkflowRoleWorkspace = Schema.Literals(["inherit", "worktree"]);
export type WorkflowRoleWorkspace = typeof WorkflowRoleWorkspace.Type;

export const WorkflowRoleSlot = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  purpose: Schema.String,
  providerInstanceId: ProviderInstanceId,
  model: Schema.NullOr(TrimmedNonEmptyString),
  options: Schema.Array(ProviderOptionSelection),
  maxConcurrency: Schema.Int,
  workspace: WorkflowRoleWorkspace,
});
export type WorkflowRoleSlot = typeof WorkflowRoleSlot.Type;

export const WorkflowProposal = Schema.Struct({
  id: TrimmedNonEmptyString,
  parentThreadId: ThreadId,
  projectId: ProjectId,
  proposedBy: ProviderInstanceId,
  createdAt: Schema.String,
  title: TrimmedNonEmptyString,
  description: Schema.String,
  script: TrimmedNonEmptyString,
  roles: Schema.Array(WorkflowRoleSlot),
  args: Schema.Record(Schema.String, Schema.Json),
  savedWorkflowId: Schema.NullOr(TrimmedNonEmptyString),
});
export type WorkflowProposal = typeof WorkflowProposal.Type;

export const DynamicWorkflowStepStatus = Schema.Literals([
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export type DynamicWorkflowStepStatus = typeof DynamicWorkflowStepStatus.Type;

export const DynamicWorkflowStep = Schema.Struct({
  id: TrimmedNonEmptyString,
  phase: Schema.String,
  slotId: TrimmedNonEmptyString,
  roleLabel: Schema.String,
  label: Schema.String,
  providerInstanceId: ProviderInstanceId,
  model: Schema.NullOr(TrimmedNonEmptyString),
  threadId: Schema.NullOr(ThreadId),
  status: DynamicWorkflowStepStatus,
  startedAt: Schema.NullOr(Schema.String),
  completedAt: Schema.NullOr(Schema.String),
  outputPreview: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type DynamicWorkflowStep = typeof DynamicWorkflowStep.Type;

export const DynamicWorkflowLogEntry = Schema.Struct({
  at: Schema.String,
  phase: Schema.String,
  message: Schema.String,
});
export type DynamicWorkflowLogEntry = typeof DynamicWorkflowLogEntry.Type;

export const DynamicWorkflowRunStatus = Schema.Literals([
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export type DynamicWorkflowRunStatus = typeof DynamicWorkflowRunStatus.Type;

export const DynamicWorkflowRun = Schema.Struct({
  id: TrimmedNonEmptyString,
  parentThreadId: ThreadId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  description: Schema.String,
  script: TrimmedNonEmptyString,
  roles: Schema.Array(WorkflowRoleSlot),
  args: Schema.Record(Schema.String, Schema.Json),
  status: DynamicWorkflowRunStatus,
  currentPhase: Schema.String,
  steps: Schema.Array(DynamicWorkflowStep),
  logs: Schema.Array(DynamicWorkflowLogEntry),
  output: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  completedAt: Schema.NullOr(Schema.String),
  savedWorkflowId: Schema.NullOr(TrimmedNonEmptyString),
});
export type DynamicWorkflowRun = typeof DynamicWorkflowRun.Type;

export const SavedDynamicWorkflow = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  description: Schema.String,
  script: TrimmedNonEmptyString,
  roles: Schema.Array(WorkflowRoleSlot),
  defaultArgs: Schema.Record(Schema.String, Schema.Json),
  autoApprove: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type SavedDynamicWorkflow = typeof SavedDynamicWorkflow.Type;

export const DynamicWorkflowSnapshot = Schema.Struct({
  proposals: Schema.Array(WorkflowProposal),
  runs: Schema.Array(DynamicWorkflowRun),
  saved: Schema.Array(SavedDynamicWorkflow),
});
export type DynamicWorkflowSnapshot = typeof DynamicWorkflowSnapshot.Type;

export const RespondWorkflowProposalInput = Schema.Struct({
  proposalId: TrimmedNonEmptyString,
  decision: Schema.Literals(["run", "decline"]),
  title: Schema.optional(TrimmedNonEmptyString),
  description: Schema.optional(Schema.String),
  script: Schema.optional(TrimmedNonEmptyString),
  roles: Schema.optional(Schema.Array(WorkflowRoleSlot)),
  args: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  saveAsTemplate: Schema.optional(Schema.Boolean),
  autoApprove: Schema.optional(Schema.Boolean),
});
export type RespondWorkflowProposalInput = typeof RespondWorkflowProposalInput.Type;

export const RespondWorkflowProposalResult = Schema.Struct({
  runId: Schema.NullOr(TrimmedNonEmptyString),
  savedWorkflowId: Schema.NullOr(TrimmedNonEmptyString),
});
export type RespondWorkflowProposalResult = typeof RespondWorkflowProposalResult.Type;

export const StartDynamicWorkflowInput = Schema.Struct({
  parentThreadId: ThreadId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  description: Schema.String,
  script: TrimmedNonEmptyString,
  roles: Schema.Array(WorkflowRoleSlot),
  args: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  savedWorkflowId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  saveAsTemplate: Schema.optional(Schema.Boolean),
  autoApprove: Schema.optional(Schema.Boolean),
});
export type StartDynamicWorkflowInput = typeof StartDynamicWorkflowInput.Type;

export const StartDynamicWorkflowResult = Schema.Struct({
  runId: TrimmedNonEmptyString,
  savedWorkflowId: Schema.NullOr(TrimmedNonEmptyString),
});
export type StartDynamicWorkflowResult = typeof StartDynamicWorkflowResult.Type;

export const StopDynamicWorkflowInput = Schema.Struct({
  runId: TrimmedNonEmptyString,
});
export type StopDynamicWorkflowInput = typeof StopDynamicWorkflowInput.Type;

export const SaveDynamicWorkflowInput = Schema.Struct({
  id: Schema.optional(TrimmedNonEmptyString),
  title: TrimmedNonEmptyString,
  description: Schema.String,
  script: TrimmedNonEmptyString,
  roles: Schema.Array(WorkflowRoleSlot),
  defaultArgs: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  autoApprove: Schema.optional(Schema.Boolean),
});
export type SaveDynamicWorkflowInput = typeof SaveDynamicWorkflowInput.Type;

export const DeleteDynamicWorkflowInput = Schema.Struct({
  id: TrimmedNonEmptyString,
});
export type DeleteDynamicWorkflowInput = typeof DeleteDynamicWorkflowInput.Type;

export const DynamicWorkflowAckResult = Schema.Struct({
  ok: Schema.Boolean,
});
export type DynamicWorkflowAckResult = typeof DynamicWorkflowAckResult.Type;

export class DynamicWorkflowError extends Schema.TaggedError<DynamicWorkflowError>()(
  "DynamicWorkflowError",
  { message: Schema.String },
) {}

export const OrchestratorMcpWorkflowRoleInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  purpose: Schema.optional(Schema.String),
  providerInstanceId: Schema.optional(ProviderInstanceId),
  model: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  maxConcurrency: Schema.optional(Schema.Int),
  workspace: Schema.optional(WorkflowRoleWorkspace),
});
export type OrchestratorMcpWorkflowRoleInput = typeof OrchestratorMcpWorkflowRoleInput.Type;

export const OrchestratorMcpProposeWorkflowInput = Schema.Struct({
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  script: Schema.optional(Schema.String),
  roles: Schema.optional(Schema.Array(OrchestratorMcpWorkflowRoleInput)),
  args: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  savedWorkflowId: Schema.optional(TrimmedNonEmptyString),
});
export type OrchestratorMcpProposeWorkflowInput = typeof OrchestratorMcpProposeWorkflowInput.Type;

export const OrchestratorMcpProposeWorkflowResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("awaiting_user_confirmation"),
    proposalId: TrimmedNonEmptyString,
    message: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("started"),
    runId: TrimmedNonEmptyString,
    message: Schema.String,
  }),
]);
export type OrchestratorMcpProposeWorkflowResult = typeof OrchestratorMcpProposeWorkflowResult.Type;

export const OrchestratorMcpListWorkflowsResult = Schema.Struct({
  workflows: Schema.Array(
    Schema.Struct({
      id: TrimmedNonEmptyString,
      title: TrimmedNonEmptyString,
      description: Schema.String,
      roles: Schema.Array(
        Schema.Struct({
          id: TrimmedNonEmptyString,
          label: TrimmedNonEmptyString,
          providerInstanceId: ProviderInstanceId,
          model: Schema.NullOr(TrimmedNonEmptyString),
          maxConcurrency: Schema.Int,
        }),
      ),
      autoApprove: Schema.Boolean,
    }),
  ),
});
export type OrchestratorMcpListWorkflowsResult = typeof OrchestratorMcpListWorkflowsResult.Type;

export const OrchestratorMcpWorkflowStatusInput = Schema.Struct({
  runId: TrimmedNonEmptyString,
});
export type OrchestratorMcpWorkflowStatusInput = typeof OrchestratorMcpWorkflowStatusInput.Type;

export const OrchestratorMcpWorkflowStatusResult = Schema.Struct({
  run: DynamicWorkflowRun,
});
export type OrchestratorMcpWorkflowStatusResult = typeof OrchestratorMcpWorkflowStatusResult.Type;
