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

import {
  SIDEBAR_CAP_CLASS,
  SIDEBAR_ROW_CLASS,
  SIDEBAR_ROW_DETAIL_ACTIVE_CLASS,
  SIDEBAR_ROW_DETAIL_CLASS,
  SIDEBAR_ROW_DETAIL_WARNING_CLASS,
  SIDEBAR_ROW_TIME_CLASS,
  SIDEBAR_ROW_TITLE_CLASS,
  SIDEBAR_ROW_TITLE_TEXT_CLASS,
  sidebarCountClass,
} from "../sidebar/sectionRows";
import { activeTurnsOf } from "./collabRoomLive";
import {
  isRoomPinned,
  roomLastActivityIso,
  selectSidebarRooms,
  formatRoomRelativeTime,
} from "./collabRoomManagement";
import { NewCollabRoomDialog } from "./NewCollabRoomDialog";
import { projectDisplayTitle } from "./projectDisplayTitle";
import { useRoomCommand } from "./useRoomCommand";

const SHOWN_ROOMS = 5;
const SIDEBAR_ROOMS_EXPANDED_KEY = "tianshu.collabRooms.sidebarExpanded.v1";

// Hovering, focusing or opening a row's actions swaps them for the time in place; nothing moves.
const ROW_ACTIONS_SHOWN_CLASS =
  "group-hover/room-row:opacity-100 group-has-[:focus-visible]/room-row:opacity-100 group-has-[[aria-expanded=true]]/room-row:opacity-100 focus-visible:opacity-100";
const ROW_TIME_HIDDEN_CLASS =
  "group-hover/room-row:opacity-0 group-has-[:focus-visible]/room-row:opacity-0 group-has-[[aria-expanded=true]]/room-row:opacity-0";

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
  const update = useRoomCommand(collabRooms.update);
  const remove = useRoomCommand(collabRooms.remove);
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
      .map((project) => [project.id, projectDisplayTitle(project, uiText)] as const),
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
    return projectTitle ?? "";
  };
  // The counts live in the tooltip: on the row they could only truncate.
  const roomMeta = (room: CollabRoom) =>
    [
      uiText("{count} members", { count: room.members.length }),
      room.messages.length > 0 ? uiText("{count} messages", { count: room.messages.length }) : null,
    ]
      .filter((part): part is string => Boolean(part))
      .join(" · ");

  return (
    <div className="flex flex-col" data-collab-rooms-section="">
      <div className={SIDEBAR_CAP_CLASS} data-sidebar-cap="">
        <button
          type="button"
          className="hover:text-sidebar-foreground flex min-w-0 flex-1 items-center gap-1.5 rounded outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          aria-expanded={expanded}
          data-collab-rooms-toggle=""
          onClick={() => setExpanded((current) => !current)}
        >
          <span className="truncate">{uiText("Rooms")}</span>
          <span className="ml-auto flex items-center gap-1">
            {selection.totalActiveCount > 0 ? (
              <span className={sidebarCountClass("neutral")}>{selection.totalActiveCount}</span>
            ) : null}
            {selection.attentionCount > 0 ? (
              <span
                className={sidebarCountClass("warning")}
                aria-label={uiText("{count} needs attention", { count: selection.attentionCount })}
              >
                {selection.attentionCount}
              </span>
            ) : !expanded && selection.runningCount > 0 ? (
              <span className="bg-primary size-1.5 shrink-0 animate-pulse rounded-full" />
            ) : null}
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3 shrink-0 transition-transform", expanded ? "rotate-90" : "")}
            />
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={cn(
                    "hover:bg-sidebar-row-hover hover:text-sidebar-foreground rounded p-1",
                    pathname === "/rooms" ? "bg-sidebar-row-active text-sidebar-foreground" : "",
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
                  className="hover:bg-sidebar-row-hover hover:text-sidebar-foreground rounded p-1"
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
              <Tooltip key={room.id}>
                <TooltipTrigger
                  render={
                    <div
                      className={cn(
                        "group/room-row relative rounded-lg",
                        isActiveRoute ? "bg-sidebar-row-active" : "",
                      )}
                    />
                  }
                >
                  <span
                    aria-hidden
                    className="absolute top-2.5 left-1.75 flex size-2.5 items-center justify-center"
                  >
                    {needsAttention ? (
                      <span className="bg-warning size-1.5 animate-pulse rounded-full" />
                    ) : running ? (
                      <span className="bg-info size-1.5 animate-pulse rounded-full" />
                    ) : pinned ? (
                      <PinIcon className="text-primary/80 size-2.5" />
                    ) : (
                      <span className="bg-muted-foreground/40 size-1.5 rounded-full" />
                    )}
                  </span>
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
                    className={cn(SIDEBAR_ROW_CLASS, "group-hover/room-row:bg-sidebar-row-hover")}
                    data-collab-rooms-item={room.id}
                    data-state={needsAttention ? "attention" : room.status}
                    onClick={() =>
                      void navigate({
                        to: "/rooms/$roomId",
                        params: { roomId: room.id },
                        search: { roomEnvironmentId: environmentId },
                      })
                    }
                  >
                    <span className={SIDEBAR_ROW_TITLE_CLASS}>
                      <span className={SIDEBAR_ROW_TITLE_TEXT_CLASS}>{room.title}</span>
                      {time !== "" ? (
                        <span className={cn(SIDEBAR_ROW_TIME_CLASS, ROW_TIME_HIDDEN_CLASS)}>
                          {time}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={
                        needsAttention
                          ? SIDEBAR_ROW_DETAIL_WARNING_CLASS
                          : running
                            ? SIDEBAR_ROW_DETAIL_ACTIVE_CLASS
                            : SIDEBAR_ROW_DETAIL_CLASS
                      }
                    >
                      {secondaryLine(room, needsAttention)}
                    </span>
                  </button>
                  <Menu>
                    <MenuTrigger
                      render={
                        <button
                          type="button"
                          aria-label={uiText("More actions")}
                          data-collab-room-row-actions={room.id}
                          className={cn(
                            "text-sidebar-muted-foreground hover:bg-sidebar-row-active hover:text-sidebar-foreground absolute top-1/2 right-1.5 z-10 -translate-y-1/2 rounded p-0.5 opacity-0 transition-opacity",
                            ROW_ACTIONS_SHOWN_CLASS,
                          )}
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
                </TooltipTrigger>
                <TooltipPopup side="right">
                  {room.title}
                  <br />
                  {roomMeta(room)}
                </TooltipPopup>
              </Tooltip>
            );
          })}
          {selection.hiddenActiveCount > 0 || selection.archivedCount > 0 ? (
            <button
              type="button"
              className={cn(
                SIDEBAR_ROW_CLASS,
                "text-sidebar-muted-foreground hover:text-sidebar-foreground flex h-7.5 items-center justify-between py-0 text-xs",
              )}
              data-collab-rooms-view-all=""
              onClick={() => void navigate({ to: "/rooms" })}
            >
              <span>
                {selection.hiddenActiveCount > 0
                  ? uiText("+{count} more rooms", { count: selection.hiddenActiveCount })
                  : uiText("All rooms ({count} archived)", { count: selection.archivedCount })}
              </span>
              <span>{uiText("Manage")}</span>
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
