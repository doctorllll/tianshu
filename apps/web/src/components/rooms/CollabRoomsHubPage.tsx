import { useRoomEnvironmentId } from "./roomRoute";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type CollabRoom, type EnvironmentId, type ServerProvider } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowUpRightIcon,
  CheckIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  SquareIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import {
  ROOM_MENTION_DRAG_TYPE,
  buildRoomLink,
  encodeRoomMentionId,
} from "~/dailyNotes/thread-mention";
import { collabRooms, useCollabRooms } from "~/state/collabRooms";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentProviders, useEnvironments } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "~/providerInstances";

import { activeTurnsOf } from "./collabRoomLive";
import {
  extractRoomLastExcerpt,
  filterRoomsForHub,
  findStaleIdleRooms,
  formatRoomRelativeTime,
  isRoomArchived,
  isRoomPinned,
  roomLastActivityIso,
  type RoomsHubTab,
} from "./collabRoomManagement";
import { NewCollabRoomDialog } from "./NewCollabRoomDialog";
import { projectDisplayTitle } from "./projectDisplayTitle";
import { useRoomCommand, useRoomFailureToast } from "./useRoomCommand";

const MEMBER_CHIP_LIMIT = 5;
const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

function RoomHubCard(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  projectTitle: string | undefined;
  needsApproval: boolean;
  needsQuestion: boolean;
  providerEntries: ReadonlyMap<string, ProviderInstanceEntry>;
  instanceByThreadKey: ReadonlyMap<string, string>;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const update = useRoomCommand(collabRooms.update);
  const stop = useRoomCommand(collabRooms.stop);
  const remove = useRoomCommand(collabRooms.remove);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const { room } = props;
  const archived = isRoomArchived(room);
  const pinned = isRoomPinned(room);
  const running = room.status === "running";
  const activeTurns = activeTurnsOf(room);
  const needsAttention = props.needsApproval || props.needsQuestion;
  const excerpt = extractRoomLastExcerpt(room);
  const relativeTime = formatRoomRelativeTime(roomLastActivityIso(room), uiText);

  const commitRename = (raw: string) => {
    const trimmed = raw.trim();
    setEditingTitle(null);
    if (trimmed === "" || trimmed === room.title) return;
    void update({
      environmentId: props.environmentId,
      input: { roomId: room.id, title: trimmed },
    });
  };

  const openRoom = () =>
    void navigate({
      to: "/rooms/$roomId",
      params: { roomId: room.id },
      search: { roomEnvironmentId: props.environmentId },
    });
  const visibleMembers = room.members.slice(0, MEMBER_CHIP_LIMIT);
  const hiddenMembers = room.members.slice(MEMBER_CHIP_LIMIT);

  return (
    <article
      draggable={editingTitle === null}
      onDragStart={(event) => {
        if (editingTitle !== null || (event.target as HTMLElement).closest("input, textarea")) {
          event.preventDefault();
          return;
        }
        event.stopPropagation();
        const ref = { environmentId: props.environmentId, roomId: room.id };
        event.dataTransfer.setData(ROOM_MENTION_DRAG_TYPE, encodeRoomMentionId(ref));
        event.dataTransfer.setData("text/plain", buildRoomLink(ref));
        event.dataTransfer.effectAllowed = "copyMove";
      }}
      className={cn(
        "flex h-full flex-col gap-3 rounded-xl border p-4 transition-colors",
        needsAttention
          ? "border-warning/60 bg-warning-surface/20"
          : running
            ? "border-primary/45 bg-card/70"
            : "border-border bg-card/40 hover:border-border/90",
      )}
      data-collab-hub-card={room.id}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium",
            needsAttention
              ? "bg-warning-surface text-warning-foreground"
              : running
                ? "bg-primary/10 text-primary"
                : archived
                  ? "bg-muted text-muted-foreground"
                  : "bg-muted/80 text-muted-foreground",
          )}
        >
          {needsAttention ? (
            <>
              <span className="bg-warning size-1.5 animate-pulse rounded-full" />
              {props.needsApproval
                ? uiText("Needs your approval")
                : uiText("Has a question for you")}
            </>
          ) : running ? (
            <>
              <span className="bg-primary size-1.5 animate-pulse rounded-full" />
              {activeTurns.length > 1
                ? uiText("{count} members are working", { count: activeTurns.length })
                : uiText("{name} is working", { name: activeTurns[0]?.member ?? "" })}
            </>
          ) : archived ? (
            uiText("Archived")
          ) : (
            uiText("Your move")
          )}
        </span>

        {pinned ? (
          <span className="bg-primary/10 text-primary inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium">
            <PinIcon className="size-3" />
            {uiText("Pinned")}
          </span>
        ) : null}

        {relativeTime !== "" ? (
          <span className="text-muted-foreground ml-auto shrink-0 text-2xs tabular-nums">
            {relativeTime}
          </span>
        ) : null}
      </div>

      {editingTitle !== null ? (
        <div className="flex items-center gap-1">
          <Input
            autoFocus
            size="compact"
            aria-label={uiText("Room title")}
            value={editingTitle}
            onChange={(event) => setEditingTitle(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                commitRename(event.currentTarget.value);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setEditingTitle(null);
              }
            }}
          />
          <Button size="icon-xs" variant="ghost" onClick={() => commitRename(editingTitle)}>
            <CheckIcon className="size-3.5" />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          className="hover:text-primary line-clamp-2 text-left text-sm leading-5 font-medium break-words"
          onClick={openRoom}
        >
          {room.title}
        </button>
      )}

      <div className="flex min-h-6 flex-wrap items-center gap-1.5">
        {visibleMembers.map((member) => {
          const key = scopedThreadKey(scopeThreadRef(props.environmentId, member.threadId));
          const instanceId = props.instanceByThreadKey.get(key);
          const provider =
            instanceId === undefined ? undefined : props.providerEntries.get(instanceId);
          return (
            <span
              key={member.threadId}
              className="bg-background/80 inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-2 pl-1 text-2xs"
            >
              {provider !== undefined ? (
                <ProviderInstanceIcon
                  driverKind={provider.driverKind}
                  displayName={provider.displayName}
                  accentColor={provider.accentColor}
                  acpRegistryAgentId={provider.acpRegistryAgentId}
                  acpRegistryIconUrl={provider.acpRegistryIconUrl}
                  size="compact"
                />
              ) : (
                <span
                  aria-hidden
                  className="bg-muted text-muted-foreground flex size-3.5 shrink-0 items-center justify-center rounded-full text-4xs font-semibold uppercase"
                >
                  {Array.from(member.name)[0] ?? "?"}
                </span>
              )}
              <span className="truncate">@{member.name}</span>
            </span>
          );
        })}
        {hiddenMembers.length > 0 ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="text-muted-foreground inline-flex items-center rounded-full border border-dashed px-2 py-0.5 text-2xs tabular-nums" />
              }
            >
              +{hiddenMembers.length}
            </TooltipTrigger>
            <TooltipPopup>
              {hiddenMembers.map((member) => `@${member.name}`).join("  ")}
            </TooltipPopup>
          </Tooltip>
        ) : null}
      </div>

      <p className="text-muted-foreground line-clamp-2 min-h-8 text-xs leading-4">
        {excerpt === null
          ? uiText("No messages yet.")
          : `${excerpt.author === "user" ? uiText("You") : (excerpt.name ?? "")}: ${excerpt.text}`}
      </p>

      <div className="text-muted-foreground flex items-center gap-3 text-2xs tabular-nums">
        {props.projectTitle !== undefined ? (
          <span className="min-w-0 truncate">{props.projectTitle}</span>
        ) : null}
        <span className="ml-auto inline-flex shrink-0 items-center gap-1">
          <MessageSquareIcon className="size-3" />
          {uiText("{count} messages", { count: room.messages.length })}
        </span>
        <span className="shrink-0">
          {uiText("{hops}/{maxHops} turns", { hops: room.hops, maxHops: room.maxHops })}
        </span>
      </div>

      <div className="mt-auto flex items-center gap-1.5 border-t pt-3">
        <Button size="xs" variant="secondary" onClick={openRoom}>
          <ArrowUpRightIcon />
          {uiText("Open room")}
        </Button>
        {running ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void stop({ environmentId: props.environmentId, input: { roomId: room.id } })
            }
          >
            <SquareIcon />
            {uiText("Stop")}
          </Button>
        ) : null}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                className="ml-auto"
                aria-label={uiText("More actions")}
              />
            }
          >
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="end" finalFocus={false}>
            {!archived ? (
              <MenuItem
                onClick={() =>
                  void update({
                    environmentId: props.environmentId,
                    input: { roomId: room.id, pinned: !pinned },
                  })
                }
              >
                {pinned ? <PinOffIcon /> : <PinIcon />}
                {pinned ? uiText("Unpin room") : uiText("Pin room")}
              </MenuItem>
            ) : null}
            <MenuItem onClick={() => setEditingTitle(room.title)}>
              <PencilIcon />
              {uiText("Rename")}
            </MenuItem>
            <MenuItem
              onClick={() =>
                void update({
                  environmentId: props.environmentId,
                  input: { roomId: room.id, archived: !archived },
                })
              }
            >
              {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
              {archived ? uiText("Restore room") : uiText("Archive room")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => setConfirmRemove(true)}>
              <Trash2Icon />
              {uiText("Remove this room")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{uiText("Remove this room")}</DialogTitle>
            <DialogDescription>
              {uiText("Remove? The sessions of the members stay.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRemove(false)}>
              {uiText("Cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmRemove(false);
                void remove({ environmentId: props.environmentId, input: { roomId: room.id } });
              }}
            >
              {uiText("Remove")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </article>
  );
}

/** Dedicated management hub for searching, filtering, pinning, archiving, and pruning rooms. */
export function CollabRoomsHubPage() {
  const uiText = useUiText();
  const environmentId = useRoomEnvironmentId();
  const rooms = useCollabRooms(environmentId);
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const providerMap = useEnvironmentProviders();
  const { environments } = useEnvironments();
  const update = useAtomCommand(collabRooms.update, { reportFailure: false });
  const reportFailure = useRoomFailureToast();

  const [tab, setTab] = useState<RoomsHubTab>("active");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [archivingStale, setArchivingStale] = useState(false);

  if (environmentId === null) return null;

  const providers = providerMap.get(environmentId) ?? NO_PROVIDERS;
  const providerSettings = environments.find(
    (environment) => environment.environmentId === environmentId,
  )?.serverConfig?.settings;
  const derivedEntries = deriveProviderInstanceEntries(providers);
  const providerEntries = new Map(
    (providerSettings
      ? brandProviderInstanceEntries(derivedEntries, providerSettings)
      : derivedEntries
    ).map((entry) => [entry.instanceId as string, entry] as const),
  );

  const instanceByThreadKey = new Map<string, string>();
  const approvalKeys = new Set<string>();
  const questionKeys = new Set<string>();
  for (const shell of shells) {
    const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
    instanceByThreadKey.set(key, shell.modelSelection.instanceId);
    if (shell.hasPendingApprovals) approvalKeys.add(key);
    if (shell.hasPendingUserInput) questionKeys.add(key);
  }

  const attentionIds = new Set<string>();
  const approvalRoomIds = new Set<string>();
  const questionRoomIds = new Set<string>();
  for (const room of rooms) {
    for (const member of room.members) {
      const key = scopedThreadKey(scopeThreadRef(environmentId, member.threadId));
      if (approvalKeys.has(key)) {
        approvalRoomIds.add(room.id);
        attentionIds.add(room.id);
      }
      if (questionKeys.has(key)) {
        questionRoomIds.add(room.id);
        attentionIds.add(room.id);
      }
    }
  }

  const projectTitlesById = new Map(
    projects
      .filter((project) => project.environmentId === environmentId)
      .map((project) => [project.id, projectDisplayTitle(project, uiText)] as const),
  );
  const usedProjects = Array.from(
    new Map(
      rooms
        .map((room) => [room.projectId, projectTitlesById.get(room.projectId)] as const)
        .filter(
          (entry): entry is readonly [CollabRoom["projectId"], string] => entry[1] !== undefined,
        ),
    ).entries(),
  ).sort((left, right) => left[1].localeCompare(right[1]));

  const activeCount = rooms.filter((room) => !isRoomArchived(room)).length;
  const attentionOrRunningCount = rooms.filter(
    (room) => !isRoomArchived(room) && (attentionIds.has(room.id) || room.status === "running"),
  ).length;
  const pinnedCount = rooms.filter((room) => isRoomPinned(room)).length;
  const archivedCount = rooms.filter((room) => isRoomArchived(room)).length;
  const staleIdle = findStaleIdleRooms(rooms, { attentionIds });

  const filtered = filterRoomsForHub(rooms, {
    tab,
    projectId: projectFilter,
    query,
    attentionIds,
    projectTitlesById,
  });

  const archiveStaleRooms = async () => {
    if (archivingStale || staleIdle.length === 0) return;
    setArchivingStale(true);
    const results = await Promise.all(
      staleIdle.map((room) =>
        update({ environmentId, input: { roomId: room.id, archived: true } }),
      ),
    ).finally(() => {
      setArchivingStale(false);
    });
    const failed = results.find((result) => result._tag !== "Success");
    if (failed !== undefined) reportFailure(failed);
  };

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col">
      <WorkspacePageHeader electron={isElectron} className="gap-3 border-b">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <UsersIcon className="text-muted-foreground size-4 shrink-0" />
          <h1 className="truncate text-sm font-medium">{uiText("Collaboration rooms")}</h1>
          <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-2xs tabular-nums">
            {uiText("{count} active", { count: activeCount })}
          </span>
          {attentionIds.size > 0 ? (
            <span className="bg-warning-surface text-warning-foreground shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium tabular-nums">
              {uiText("{count} needs you", { count: attentionIds.size })}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" data-collab-hub-new="" onClick={() => setCreating(true)}>
            <PlusIcon />
            {uiText("New collaboration room")}
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-background focus-within:border-ring focus-within:ring-ring flex h-8 min-w-60 flex-1 items-center gap-2 rounded-md border px-2.5 focus-within:ring-1 focus-within:ring-inset">
              <SearchIcon className="text-muted-foreground size-3.5 shrink-0" />
              <Input
                unstyled
                nativeInput
                size="sm"
                value={query}
                className="min-w-0 flex-1"
                aria-label={uiText("Search collaboration rooms")}
                placeholder={uiText("Search rooms by title, project, member, or message...")}
                data-collab-hub-search=""
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </div>
            <Select
              value={projectFilter}
              onValueChange={(value) => setProjectFilter(value ?? "all")}
            >
              <SelectTrigger size="sm" className="w-44" aria-label={uiText("Filter by project")}>
                <SelectValue>
                  {projectFilter === "all"
                    ? uiText("All projects")
                    : (projectTitlesById.get(projectFilter as never) ?? uiText("All projects"))}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value="all">{uiText("All projects")}</SelectItem>
                {usedProjects.map(([id, title]) => (
                  <SelectItem key={id} value={id}>
                    {title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {tab === "active" && staleIdle.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                disabled={archivingStale}
                data-collab-hub-archive-stale=""
                onClick={() => void archiveStaleRooms()}
              >
                <ArchiveIcon />
                {uiText("Archive {count} idle (7d+)", { count: staleIdle.length })}
              </Button>
            ) : null}
          </div>

          <ToggleGroup
            aria-label={uiText("Collaboration rooms")}
            value={[tab]}
            onValueChange={(values) => {
              const next = values[0];
              if (next !== undefined) setTab(next as RoomsHubTab);
            }}
          >
            {(
              [
                ["active", uiText("Active"), activeCount],
                ["attention", uiText("Running & attention"), attentionOrRunningCount],
                ["pinned", uiText("Pinned"), pinnedCount],
                ["archived", uiText("Archived"), archivedCount],
              ] as const
            ).map(([key, label, count]) => (
              <Toggle key={key} value={key} data-collab-hub-tab={key}>
                <span>{label}</span>
                <span className="text-muted-foreground tabular-nums">{count}</span>
              </Toggle>
            ))}
          </ToggleGroup>

          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed py-12 text-center">
              <p className="text-muted-foreground text-sm">
                {query.trim() !== ""
                  ? uiText("No collaboration rooms match your search.")
                  : tab === "archived"
                    ? uiText("No archived collaboration rooms.")
                    : tab === "pinned"
                      ? uiText("No pinned collaboration rooms yet.")
                      : tab === "attention"
                        ? uiText("No rooms are currently running or waiting for you.")
                        : uiText("No collaboration rooms yet.")}
              </p>
              {tab === "active" && query.trim() === "" ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <PlusIcon />
                  {uiText("New collaboration room")}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filtered.map((room) => (
                <RoomHubCard
                  key={room.id}
                  environmentId={environmentId}
                  room={room}
                  projectTitle={projectTitlesById.get(room.projectId)}
                  needsApproval={approvalRoomIds.has(room.id)}
                  needsQuestion={questionRoomIds.has(room.id)}
                  providerEntries={providerEntries}
                  instanceByThreadKey={instanceByThreadKey}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <NewCollabRoomDialog
        open={creating}
        environmentId={environmentId}
        onOpenChange={setCreating}
      />
    </SidebarInset>
  );
}
