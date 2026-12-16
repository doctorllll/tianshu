import type {
  EnvironmentId,
  ServerProvider,
  ThreadId,
  WorkflowProposal,
  WorkflowRoleSlot,
} from "@t3tools/contracts";
import { ChevronDownIcon, ChevronRightIcon, Code2Icon, LayersIcon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { dynamicWorkflows, useDynamicWorkflowSnapshot } from "~/state/dynamicWorkflows";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { RoleSlotEditor } from "./RoleSlotEditor";

function ProposalCard({
  environmentId,
  proposal,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly proposal: WorkflowProposal;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const uiText = useUiText();
  const respond = useAtomCommand(dynamicWorkflows.respondProposal);
  const [roles, setRoles] = useState<ReadonlyArray<WorkflowRoleSlot>>(proposal.roles);
  const [script, setScript] = useState(proposal.script);
  const [expanded, setExpanded] = useState(true);
  const [showScript, setShowScript] = useState(false);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [busy, setBusy] = useState(false);

  const proposerName =
    providers.find((candidate) => candidate.instanceId === proposal.proposedBy)?.displayName ??
    proposal.proposedBy;

  const submit = async (decision: "run" | "decline") => {
    setBusy(true);
    await respond({
      environmentId,
      input:
        decision === "decline"
          ? { proposalId: proposal.id, decision }
          : {
              proposalId: proposal.id,
              decision,
              roles: [...roles],
              script,
              saveAsTemplate,
            },
    });
    setBusy(false);
  };

  return (
    <div
      data-workflow-proposal={proposal.id}
      className="mb-2 flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm shadow-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-left"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <LayersIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-medium">
            {uiText("{agent} proposed a dynamic workflow", { agent: proposerName })}
          </span>
        </button>
        <span className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
          {uiText("{count} roles", { count: roles.length })}
        </span>
      </div>

      {expanded ? (
        <div
          data-workflow-proposal-body
          className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto overscroll-contain pr-1"
        >
          <div className="font-medium text-foreground">{proposal.title}</div>
          {proposal.description ? (
            <div className="whitespace-pre-wrap text-muted-foreground text-xs">
              {proposal.description}
            </div>
          ) : null}

          <RoleSlotEditor
            providers={providers}
            roles={roles}
            script={script}
            disabled={busy}
            onChange={setRoles}
          />

          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              className="inline-flex w-fit items-center gap-1 text-muted-foreground text-xs hover:text-foreground"
              onClick={() => setShowScript((prev) => !prev)}
            >
              {showScript ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              <Code2Icon className="size-3.5" />
              <span>
                {showScript ? uiText("Hide workflow script") : uiText("View / edit script")}
              </span>
            </button>
            {showScript ? (
              <Textarea
                rows={8}
                disabled={busy}
                value={script}
                onChange={(event) => setScript(event.currentTarget.value)}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={saveAsTemplate}
            disabled={busy}
            onCheckedChange={(checked) => setSaveAsTemplate(Boolean(checked))}
          />
          <span>{uiText("Save as reusable workflow")}</span>
        </label>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void submit("decline")}>
            {uiText("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={busy || roles.length === 0}
            onClick={() => void submit("run")}
          >
            {uiText("Confirm & run")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Editable workflow proposal cards waiting above the composer for user approval. */
export function WorkflowProposalCards({
  environmentId,
  threadId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const snapshot = useDynamicWorkflowSnapshot(environmentId);
  const waiting = snapshot.proposals.filter((proposal) => proposal.parentThreadId === threadId);
  if (waiting.length === 0) return null;

  return (
    <>
      {waiting.map((proposal) => (
        <ProposalCard
          key={proposal.id}
          environmentId={environmentId}
          proposal={proposal}
          providers={providers}
        />
      ))}
    </>
  );
}
