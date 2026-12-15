import type {
  EnvironmentId,
  ProjectId,
  SavedDynamicWorkflow,
  ServerProvider,
  ThreadId,
  WorkflowRoleSlot,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import { BotIcon, LayersIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { dynamicWorkflows, useDynamicWorkflowSnapshot } from "~/state/dynamicWorkflows";
import { useAtomCommand } from "~/state/use-atom-command";
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import { defaultSubSessionModel, rankSubSessionAgents } from "../chat/subSessionPrompt";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { RoleSlotEditor } from "./RoleSlotEditor";

const DEFAULT_SAMPLE_SCRIPT = `phase("Inspect")
items = ["module_a", "module_b"]
results = await parallel(items, lambda item: agent(
    f"Inspect {item} and return a concise JSON summary.",
    slot="scanner",
    schema={"type": "string"},
    role=f"Inspect {item}",
))
phase("Synthesize")
summary = await agent(
    f"Combine these findings:\\n{results}",
    slot="synthesizer",
    schema={"type": "string"},
    role="Synthesize findings",
)
print(summary)
`;

const defaultRolesFor = (
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<WorkflowRoleSlot> => {
  const ranked = rankSubSessionAgents(providers, Date.now());
  const first = ranked[0]?.provider ?? providers[0];
  const instanceId = first?.instanceId ?? ProviderInstanceId.make("claudeAgent");
  const model = defaultSubSessionModel(first);
  return [
    {
      id: "scanner",
      label: "Scanner",
      purpose: "Parallel inspection across files or items",
      providerInstanceId: instanceId,
      model,
      options: [],
      maxConcurrency: 4,
      workspace: "inherit",
    },
    {
      id: "synthesizer",
      label: "Synthesizer",
      purpose: "Aggregate and verify final results",
      providerInstanceId: instanceId,
      model,
      options: [],
      maxConcurrency: 1,
      workspace: "inherit",
    },
  ];
};

function WorkflowDraftEditor({
  providers,
  initial,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly initial: {
    readonly id?: string;
    readonly title: string;
    readonly description: string;
    readonly script: string;
    readonly roles: ReadonlyArray<WorkflowRoleSlot>;
    readonly autoApprove: boolean;
  };
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: {
    readonly id?: string;
    readonly title: string;
    readonly description: string;
    readonly script: string;
    readonly roles: ReadonlyArray<WorkflowRoleSlot>;
    readonly autoApprove: boolean;
  }) => void;
}) {
  const uiText = useUiText();
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [script, setScript] = useState(initial.script);
  const [roles, setRoles] = useState<ReadonlyArray<WorkflowRoleSlot>>(initial.roles);
  const [autoApprove, setAutoApprove] = useState(initial.autoApprove);

  const valid = title.trim() !== "" && script.trim() !== "" && roles.length > 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label>{uiText("Title")}</Label>
        <Input value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label>{uiText("Description")}</Label>
        <Input value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label>{uiText("Role slots")}</Label>
        <RoleSlotEditor providers={providers} roles={roles} script={script} onChange={setRoles} />
      </div>
      <div className="flex flex-col gap-1">
        <Label>{uiText("Workflow script (Python)")}</Label>
        <Textarea rows={8} value={script} onChange={(e) => setScript(e.currentTarget.value)} />
      </div>
      <label className="inline-flex items-center justify-between gap-2 text-xs">
        <span>{uiText("Run directly without confirmation next time")}</span>
        <Switch
          checked={autoApprove}
          onCheckedChange={(checked) => setAutoApprove(Boolean(checked))}
        />
      </label>
      <div className="flex justify-end gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={onCancel}>
          {uiText("Cancel")}
        </Button>
        <Button
          size="sm"
          disabled={!valid}
          onClick={() =>
            onSubmit({
              ...(initial.id === undefined ? {} : { id: initial.id }),
              title: title.trim(),
              description: description.trim(),
              script,
              roles,
              autoApprove,
            })
          }
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** Modal listing saved reusable dynamic workflows, allowing launch, role editing, or authoring. */
export function SavedWorkflowsDialog({
  open,
  onOpenChange,
  environmentId,
  threadId,
  projectId,
  providers,
  onInsertPrompt,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly projectId: ProjectId | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onInsertPrompt: (text: string) => void;
}) {
  const uiText = useUiText();
  const snapshot = useDynamicWorkflowSnapshot(environmentId);
  const start = useAtomCommand(dynamicWorkflows.start);
  const save = useAtomCommand(dynamicWorkflows.save);
  const remove = useAtomCommand(dynamicWorkflows.remove);
  const [mode, setMode] = useState<
    | { readonly kind: "list" }
    | { readonly kind: "edit"; readonly workflow: SavedDynamicWorkflow | null }
    | { readonly kind: "launch"; readonly workflow: SavedDynamicWorkflow }
  >({ kind: "list" });

  const canRunHere = threadId !== null && projectId !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setMode({ kind: "list" });
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{uiText("Dynamic workflows")}</DialogTitle>
          <DialogDescription>
            {uiText(
              "Reusable parallel/pipeline scripts with customizable Agent & Model role slots.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {mode.kind === "list" ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    onInsertPrompt(
                      uiText(
                        "Please design a dynamic Python workflow for this task and propose it via `propose_workflow` with suitable role slots so I can review and run it.",
                      ),
                    );
                    onOpenChange(false);
                  }}
                >
                  <BotIcon className="size-3.5" />
                  <span>{uiText("Ask agent to design a workflow")}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setMode({ kind: "edit", workflow: null })}
                >
                  <PlusIcon className="size-3.5" />
                  <span>{uiText("New workflow")}</span>
                </Button>
              </div>

              {snapshot.saved.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-4 text-center text-muted-foreground text-xs">
                  {uiText(
                    "No saved workflows yet. Ask the agent to propose one, or save any finished workflow as a reusable template.",
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {snapshot.saved.map((workflow) => (
                    <div
                      key={workflow.id}
                      data-saved-workflow={workflow.id}
                      className="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-sm text-foreground">
                            {workflow.title}
                          </div>
                          {workflow.description ? (
                            <div className="mt-0.5 text-muted-foreground">
                              {workflow.description}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="xs"
                            disabled={!canRunHere}
                            onClick={() => setMode({ kind: "launch", workflow })}
                          >
                            <PlayIcon className="size-3" />
                            <span>{uiText("Run")}</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => setMode({ kind: "edit", workflow })}
                          >
                            {uiText("Edit")}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={uiText("Delete workflow")}
                            onClick={() =>
                              void remove({ environmentId, input: { id: workflow.id } })
                            }
                          >
                            <Trash2Icon className="size-3.5" />
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          {workflow.roles.map((r) => (
                            <span
                              key={r.id}
                              className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground"
                            >
                              {r.label}: {r.providerInstanceId}
                              {r.model ? ` · ${r.model}` : ""}
                            </span>
                          ))}
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-muted-foreground text-xs">
                          <span>{uiText("Skip confirmation next time")}</span>
                          <Switch
                            size="sm"
                            checked={workflow.autoApprove}
                            onCheckedChange={(checked) =>
                              void save({
                                environmentId,
                                input: {
                                  id: workflow.id,
                                  title: workflow.title,
                                  description: workflow.description,
                                  script: workflow.script,
                                  roles: [...workflow.roles],
                                  defaultArgs: workflow.defaultArgs,
                                  autoApprove: Boolean(checked),
                                },
                              })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : mode.kind === "edit" ? (
            <WorkflowDraftEditor
              providers={providers}
              initial={
                mode.workflow
                  ? {
                      id: mode.workflow.id,
                      title: mode.workflow.title,
                      description: mode.workflow.description,
                      script: mode.workflow.script,
                      roles: mode.workflow.roles,
                      autoApprove: mode.workflow.autoApprove,
                    }
                  : {
                      title: "",
                      description: "",
                      script: DEFAULT_SAMPLE_SCRIPT,
                      roles: defaultRolesFor(providers),
                      autoApprove: false,
                    }
              }
              submitLabel={uiText("Save")}
              onCancel={() => setMode({ kind: "list" })}
              onSubmit={(draft) => {
                void save({
                  environmentId,
                  input: {
                    ...(draft.id ? { id: draft.id } : {}),
                    title: draft.title,
                    description: draft.description,
                    script: draft.script,
                    roles: [...draft.roles],
                    autoApprove: draft.autoApprove,
                  },
                }).then(() => setMode({ kind: "list" }));
              }}
            />
          ) : (
            <WorkflowDraftEditor
              providers={providers}
              initial={{
                title: mode.workflow.title,
                description: mode.workflow.description,
                script: mode.workflow.script,
                roles: mode.workflow.roles,
                autoApprove: mode.workflow.autoApprove,
              }}
              submitLabel={uiText("Confirm & run")}
              onCancel={() => setMode({ kind: "list" })}
              onSubmit={(draft) => {
                if (!threadId || !projectId) return;
                const templateId = mode.workflow.id;
                void start({
                  environmentId,
                  input: {
                    parentThreadId: threadId,
                    projectId,
                    title: draft.title,
                    description: draft.description,
                    script: draft.script,
                    roles: [...draft.roles],
                    args: mode.workflow.defaultArgs,
                    savedWorkflowId: templateId,
                  },
                }).then((res) => {
                  if (res._tag === "Success") {
                    onOpenChange(false);
                    setMode({ kind: "list" });
                    toastManager.add({ type: "success", title: uiText("Workflow started") });
                  }
                });
              }}
            />
          )}
        </DialogPanel>
        {mode.kind === "list" ? (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {uiText("Close")}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/** Composer toolbar button opening the Saved Workflows dialog. */
export function ComposerWorkflowsButton(props: {
  readonly onClick: () => void;
  readonly activeCount?: number;
  readonly size?: "sm" | "xs";
}) {
  const uiText = useUiText();
  const size = props.size ?? "sm";
  const count = props.activeCount ?? 0;
  return (
    <ComposerControl
      size={size}
      aria-pressed={count > 0}
      aria-label={uiText("Workflows")}
      data-composer-workflows={count > 0 ? "active" : "idle"}
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onClick}
    >
      <ComposerControlIcon icon={LayersIcon} size={size} />
      <span data-composer-control-label>
        {count > 0 ? uiText("Workflows ({count})", { count }) : uiText("Workflows")}
      </span>
    </ComposerControl>
  );
}
