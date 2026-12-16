import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  DynamicWorkflowRun,
  EnvironmentId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  BookmarkPlusIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  LayersIcon,
  Loader2Icon,
  OctagonXIcon,
  SquareIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { dynamicWorkflows, useDynamicWorkflowSnapshot } from "~/state/dynamicWorkflows";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

function StepStatusIcon({
  status,
}: {
  readonly status: DynamicWorkflowRun["steps"][number]["status"];
}) {
  if (status === "running") {
    return <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />;
  }
  if (status === "completed") {
    return <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />;
  }
  if (status === "failed") {
    return <XCircleIcon className="size-3.5 shrink-0 text-destructive" />;
  }
  if (status === "cancelled") {
    return <OctagonXIcon className="size-3.5 shrink-0 text-muted-foreground" />;
  }
  return <span className="size-2 shrink-0 rounded-full bg-muted-foreground/40" />;
}

function WorkflowRunCard({
  environmentId,
  run,
  providers,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly run: DynamicWorkflowRun;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onDismiss: () => void;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const stop = useAtomCommand(dynamicWorkflows.stop);
  const save = useAtomCommand(dynamicWorkflows.save);
  const [expanded, setExpanded] = useState(run.status === "running");
  const [showLogs, setShowLogs] = useState(false);

  const running = run.status === "running";
  const doneCount = run.steps.filter(
    (s) => s.status === "completed" || s.status === "failed" || s.status === "cancelled",
  ).length;

  const statusLabel =
    run.status === "running"
      ? uiText("Running")
      : run.status === "completed"
        ? uiText("Completed")
        : run.status === "cancelled"
          ? uiText("Stopped")
          : uiText("Failed");

  const phases: Array<{
    readonly name: string;
    readonly steps: ReadonlyArray<DynamicWorkflowRun["steps"][number]>;
  }> = [];
  for (const step of run.steps) {
    const phaseName = step.phase || "main";
    const last = phases.at(-1);
    if (last && last.name === phaseName) {
      phases[phases.length - 1] = { name: phaseName, steps: [...last.steps, step] };
    } else {
      phases.push({ name: phaseName, steps: [step] });
    }
  }

  return (
    <div
      data-workflow-run={run.id}
      data-workflow-run-status={run.status}
      className="mb-2 flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="inline-flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <LayersIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-medium">{run.title}</span>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
            {statusLabel}
          </span>
          {run.currentPhase ? (
            <span className="hidden shrink-0 text-muted-foreground text-xs sm:inline">
              {run.currentPhase}
            </span>
          ) : null}
          <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
            {uiText("{done}/{total} steps", { done: doneCount, total: run.steps.length })}
          </span>
        </button>

        {running ? (
          <Button
            size="xs"
            variant="destructive"
            onClick={() => void stop({ environmentId, input: { runId: run.id } })}
          >
            <SquareIcon className="size-3" />
            <span>{uiText("Stop")}</span>
          </Button>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            {run.savedWorkflowId === null ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  void save({
                    environmentId,
                    input: {
                      title: run.title,
                      description: run.description,
                      script: run.script,
                      roles: [...run.roles],
                      defaultArgs: run.args,
                      autoApprove: false,
                    },
                  }).then((res) => {
                    if (res._tag === "Success") {
                      toastManager.add({
                        type: "success",
                        title: uiText("Saved to reusable workflows"),
                      });
                    }
                  })
                }
              >
                <BookmarkPlusIcon className="size-3" />
                <span>{uiText("Save template")}</span>
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" aria-label={uiText("Dismiss")} onClick={onDismiss}>
              <XIcon className="size-3.5" />
            </Button>
          </div>
        )}
      </div>

      {run.error ? (
        <div className="rounded bg-destructive/10 px-2.5 py-1.5 font-mono text-destructive text-xs whitespace-pre-wrap">
          {run.error}
        </div>
      ) : null}

      {expanded ? (
        <div className="flex max-h-[44vh] flex-col gap-2 overflow-y-auto overscroll-contain pr-1">
          {phases.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {phases.map((group) => (
                <div
                  key={group.steps[0]?.id ?? group.name}
                  className="flex flex-col gap-1 rounded-md border border-border/70 bg-muted/20 p-2"
                >
                  <div className="font-medium text-muted-foreground text-2xs uppercase tracking-wide">
                    {group.name}
                  </div>
                  {group.steps.map((step) => {
                    const providerName =
                      providers.find((p) => p.instanceId === step.providerInstanceId)
                        ?.displayName ?? step.providerInstanceId;
                    const stepThreadId = step.threadId;
                    return (
                      <div
                        key={step.id}
                        className="flex min-w-0 items-center gap-2 rounded bg-background/60 px-2 py-1 text-xs"
                      >
                        <StepStatusIcon status={step.status} />
                        <span className="min-w-0 truncate font-medium">{step.label}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {providerName}
                          {step.model ? ` · ${step.model}` : ""}
                        </span>
                        {step.error ? (
                          <span className="min-w-0 flex-1 truncate text-destructive">
                            {step.error}
                          </span>
                        ) : step.outputPreview ? (
                          <span className="min-w-0 flex-1 truncate text-muted-foreground">
                            {step.outputPreview}
                          </span>
                        ) : (
                          <span className="flex-1" />
                        )}
                        {stepThreadId ? (
                          <button
                            type="button"
                            className="inline-flex shrink-0 items-center gap-1 text-primary text-xs hover:underline"
                            onClick={() =>
                              void navigate({
                                to: "/$environmentId/$threadId",
                                params: buildThreadRouteParams(
                                  scopeThreadRef(environmentId, stepThreadId),
                                ),
                              })
                            }
                          >
                            <span>{uiText("Open session")}</span>
                            <ExternalLinkIcon className="size-3" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-muted-foreground text-xs">
              {running ? uiText("Preparing workflow steps...") : uiText("No agent steps were run.")}
            </div>
          )}

          {run.logs.length > 0 || (run.output && run.output.trim() !== "") ? (
            <div className="flex flex-col gap-1">
              <button
                type="button"
                className="inline-flex w-fit items-center gap-1 text-muted-foreground text-xs hover:text-foreground"
                onClick={() => setShowLogs((prev) => !prev)}
              >
                {showLogs ? (
                  <ChevronDownIcon className="size-3.5" />
                ) : (
                  <ChevronRightIcon className="size-3.5" />
                )}
                <span>{uiText("Logs & output")}</span>
              </button>
              {showLogs ? (
                <div className="max-h-40 overflow-y-auto rounded bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap">
                  {run.logs.map((entry) => (
                    <div key={`${entry.at}-${entry.phase}-${entry.message}`}>
                      [{entry.phase}] {entry.message}
                    </div>
                  ))}
                  {run.output ? (
                    <div className="mt-1 border-border/50 border-t pt-1">{run.output}</div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Live and recently finished dynamic workflow runs attached to this thread. */
export function WorkflowRunCards({
  environmentId,
  threadId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const snapshot = useDynamicWorkflowSnapshot(environmentId);
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set());

  const threadRuns = snapshot.runs.filter(
    (run) => run.parentThreadId === threadId && !dismissedIds.has(run.id),
  );
  const activeRuns = threadRuns.filter((run) => run.status === "running");
  const latestFinished = threadRuns.filter((run) => run.status !== "running").at(-1);
  const visible = latestFinished ? [...activeRuns, latestFinished] : activeRuns;
  if (visible.length === 0) return null;

  return (
    <>
      {visible.map((run) => (
        <WorkflowRunCard
          key={run.id}
          environmentId={environmentId}
          run={run}
          providers={providers}
          onDismiss={() => setDismissedIds((prev) => new Set(prev).add(run.id))}
        />
      ))}
    </>
  );
}
