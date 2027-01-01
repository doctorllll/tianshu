import {
  COLLAB_ROOM_DEFAULT_MAX_HOPS,
  COLLAB_ROOM_MAX_MEMBERS,
  COLLAB_ROOM_MIN_MEMBERS,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { AgentModelEffortPicker, toModelSelection } from "~/components/chat/OrchestrationControls";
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
import { projectDisplayTitle } from "./projectDisplayTitle";
import { useEnvironmentProviders } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { collabRooms } from "~/state/collabRooms";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  buildPresetDraftMembers,
  COLLAB_ROOM_PRESETS,
  defaultTargetForSeat,
  type DraftMember,
  targetFromModelSelection,
} from "./collabRoomPresets";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const HOP_CHOICES = ["4", "8", "12", "20"] as const;

interface SeedThreadInput {
  readonly threadId: ThreadId;
  readonly modelSelection?: ModelSelection;
  readonly title?: string;
}

/** An agent's name as something one can @: no spaces or @, at most 24 characters. */
const handleOf = (provider: ServerProvider | undefined, fallback: string) =>
  (provider?.displayName ?? fallback).replace(/[\s@]+/g, "").slice(0, 24);

function RoomForm(props: {
  environmentId: EnvironmentId;
  onClose: () => void;
  initialProjectId?: ProjectId | undefined;
  initialTitle?: string | undefined;
  initialPresetId?: string | undefined;
  initialMessage?: string | undefined;
  initialParallel?: boolean | undefined;
  seedThread?: SeedThreadInput | undefined;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const providers = useEnvironmentProviders().get(props.environmentId) ?? NO_PROVIDERS;
  const projects = useProjects().filter(
    (project) => project.environmentId === props.environmentId && project.archivedAt == null,
  );
  const projectTitleOf = (id: string) => {
    const found = projects.find((project) => project.id === id);
    return found === undefined ? "" : projectDisplayTitle(found, uiText);
  };
  const create = useAtomCommand(collabRooms.create, { reportFailure: false });
  const post = useAtomCommand(collabRooms.post, { reportFailure: false });
  const initialPreset =
    props.seedThread === undefined && props.initialPresetId !== undefined
      ? COLLAB_ROOM_PRESETS.find((preset) => preset.id === props.initialPresetId)
      : undefined;
  const [title, setTitle] = useState(props.initialTitle ?? props.seedThread?.title ?? "");
  const [projectId, setProjectId] = useState<string>(
    props.initialProjectId ?? projects[0]?.id ?? "",
  );
  const [maxHops, setMaxHops] = useState<string>(
    String(initialPreset?.maxHops ?? COLLAB_ROOM_DEFAULT_MAX_HOPS),
  );
  const [members, setMembers] = useState<ReadonlyArray<DraftMember>>(() => {
    if (props.seedThread) {
      const seedTarget =
        targetFromModelSelection(props.seedThread.modelSelection) ??
        defaultTargetForSeat(providers, 0);
      const seedAgent = providers.find(
        (item) => item.instanceId === seedTarget?.providerInstanceId,
      );
      const exclude = new Set(seedTarget ? [seedTarget.providerInstanceId] : []);
      return [
        {
          key: 1,
          name: handleOf(seedAgent, "Current"),
          strength: "",
          target: seedTarget,
          existingThreadId: props.seedThread.threadId,
        },
        {
          key: 2,
          name: "",
          strength: "",
          target: defaultTargetForSeat(providers, 1, exclude),
        },
      ];
    }
    if (initialPreset !== undefined) {
      return buildPresetDraftMembers({
        preset: initialPreset,
        providers,
        startKey: 1,
        translate: (key) => uiText(key),
      });
    }
    const first = defaultTargetForSeat(providers, 0);
    const exclude = new Set(first ? [first.providerInstanceId] : []);
    return [
      { key: 1, name: "", strength: "", target: first },
      { key: 2, name: "", strength: "", target: defaultTargetForSeat(providers, 1, exclude) },
    ];
  });
  const [nextKey, setNextKey] = useState(() =>
    initialPreset ? initialPreset.members.length + 1 : 3,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const patchMember = (key: number, patch: Partial<DraftMember>) =>
    setMembers((current) =>
      current.map((member) => (member.key === key ? { ...member, ...patch } : member)),
    );

  const usedInstanceIds = () =>
    new Set(
      members.flatMap((member) =>
        member.target !== null ? [member.target.providerInstanceId] : [],
      ),
    );

  const submit = async () => {
    const ready = members.map((member, index) => {
      const target = member.target ?? defaultTargetForSeat(providers, index);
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
        title: title.trim() || projectDisplayTitle(chosen, uiText),
        // Left unnamed, the room is named from its first message, as a new thread is.
        ...(title.trim() === "" ? { autoTitle: true } : {}),
        maxHops: Number(maxHops),
        members: ready.map(({ member, target, name }) => ({
          name,
          strength: member.strength.trim(),
          modelSelection: toModelSelection(target!),
          ...(member.existingThreadId !== undefined
            ? { existingThreadId: member.existingThreadId }
            : {}),
          runtimeMode: target!.runtimeMode ?? "full-access",
        })),
      },
    });
    setWorking(false);
    if (result._tag === "Success") {
      const initialMessage = props.initialMessage?.trim();
      if (initialMessage) {
        const posted = await post({
          environmentId: props.environmentId,
          input: {
            roomId: result.value.roomId,
            text: initialMessage,
            ...(props.initialParallel ? { parallel: true } : {}),
          },
        });
        if (posted._tag !== "Success") {
          toastManager.add({
            type: "warning",
            title: uiText("Could not send the message."),
          });
        }
      }
      props.onClose();
      void navigate({
        to: "/rooms/$roomId",
        params: { roomId: result.value.roomId },
        search: { roomEnvironmentId: props.environmentId },
      });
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
                placeholder={projectTitleOf(projectId)}
                aria-label={uiText("Room name")}
                onChange={(event) => setTitle(event.currentTarget.value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label>{uiText("Project")}</Label>
              <Select
                value={projectId}
                disabled={props.seedThread !== undefined}
                onValueChange={(value) => {
                  if (value !== null) setProjectId(value);
                }}
              >
                <SelectTrigger aria-label={uiText("Project")}>
                  <SelectValue>{projectTitleOf(projectId)}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {projectDisplayTitle(project, uiText)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          {props.seedThread === undefined ? (
            <div className="flex flex-wrap items-center gap-1.5" data-collab-room-presets="">
              <span className="text-muted-foreground text-xs">{uiText("Presets")}</span>
              {COLLAB_ROOM_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  variant="outline"
                  size="xs"
                  data-collab-room-preset={preset.id}
                  onClick={() => {
                    const built = buildPresetDraftMembers({
                      preset,
                      providers,
                      startKey: nextKey,
                      translate: (key) => uiText(key),
                    });
                    setMembers(built);
                    setNextKey(nextKey + built.length);
                    setMaxHops(String(preset.maxHops));
                  }}
                >
                  {uiText(preset.labelKey)}
                </Button>
              ))}
            </div>
          ) : null}
          {members.map((member, index) => {
            const memberTarget = member.target ?? defaultTargetForSeat(providers, index);
            const memberAgent = providers.find(
              (item) => item.instanceId === memberTarget?.providerInstanceId,
            );
            return (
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
                      placeholder={handleOf(memberAgent, String(index + 1))}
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
                  {members.length > COLLAB_ROOM_MIN_MEMBERS &&
                  member.existingThreadId === undefined ? (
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
                {member.existingThreadId !== undefined ? (
                  <div
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    data-collab-room-existing-session=""
                  >
                    <span className="bg-muted text-foreground rounded px-1.5 py-0.5 font-medium">
                      {uiText("Current session")}
                    </span>
                    {memberTarget !== null ? (
                      <span className="truncate">
                        {memberAgent?.displayName ?? memberTarget.providerInstanceId} ·{" "}
                        {memberAgent?.models.find((item) => item.slug === memberTarget.model)
                          ?.name ?? memberTarget.model}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <AgentModelEffortPicker
                    label={`${uiText("Member")} ${index + 1}`}
                    providers={providers}
                    value={memberTarget}
                    defaultMode="full-access"
                    onChange={(target) => patchMember(member.key, { target })}
                  />
                )}
              </div>
            );
          })}
          <div className="flex items-center gap-3">
            {members.length < COLLAB_ROOM_MAX_MEMBERS ? (
              <Button
                variant="outline"
                size="sm"
                data-collab-room-add-member=""
                onClick={() => {
                  const target = defaultTargetForSeat(providers, members.length, usedInstanceIds());
                  setMembers((current) => [
                    ...current,
                    { key: nextKey, name: "", strength: "", target },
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
  initialProjectId?: ProjectId | undefined;
  initialTitle?: string | undefined;
  initialPresetId?: string | undefined;
  initialMessage?: string | undefined;
  initialParallel?: boolean | undefined;
  seedThread?: SeedThreadInput | undefined;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        {props.open ? (
          <RoomForm
            environmentId={props.environmentId}
            initialProjectId={props.initialProjectId}
            initialTitle={props.initialTitle}
            initialPresetId={props.initialPresetId}
            initialMessage={props.initialMessage}
            initialParallel={props.initialParallel}
            seedThread={props.seedThread}
            onClose={() => props.onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
