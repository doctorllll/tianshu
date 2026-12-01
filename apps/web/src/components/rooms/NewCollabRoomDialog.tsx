import {
  COLLAB_ROOM_DEFAULT_MAX_HOPS,
  COLLAB_ROOM_MAX_MEMBERS,
  COLLAB_ROOM_MIN_MEMBERS,
  type EnvironmentId,
  type OrchestrationLoopTarget,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { AgentModelEffortPicker, toModelSelection } from "~/components/chat/OrchestrationControls";
import { defaultEffort, subSessionEffortControl } from "~/components/chat/SubSessionButton";
import { defaultSubSessionModel, rankSubSessionAgents } from "~/components/chat/subSessionPrompt";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { toastManager } from "~/components/ui/toast";
import { useUiText } from "~/i18n/useUiText";
import { useEnvironmentProviders } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { collabRooms } from "~/state/collabRooms";
import { useAtomCommand } from "~/state/use-atom-command";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const HOP_CHOICES = ["4", "8", "12", "20"] as const;

interface DraftMember {
  readonly key: number;
  readonly name: string;
  readonly strength: string;
  readonly target: OrchestrationLoopTarget | null;
}

/** What a member uses when the user has not touched its pickers: the first agent's own default. */
function defaultTarget(providers: ReadonlyArray<ServerProvider>): OrchestrationLoopTarget | null {
  const agent = rankSubSessionAgents(providers, 0)[0]?.provider;
  const model = defaultSubSessionModel(agent);
  if (agent === undefined || model === null) return null;
  const control = subSessionEffortControl(agent, model);
  const level = defaultEffort(control);
  return {
    providerInstanceId: agent.instanceId as ProviderInstanceId,
    model,
    options: control !== undefined && level !== null ? [{ id: control.id, value: level }] : [],
  };
}

/** An agent's name as something one can @: no spaces or @, at most 24 characters. */
const handleOf = (provider: ServerProvider | undefined, fallback: string) =>
  (provider?.displayName ?? fallback).replace(/[\s@]+/g, "").slice(0, 24);

function RoomForm(props: { environmentId: EnvironmentId; onClose: () => void }) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const providers = useEnvironmentProviders().get(props.environmentId) ?? NO_PROVIDERS;
  const projects = useProjects().filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const create = useAtomCommand(collabRooms.create, { reportFailure: false });
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState<string>(projects[0]?.id ?? "");
  const [maxHops, setMaxHops] = useState<string>(String(COLLAB_ROOM_DEFAULT_MAX_HOPS));
  const [members, setMembers] = useState<ReadonlyArray<DraftMember>>([
    { key: 1, name: "", strength: "", target: null },
    { key: 2, name: "", strength: "", target: null },
  ]);
  const [nextKey, setNextKey] = useState(3);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const patchMember = (key: number, patch: Partial<DraftMember>) =>
    setMembers((current) =>
      current.map((member) => (member.key === key ? { ...member, ...patch } : member)),
    );

  const submit = async () => {
    const fallback = defaultTarget(providers);
    const ready = members.map((member) => {
      const target = member.target ?? fallback;
      const agent = providers.find((item) => item.instanceId === target?.providerInstanceId);
      return { member, target, name: member.name.trim() || handleOf(agent, member.key.toString()) };
    });
    const chosen = projects.find((project) => project.id === projectId);
    if (chosen === undefined) return setProblem(uiText("Choose a project for the room."));
    const lacking = ready.find((item) => item.target === null);
    if (lacking !== undefined) return setProblem(uiText("An agent has no model to pick yet."));
    setProblem(null);
    setWorking(true);
    const result = await create({
      environmentId: props.environmentId,
      input: {
        projectId: chosen.id as ProjectId,
        title: title.trim() || chosen.title,
        maxHops: Number(maxHops),
        members: ready.map(({ member, target, name }) => ({
          name,
          strength: member.strength.trim(),
          modelSelection: toModelSelection(target!),
          runtimeMode: target!.runtimeMode ?? "full-access",
        })),
      },
    });
    setWorking(false);
    if (result._tag === "Success") {
      props.onClose();
      void navigate({ to: "/rooms/$roomId", params: { roomId: result.value.roomId } });
      return;
    }
    const error = Cause.squash(result.cause);
    const detail = error instanceof Error ? error.message : null;
    setProblem(detail ?? uiText("Could not open the room."));
    toastManager.add({ type: "error", title: uiText("Could not open the room.") });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{uiText("New collaboration room")}</DialogTitle>
        <DialogDescription>
          {uiText(
            "Agents talk here as equals. Hand a message to one with @name; it can hand it on to another. Nobody directs anybody else.",
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4" data-collab-room-form="">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label>{uiText("Room name")}</Label>
              <Input
                value={title}
                placeholder={projects.find((project) => project.id === projectId)?.title ?? ""}
                aria-label={uiText("Room name")}
                onChange={(event) => setTitle(event.currentTarget.value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label>{uiText("Project")}</Label>
              <Select
                value={projectId}
                onValueChange={(value) => {
                  if (value !== null) setProjectId(value);
                }}
              >
                <SelectTrigger aria-label={uiText("Project")}>
                  <SelectValue>
                    {projects.find((project) => project.id === projectId)?.title ?? ""}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          {members.map((member, index) => (
            <div
              key={member.key}
              className="flex flex-col gap-2 rounded-lg border p-3"
              data-collab-room-member={index}
            >
              <div className="grid grid-cols-[8rem_1fr_auto] items-end gap-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label>{uiText("Name")}</Label>
                  <Input
                    value={member.name}
                    placeholder={handleOf(
                      providers.find(
                        (item) =>
                          item.instanceId ===
                          (member.target ?? defaultTarget(providers))?.providerInstanceId,
                      ),
                      String(index + 1),
                    )}
                    aria-label={`${uiText("Name")} ${index + 1}`}
                    onChange={(event) =>
                      patchMember(member.key, { name: event.currentTarget.value })
                    }
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label>{uiText("Good at")}</Label>
                  <Input
                    value={member.strength}
                    placeholder={uiText("e.g. thorough, good at planning")}
                    aria-label={`${uiText("Good at")} ${index + 1}`}
                    onChange={(event) =>
                      patchMember(member.key, { strength: event.currentTarget.value })
                    }
                  />
                </div>
                {members.length > COLLAB_ROOM_MIN_MEMBERS ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`${uiText("Remove member")} ${index + 1}`}
                    onClick={() =>
                      setMembers((current) => current.filter((item) => item.key !== member.key))
                    }
                  >
                    <XIcon />
                  </Button>
                ) : (
                  <div />
                )}
              </div>
              <AgentModelEffortPicker
                label={`${uiText("Member")} ${index + 1}`}
                providers={providers}
                value={member.target ?? defaultTarget(providers)}
                defaultMode="full-access"
                onChange={(target) => patchMember(member.key, { target })}
              />
            </div>
          ))}
          <div className="flex items-center gap-3">
            {members.length < COLLAB_ROOM_MAX_MEMBERS ? (
              <Button
                variant="outline"
                size="sm"
                data-collab-room-add-member=""
                onClick={() => {
                  setMembers((current) => [
                    ...current,
                    { key: nextKey, name: "", strength: "", target: null },
                  ]);
                  setNextKey(nextKey + 1);
                }}
              >
                <PlusIcon />
                {uiText("Add a member")}
              </Button>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              <Label className="shrink-0">{uiText("Turns after one message at most")}</Label>
              <Select
                value={maxHops}
                onValueChange={(value) => {
                  if (value !== null) setMaxHops(value);
                }}
              >
                <SelectTrigger
                  className="w-20"
                  aria-label={uiText("Turns after one message at most")}
                >
                  <SelectValue>{maxHops}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {HOP_CHOICES.map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {choice}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          {problem === null ? null : (
            <p className="text-destructive text-sm" role="alert" data-collab-room-problem="">
              {problem}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose}>
          {uiText("Cancel")}
        </Button>
        <Button
          disabled={working || projects.length === 0}
          data-collab-room-open=""
          onClick={() => void submit()}
        >
          {uiText("Open the room")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Opens a room: who is in it (agent, model, thinking level, permissions each) and the project. */
export function NewCollabRoomDialog(props: {
  open: boolean;
  environmentId: EnvironmentId;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        {props.open ? (
          <RoomForm environmentId={props.environmentId} onClose={() => props.onOpenChange(false)} />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
