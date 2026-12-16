import type {
  EnvironmentId,
  ServerProvider,
  SwarmProposal,
  ThreadId,
  WorkflowRoleSlot,
} from "@t3tools/contracts";
import { ChevronDownIcon, ChevronRightIcon, NetworkIcon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { swarms, useSwarmSnapshot } from "~/state/swarms";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { RoleSlotEditor } from "../workflows/RoleSlotEditor";

function ProposalCard({
  environmentId,
  proposal,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly proposal: SwarmProposal;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const uiText = useUiText();
  const respond = useAtomCommand(swarms.respondProposal);
  const [title, setTitle] = useState(proposal.title);
  const [goal, setGoal] = useState(proposal.goal);
  const [members, setMembers] = useState<ReadonlyArray<WorkflowRoleSlot>>(proposal.members);
  const [expanded, setExpanded] = useState(true);
  const [busy, setBusy] = useState(false);

  const proposerName =
    providers.find((candidate) => candidate.instanceId === proposal.proposedBy)?.displayName ??
    proposal.proposedBy;

  const submit = async (decision: "launch" | "decline") => {
    setBusy(true);
    await respond({
      environmentId,
      input:
        decision === "decline"
          ? { proposalId: proposal.id, decision }
          : {
              proposalId: proposal.id,
              decision,
              title: title.trim() || proposal.title,
              goal: goal.trim(),
              members: [...members],
            },
    });
    setBusy(false);
  };

  return (
    <div
      data-swarm-proposal={proposal.id}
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
          <NetworkIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-medium">
            {uiText("{agent} proposed a swarm team", { agent: proposerName })}
          </span>
        </button>
        <span className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
          {uiText("{count} members", { count: members.length })}
        </span>
      </div>

      {expanded ? (
        <div
          data-swarm-proposal-body
          className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto overscroll-contain pr-1"
        >
          <Input
            size="compact"
            aria-label={uiText("Swarm name")}
            value={title}
            disabled={busy}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />

          <Textarea
            rows={2}
            aria-label={uiText("Swarm goal")}
            placeholder={uiText("Shared goal for the swarm team")}
            value={goal}
            disabled={busy}
            onChange={(event) => setGoal(event.currentTarget.value)}
          />

          <RoleSlotEditor
            providers={providers}
            roles={members}
            disabled={busy}
            hideConcurrency
            purposePlaceholder={uiText("Member brief / responsibility")}
            addLabel={uiText("Add member")}
            itemLabelPrefix={uiText("Member")}
            onChange={setMembers}
          />
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void submit("decline")}
        >
          {uiText("Cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || members.length === 0 || title.trim() === ""}
          onClick={() => void submit("launch")}
        >
          {uiText("Launch swarm")}
        </Button>
      </div>
    </div>
  );
}

/** Editable agent-proposed swarm team cards shown above the active parent thread's composer. */
export function SwarmProposalCards({
  environmentId,
  threadId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const snapshot = useSwarmSnapshot(environmentId);
  const proposals = snapshot.proposals.filter((proposal) => proposal.parentThreadId === threadId);
  if (proposals.length === 0) return null;

  return (
    <div className="flex flex-col">
      {proposals.map((proposal) => (
        <ProposalCard
          key={proposal.id}
          environmentId={environmentId}
          proposal={proposal}
          providers={providers}
        />
      ))}
    </div>
  );
}
