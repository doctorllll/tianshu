import type {
  EnvironmentId,
  ProjectId,
  ServerProvider,
  ThreadId,
  WorkflowRoleSlot,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import { BotIcon, NetworkIcon, PlayIcon, PlusIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { swarms, useSwarmSnapshot } from "~/state/swarms";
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
import { toastManager } from "../ui/toast";
import { RoleSlotEditor } from "../workflows/RoleSlotEditor";

const defaultSwarmMembers = (
  providers: ReadonlyArray<ServerProvider>,
  memberPrefix: string,
): ReadonlyArray<WorkflowRoleSlot> => {
  const ranked = rankSubSessionAgents(providers, Date.now());
  const first = ranked[0]?.provider ?? providers[0];
  const instanceId = first?.instanceId ?? ProviderInstanceId.make("claudeAgent");
  const model = defaultSubSessionModel(first);
  return [
    {
      id: "builder",
      label: `${memberPrefix} 1`,
      purpose: "",
      providerInstanceId: instanceId,
      model,
      options: [],
      maxConcurrency: 1,
      workspace: "inherit",
    },
    {
      id: "reviewer",
      label: `${memberPrefix} 2`,
      purpose: "",
      providerInstanceId: instanceId,
      model,
      options: [],
      maxConcurrency: 1,
      workspace: "inherit",
    },
  ];
};

/** Dialog to ask the coordinator agent to propose a swarm team, launch one manually, or inspect swarms. */
export function SwarmLaunchDialog({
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
  const snapshot = useSwarmSnapshot(environmentId);
  const startSwarm = useAtomCommand(swarms.start);
  const stopSwarm = useAtomCommand(swarms.stop);

  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [members, setMembers] = useState<ReadonlyArray<WorkflowRoleSlot>>(() =>
    defaultSwarmMembers(providers, uiText("Member")),
  );

  const projectSwarms = snapshot.swarms
    .filter((s) => projectId === null || s.projectId === projectId)
    .toReversed();

  const canLaunch =
    threadId !== null && projectId !== null && title.trim() !== "" && members.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) setCreating(false);
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <NetworkIcon className="size-4 text-primary" />
              <span>{uiText("Swarm teams")}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {uiText(
              "Let the coordinator propose an editable multi-agent team card, or assemble a swarm with a shared message board.",
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex max-h-[68vh] flex-col gap-3 overflow-y-auto">
            {!creating ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      onOpenChange(false);
                      onInsertPrompt(
                        uiText(
                          "Please propose a Swarm team via propose_swarm (do not start directly). List the member roles, responsibilities, and recommended agents/models on an editable card for me to confirm.",
                        ),
                      );
                    }}
                  >
                    <BotIcon className="size-3.5" />
                    <span>{uiText("Ask agent to propose a swarm")}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setTitle("");
                      setGoal("");
                      setMembers(defaultSwarmMembers(providers, uiText("Member")));
                      setCreating(true);
                    }}
                  >
                    <PlusIcon className="size-3.5" />
                    <span>{uiText("Assemble swarm manually")}</span>
                  </Button>
                </div>

                {projectSwarms.length === 0 ? (
                  <div className="rounded-md border border-dashed border-border p-4 text-center text-muted-foreground text-xs">
                    {uiText(
                      "No active or past swarms yet. Ask the coordinator to propose a team or assemble one manually.",
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {projectSwarms.slice(0, 10).map((swarm) => (
                      <div
                        key={swarm.id}
                        className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{swarm.title}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                            {swarm.status === "active"
                              ? uiText("Active")
                              : swarm.status === "completed"
                                ? uiText("Completed")
                                : uiText("Stopped")}
                          </span>
                          <span className="ml-auto text-muted-foreground">
                            {uiText("{count} board messages", { count: swarm.board.length })}
                          </span>
                          {swarm.status === "active" ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() =>
                                void stopSwarm({ environmentId, input: { swarmId: swarm.id } })
                              }
                            >
                              <SquareIcon className="size-3" />
                              <span>{uiText("Stop")}</span>
                            </Button>
                          ) : null}
                        </div>
                        {swarm.goal ? (
                          <div className="text-muted-foreground">{swarm.goal}</div>
                        ) : null}
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {swarm.members.map((m) => (
                            <span
                              key={m.id}
                              className="rounded bg-muted/60 px-1.5 py-0.5 text-2xs text-foreground"
                            >
                              @{m.id}: {m.providerInstanceId}
                              {m.model ? ` · ${m.model}` : ""}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <Label>{uiText("Swarm name")}</Label>
                  <Input
                    value={title}
                    placeholder={uiText("e.g. Parallel feature & review")}
                    onChange={(event) => setTitle(event.currentTarget.value)}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <Label>{uiText("Swarm goal")}</Label>
                  <Input
                    value={goal}
                    placeholder={uiText("Shared goal for the swarm team")}
                    onChange={(event) => setGoal(event.currentTarget.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>{uiText("Team members")}</Label>
                  <RoleSlotEditor
                    providers={providers}
                    roles={members}
                    hideConcurrency
                    purposePlaceholder={uiText("Member brief / responsibility")}
                    addLabel={uiText("Add member")}
                    itemLabelPrefix={uiText("Member")}
                    onChange={setMembers}
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setCreating(false)}
                  >
                    {uiText("Back")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canLaunch}
                    onClick={() => {
                      if (!threadId || !projectId) return;
                      void startSwarm({
                        environmentId,
                        input: {
                          parentThreadId: threadId,
                          projectId,
                          title: title.trim(),
                          goal: goal.trim(),
                          members: [...members],
                        },
                      }).then((res) => {
                        if (res._tag === "Success") {
                          onOpenChange(false);
                          setCreating(false);
                          toastManager.add({ type: "success", title: uiText("Swarm launched") });
                        }
                      });
                    }}
                  >
                    <PlayIcon className="size-3.5" />
                    <span>{uiText("Launch swarm")}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </DialogPanel>

        {!creating ? (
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

/** Composer toolbar button opening the Swarm Teams dialog. */
export function ComposerSwarmButton(props: {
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
      aria-label={uiText("Swarm")}
      data-composer-swarm={count > 0 ? "active" : "idle"}
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onClick}
    >
      <ComposerControlIcon icon={NetworkIcon} size={size} />
      <span data-composer-control-label>
        {count > 0 ? uiText("Swarm ({count})", { count }) : uiText("Swarm")}
      </span>
    </ComposerControl>
  );
}
