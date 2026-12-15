import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type CollabRoom, type EnvironmentId, type ServerProvider } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowUpRightIcon,
  CheckIcon,
  MessageSquareIcon,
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
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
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
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";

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

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

function RoomHubCard(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  projectTitle: string | undefined;
  needsApproval: boolean;
  needsQuestion: boolean;
  providers: ReadonlyArray<ServerProvider>;
  instanceByThreadKey: ReadonlyMap<string, string>;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const update = useAtomCommand(collabRooms.update, { reportFailure: false });
  const stop = useAtomCommand(collabRooms.stop, { reportFailure: false });
  const remove = useAtomCommand(collabRooms.remove, { reportFailure: false });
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

  const openRoom = () => void navigate({ to: "/rooms/$roomId", params: { roomId: room.id } });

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
        "flex flex-col gap-2.5 rounded-xl border p-3.5 transition-colors",
        needsAttention
          ? "border-warning/60 bg-warning-surface/20"
          : running
            ? "border-primary/45 bg-card/70"
            : "border-border bg-card/40 hover:border-border/90",
      )}
      data-collab-hub-card={room.id}
    >
      <div className="flex flex-wrap items-center gap-2">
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

        {editingTitle !== null ? (
          <div className="flex min-w-40 flex-1 items-center gap-1">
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
            className="hover:text-primary min-w-0 flex-1 truncate text-left text-sm font-medium"
            onClick={openRoom}
          >
            {room.title}
          </button>
        )}

        {props.projectTitle !== undefined ? (
          <span className="bg-muted text-muted-foreground max-w-44 shrink-0 truncate rounded px-1.5 py-0.5 text-2xs">
            {props.projectTitle}
          </span>
        ) : null}

        {relativeTime !== "" ? (
          <span className="text-muted-foreground shrink-0 text-2xs tabular-nums">
            {relativeTime}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {room.members.map((member) => {
            const key = scopedThreadKey(scopeThreadRef(props.environmentId, member.threadId));
            const instanceId = props.instanceByThreadKey.get(key);
            const provider = props.providers.find((item) => item.instanceId === instanceId);
            return (
              <span
                key={member.threadId}
                className="bg-background/80 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs"
              >
                {provider !== undefined ? (
                  <ProviderInstanceIcon
                    driverKind={provider.driver}
                    displayName={provider.displayName ?? provider.instanceId}
                    size="compact"
                  />
                ) : null}
                <span>@{member.name}</span>
              </span>
            );
          })}
        </div>
        <span className="text-muted-foreground ml-auto flex items-center gap-2 text-2xs tabular-nums">
          <span className="inline-flex items-center gap-1">
            <MessageSquareIcon className="size-3" />
            {uiText("{count} messages", { count: room.messages.length })}
          </span>
          <span>
            {uiText("{hops}/{maxHops} turns", { hops: room.hops, maxHops: room.maxHops })}
          </span>
        </span>
      </div>

      <p className="text-muted-foreground line-clamp-2 text-xs">
        {excerpt === null
          ? uiText("No messages yet.")
          : `${excerpt.author === "user" ? uiText("You") : (excerpt.name ?? "")}: ${excerpt.text}`}
      </p>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <Button size="xs" variant="secondary" onClick={openRoom}>
          <ArrowUpRightIcon />
          {uiText("Open")}
        </Button>
        {!archived ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              void update({
                environmentId: props.environmentId,
                input: { roomId: room.id, pinned: !pinned },
              })
            }
          >
            {pinned ? <PinOffIcon /> : <PinIcon />}
            {pinned ? uiText("Unpin room") : uiText("Pin room")}
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" onClick={() => setEditingTitle(room.title)}>
          <PencilIcon />
          {uiText("Rename")}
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
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void update({
              environmentId: props.environmentId,
              input: { roomId: room.id, archived: !archived },
            })
          }
        >
          {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
          {archived ? uiText("Restore room") : uiText("Archive room")}
        </Button>
        <Button
          size="xs"
          variant={confirmRemove ? "destructive" : "ghost"}
          className="ml-auto"
          onClick={() => {
            if (!confirmRemove) return setConfirmRemove(true);
            void remove({ environmentId: props.environmentId, input: { roomId: room.id } });
          }}
          onBlur={() => setConfirmRemove(false)}
        >
          <Trash2Icon />
          {confirmRemove ? uiText("Confirm remove?") : uiText("Remove")}
        </Button>
      </div>
    </article>
  );
}

/** Dedicated management hub for searching, filtering, pinning, archiving, and pruning rooms. */
export function CollabRoomsHubPage() {
  const uiText = useUiText();
  const environmentId = usePrimaryEnvironmentId();
  const rooms = useCollabRooms(environmentId);
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const providerMap = useEnvironmentProviders();
  const update = useAtomCommand(collabRooms.update, { reportFailure: false });

  const [tab, setTab] = useState<RoomsHubTab>("active");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [archivingStale, setArchivingStale] = useState(false);

  if (environmentId === null) return null;

  const providers = providerMap.get(environmentId) ?? NO_PROVIDERS;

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
      .map((project) => [project.id, project.title] as const),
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
    await Promise.all(
      staleIdle.map((room) =>
        update({ environmentId, input: { roomId: room.id, archived: true } }),
      ),
    ).finally(() => {
      setArchivingStale(false);
    });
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

          <div className="flex flex-wrap items-center gap-1.5" role="tablist">
            {(
              [
                ["active", uiText("Active"), activeCount],
                ["attention", uiText("Running & attention"), attentionOrRunningCount],
                ["pinned", uiText("Pinned"), pinnedCount],
                ["archived", uiText("Archived"), archivedCount],
              ] as const
            ).map(([key, label, count]) => (
              <Button
                key={key}
                size="xs"
                role="tab"
                aria-selected={tab === key}
                variant={tab === key ? "secondary" : "ghost"}
                data-collab-hub-tab={key}
                onClick={() => setTab(key)}
              >
                <span>{label}</span>
                <span className="bg-background/70 text-muted-foreground rounded-full px-1.5 text-2xs tabular-nums">
                  {count}
                </span>
              </Button>
            ))}
          </div>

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
                  providers={providers}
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
