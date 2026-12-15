import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type CollabRoom } from "@t3tools/contracts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  ArchiveIcon,
  ChevronRightIcon,
  LayoutGridIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import {
  ROOM_MENTION_DRAG_TYPE,
  buildRoomLink,
  encodeRoomMentionId,
} from "~/dailyNotes/thread-mention";
import { collabRooms, useCollabRooms } from "~/state/collabRooms";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";

import { activeTurnsOf } from "./collabRoomLive";
import {
  isRoomPinned,
  roomLastActivityIso,
  selectSidebarRooms,
  formatRoomRelativeTime,
} from "./collabRoomManagement";
import { NewCollabRoomDialog } from "./NewCollabRoomDialog";

const SHOWN_ROOMS = 5;
const SIDEBAR_ROOMS_EXPANDED_KEY = "tianshu.collabRooms.sidebarExpanded.v1";

/**
 * Prioritized, collapsible list of active collaboration rooms in the sidebar, with quick
 * pin/archive/remove actions and direct entry to the `/rooms` management hub.
 */
export function CollabRoomsSidebarSection() {
  const uiText = useUiText();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const rooms = useCollabRooms(environmentId);
  const shells = useQuietThreadShells();
  const projects = useProjects();
  const update = useAtomCommand(collabRooms.update, { reportFailure: false });
  const remove = useAtomCommand(collabRooms.remove, { reportFailure: false });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [expanded, setExpanded] = useLocalStorage(SIDEBAR_ROOMS_EXPANDED_KEY, true, Schema.Boolean);
  const [opening, setOpening] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<CollabRoom | null>(null);
  if (environmentId === null) return null;

  const attentionKeys = new Set(
    shells
      .filter((shell) => shell.hasPendingApprovals || shell.hasPendingUserInput)
      .map((shell) => scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id))),
  );
  const attentionIds = new Set(
    rooms
      .filter((room) =>
        room.members.some((member) =>
          attentionKeys.has(scopedThreadKey(scopeThreadRef(environmentId, member.threadId))),
        ),
      )
      .map((room) => room.id),
  );
  const projectTitlesById = new Map(
    projects
      .filter((project) => project.environmentId === environmentId)
      .map((project) => [project.id, project.title] as const),
  );
  const activeRoomId = pathname.startsWith("/rooms/") ? pathname.slice("/rooms/".length) : null;
  const selection = selectSidebarRooms(rooms, {
    attentionIds,
    activeRoomId,
    limit: SHOWN_ROOMS,
  });

  const secondaryLine = (room: CollabRoom, needsAttention: boolean): string => {
    const projectTitle = projectTitlesById.get(room.projectId);
    if (needsAttention) {
      return projectTitle ? `${uiText("Needs you")} · ${projectTitle}` : uiText("Needs you");
    }
    if (room.status === "running") {
      const turns = activeTurnsOf(room);
      const who =
        turns.length > 1
          ? uiText("{count} working", { count: turns.length })
          : uiText("{name} working", { name: turns[0]?.member ?? "" });
      return projectTitle ? `${who} · ${projectTitle}` : who;
    }
    const parts = [
      projectTitle,
      uiText("{count} members", { count: room.members.length }),
      room.messages.length > 0 ? uiText("{count} messages", { count: room.messages.length }) : null,
    ].filter((part): part is string => Boolean(part));
    return parts.join(" · ");
  };

  return (
    <div className="flex flex-col gap-0.5 px-2 pt-1" data-collab-rooms-section="">
      <div className="text-muted-foreground flex items-center justify-between gap-1 ps-1 pe-0.5 text-xs">
        <button
          type="button"
          className="hover:text-foreground flex min-w-0 flex-1 items-center gap-1 rounded py-0.5 text-left"
          aria-expanded={expanded}
          data-collab-rooms-toggle=""
          onClick={() => setExpanded((current) => !current)}
        >
          <ChevronRightIcon
            className={cn("size-3 shrink-0 transition-transform", expanded ? "rotate-90" : "")}
          />
          <span className="truncate font-medium">{uiText("Rooms")}</span>
          {selection.totalActiveCount > 0 ? (
            <span className="bg-muted text-muted-foreground rounded-full px-1.5 text-2xs tabular-nums">
              {selection.totalActiveCount}
            </span>
          ) : null}
          {selection.attentionCount > 0 ? (
            <span
              className="bg-warning-surface text-warning-foreground rounded-full px-1.5 text-2xs font-medium tabular-nums"
              aria-label={uiText("{count} needs attention", { count: selection.attentionCount })}
            >
              {selection.attentionCount}
            </span>
          ) : !expanded && selection.runningCount > 0 ? (
            <span className="bg-primary size-1.5 shrink-0 animate-pulse rounded-full" />
          ) : null}
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={cn(
                    "hover:bg-accent hover:text-foreground rounded p-1",
                    pathname === "/rooms" ? "bg-accent text-foreground" : "",
                  )}
                  aria-label={uiText("All collaboration rooms")}
                  data-collab-rooms-manage=""
                  onClick={() => void navigate({ to: "/rooms" })}
                />
              }
            >
              <LayoutGridIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{uiText("All collaboration rooms")}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="hover:bg-accent hover:text-foreground rounded p-1"
                  aria-label={uiText("New collaboration room")}
                  data-collab-rooms-new=""
                  onClick={() => setOpening(true)}
                />
              }
            >
              <PlusIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{uiText("New collaboration room")}</TooltipPopup>
          </Tooltip>
        </div>
      </div>

      {expanded ? (
        <>
          {selection.visible.map((room) => {
            const needsAttention = attentionIds.has(room.id);
            const running = room.status === "running";
            const pinned = isRoomPinned(room);
            const isActiveRoute = pathname === `/rooms/${room.id}`;
            const time = formatRoomRelativeTime(roomLastActivityIso(room), uiText);
            return (
              <div
                key={room.id}
                className={cn(
                  "group/room-row hover:bg-accent relative flex items-center gap-1 rounded-md px-1.5 py-1",
                  isActiveRoute ? "bg-accent" : "",
                )}
              >
                <button
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.stopPropagation();
                    const ref = { environmentId, roomId: room.id };
                    event.dataTransfer.setData(ROOM_MENTION_DRAG_TYPE, encodeRoomMentionId(ref));
                    event.dataTransfer.setData("text/plain", buildRoomLink(ref));
                    event.dataTransfer.effectAllowed = "copyMove";
                  }}
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                  data-collab-rooms-item={room.id}
                  data-state={needsAttention ? "attention" : room.status}
                  onClick={() =>
                    void navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })
                  }
                >
                  <span className="mt-1.5 flex size-2.5 shrink-0 items-center justify-center">
                    {needsAttention ? (
                      <span className="bg-warning size-1.5 animate-pulse rounded-full" />
                    ) : running ? (
                      <span className="bg-primary size-1.5 animate-pulse rounded-full" />
                    ) : pinned ? (
                      <PinIcon className="text-primary/80 size-2.5" />
                    ) : (
                      <span className="bg-muted-foreground/40 size-1.5 rounded-full" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-medium leading-tight">
                        {room.title}
                      </span>
                      {time !== "" ? (
                        <span className="text-muted-foreground shrink-0 text-2xs tabular-nums group-hover/room-row:hidden">
                          {time}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={cn(
                        "block truncate text-2xs leading-tight",
                        needsAttention
                          ? "text-warning-foreground font-medium"
                          : running
                            ? "text-primary"
                            : "text-muted-foreground",
                      )}
                    >
                      {secondaryLine(room, needsAttention)}
                    </span>
                  </span>
                </button>
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={uiText("More actions")}
                        data-collab-room-row-actions={room.id}
                        className="text-muted-foreground hover:bg-background/80 hover:text-foreground shrink-0 rounded p-0.5 opacity-0 transition-opacity group-hover/room-row:opacity-100 focus-visible:opacity-100"
                      />
                    }
                  >
                    <MoreHorizontalIcon className="size-3.5" />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem
                      onClick={() =>
                        void update({
                          environmentId,
                          input: { roomId: room.id, pinned: !pinned },
                        })
                      }
                    >
                      {pinned ? <PinOffIcon /> : <PinIcon />}
                      {pinned ? uiText("Unpin room") : uiText("Pin room")}
                    </MenuItem>
                    <MenuItem
                      onClick={() =>
                        void update({
                          environmentId,
                          input: { roomId: room.id, archived: true },
                        })
                      }
                    >
                      <ArchiveIcon />
                      {uiText("Archive room")}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem variant="destructive" onClick={() => setConfirmRemove(room)}>
                      <Trash2Icon />
                      {uiText("Remove this room")}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </div>
            );
          })}
          {selection.hiddenActiveCount > 0 || selection.archivedCount > 0 ? (
            <button
              type="button"
              className="text-muted-foreground hover:bg-accent hover:text-foreground flex items-center justify-between rounded-md px-2 py-1 text-2xs"
              data-collab-rooms-view-all=""
              onClick={() => void navigate({ to: "/rooms" })}
            >
              <span>
                {selection.hiddenActiveCount > 0
                  ? uiText("+{count} more rooms", { count: selection.hiddenActiveCount })
                  : uiText("All rooms ({count} archived)", { count: selection.archivedCount })}
              </span>
              <span className="text-foreground/70">{uiText("Manage")}</span>
            </button>
          ) : null}
        </>
      ) : null}

      <NewCollabRoomDialog open={opening} environmentId={environmentId} onOpenChange={setOpening} />
      <Dialog
        open={confirmRemove !== null}
        onOpenChange={(open) => !open && setConfirmRemove(null)}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{uiText("Remove this room")}</DialogTitle>
            <DialogDescription>
              {uiText("Remove? The sessions of the members stay.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRemove(null)}>
              {uiText("Cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const target = confirmRemove;
                setConfirmRemove(null);
                if (target === null) return;
                void remove({ environmentId, input: { roomId: target.id } }).then((result) => {
                  if (result._tag === "Success" && pathname === `/rooms/${target.id}`) {
                    void navigate({ to: "/rooms" });
                  }
                });
              }}
            >
              {uiText("Remove")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
