import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ServerProvider,
  SwarmMemberStatus,
  SwarmSession,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Loader2Icon,
  NetworkIcon,
  OctagonXIcon,
  SendIcon,
  SquareIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { swarms, useSwarmSnapshot } from "~/state/swarms";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

function MemberStatusIcon({ status }: { readonly status: SwarmMemberStatus }) {
  if (status === "working") {
    return <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />;
  }
  if (status === "waiting") {
    return <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />;
  }
  if (status === "failed") {
    return <XCircleIcon className="size-3.5 shrink-0 text-destructive" />;
  }
  return <OctagonXIcon className="size-3.5 shrink-0 text-muted-foreground" />;
}

function SwarmActiveCard({
  environmentId,
  swarm,
  providers,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly swarm: SwarmSession;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onDismiss: () => void;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const postMessage = useAtomCommand(swarms.postMessage);
  const stopMember = useAtomCommand(swarms.stopMember);
  const stopSwarm = useAtomCommand(swarms.stop);

  const [expanded, setExpanded] = useState(true);
  const [boardDraft, setBoardDraft] = useState("");
  const [sending, setSending] = useState(false);

  const active = swarm.status === "active";
  const workingCount = swarm.members.filter((m) => m.status === "working").length;

  const statusLabel =
    swarm.status === "active"
      ? workingCount > 0
        ? uiText("{working} working", { working: workingCount })
        : uiText("Waiting")
      : swarm.status === "completed"
        ? uiText("Completed")
        : uiText("Stopped");

  const sendBoardNote = async () => {
    const text = boardDraft.trim();
    if (text === "" || sending) return;
    setSending(true);
    const res = await postMessage({ environmentId, input: { swarmId: swarm.id, text } });
    if (res._tag === "Success") {
      setBoardDraft("");
    }
    setSending(false);
  };

  return (
    <div
      data-swarm-session={swarm.id}
      data-swarm-status={swarm.status}
      className="mb-2 flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-xs"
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
          <NetworkIcon className="size-3.5 shrink-0 text-primary" />
          <span className="truncate font-medium">{swarm.title}</span>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
            {statusLabel}
          </span>
        </button>

        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {uiText("{count} members", { count: swarm.members.length })}
        </span>

        {active ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void stopSwarm({ environmentId, input: { swarmId: swarm.id } })}
          >
            <SquareIcon className="size-3" />
            <span>{uiText("Stop swarm")}</span>
          </Button>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={uiText("Dismiss")}
            onClick={onDismiss}
          >
            <XIcon className="size-3.5" />
          </Button>
        )}
      </div>

      {expanded ? (
        <div className="flex flex-col gap-2 border-t border-border/60 pt-2">
          <div className="flex max-h-[44vh] flex-col gap-2 overflow-y-auto overscroll-contain pr-1">
            {swarm.goal ? <div className="text-muted-foreground text-xs">{swarm.goal}</div> : null}

            <div className="flex max-h-36 flex-col gap-1 overflow-y-auto overscroll-contain pr-0.5">
              {swarm.members.map((member) => {
                const providerName =
                  providers.find((p) => p.instanceId === member.providerInstanceId)?.displayName ??
                  member.providerInstanceId;
                const memberStateText =
                  member.status === "working"
                    ? uiText("Working")
                    : member.status === "waiting"
                      ? uiText("Waiting")
                      : member.status === "failed"
                        ? uiText("Failed")
                        : uiText("Stopped");
                return (
                  <div
                    key={member.id}
                    data-swarm-member={member.id}
                    className="flex min-w-0 items-center gap-2 rounded bg-muted/25 px-2 py-1 text-xs"
                  >
                    <MemberStatusIcon status={member.status} />
                    <span className="shrink-0 font-mono text-2xs text-primary">@{member.id}</span>
                    <span className="max-w-44 truncate font-medium">{member.label}</span>
                    <span className="max-w-44 truncate text-muted-foreground">
                      {member.model ? `${providerName} · ${member.model}` : providerName}
                    </span>
                    {member.workspace === "worktree" ? (
                      <span className="shrink-0 rounded bg-muted px-1 py-px text-2xs text-muted-foreground">
                        {uiText("Git worktree")}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {member.lastError ?? memberStateText}
                    </span>
                    {member.status === "working" && active ? (
                      <button
                        type="button"
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          void stopMember({
                            environmentId,
                            input: { swarmId: swarm.id, memberId: member.id },
                          })
                        }
                      >
                        {uiText("Stop")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
                      onClick={() =>
                        void navigate({
                          to: "/$environmentId/$threadId",
                          params: buildThreadRouteParams(
                            scopeThreadRef(environmentId, member.threadId),
                          ),
                        })
                      }
                    >
                      <span>{uiText("Open session")}</span>
                      <ExternalLinkIcon className="size-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-1">
              <div className="text-muted-foreground text-xs font-medium">
                {uiText("Shared board ({count})", { count: swarm.board.length })}
              </div>
              <div
                data-swarm-board={swarm.id}
                className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded bg-muted/40 px-2.5 py-2 text-xs"
              >
                {swarm.board.map((entry) => (
                  <div key={entry.seq} className="whitespace-pre-wrap break-words leading-relaxed">
                    <span className="font-mono text-2xs text-muted-foreground">#{entry.seq} </span>
                    <span className="font-medium text-foreground">
                      {entry.authorLabel} (@{entry.authorId}):{" "}
                    </span>
                    <span className="text-foreground/90">{entry.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {active ? (
            <div className="flex items-center gap-2">
              <Input
                size="compact"
                aria-label={uiText("Post to shared swarm board")}
                placeholder={uiText("Message the swarm (@member or @all)...")}
                value={boardDraft}
                disabled={sending}
                onChange={(event) => setBoardDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    void sendBoardNote();
                  }
                }}
              />
              <Button
                type="button"
                size="xs"
                disabled={sending || boardDraft.trim() === ""}
                onClick={() => void sendBoardNote()}
              >
                <SendIcon className="size-3" />
                <span>{uiText("Send")}</span>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Active and recently finished swarms scoped to the open parent thread. */
export function SwarmActiveCards({
  environmentId,
  threadId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const snapshot = useSwarmSnapshot(environmentId);
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set());

  const visible = snapshot.swarms
    .filter(
      (swarm) =>
        swarm.parentThreadId === threadId &&
        (swarm.status === "active" || !dismissedIds.has(swarm.id)),
    )
    .slice(-2);

  if (visible.length === 0) return null;

  return (
    <div className="flex flex-col">
      {visible.map((swarm) => (
        <SwarmActiveCard
          key={swarm.id}
          environmentId={environmentId}
          swarm={swarm}
          providers={providers}
          onDismiss={() => setDismissedIds((prev) => new Set([...prev, swarm.id]))}
        />
      ))}
    </div>
  );
}
