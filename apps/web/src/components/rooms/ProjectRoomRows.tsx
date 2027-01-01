import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ChevronRightIcon,
  MessagesSquareIcon,
  PinIcon,
  CornerDownRightIcon,
} from "lucide-react";
import { useState } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "~/state/environments";
import { subtaskThreadKey } from "~/sidebarSubtasks";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useSidebar } from "../ui/sidebar";
import { isRoomArchived, isRoomPinned, roomLastActivityIso } from "./collabRoomManagement";
import type { SidebarRoom } from "./sidebarRoomIndex";

const button =
  "flex min-w-0 items-center gap-1.5 rounded-md text-left text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-sidebar-row-active";

export function ProjectRoomRows({ entries }: { entries: readonly SidebarRoom[] }) {
  const text = useUiText();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const primary = usePrimaryEnvironmentId();
  const machines = useEnvironmentIdentities();
  const currentRoom = useParams({ strict: false, select: (params) => params.roomId });
  const machine =
    useSearch({ strict: false, select: (search) => search.roomEnvironmentId }) ?? primary;
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [openChildren, setOpenChildren] = useState<ReadonlySet<string>>(() => new Set());
  const current = (entry: SidebarRoom) =>
    currentRoom === entry.room.id && machine === entry.environmentId;
  const active = entries
    .filter(({ room }) => !isRoomArchived(room))
    .toSorted(
      (a, b) =>
        Number(b.needsAttention) - Number(a.needsAttention) ||
        Number(b.room.status === "running") - Number(a.room.status === "running") ||
        Number(isRoomPinned(b.room)) - Number(isRoomPinned(a.room)) ||
        roomLastActivityIso(b.room).localeCompare(roomLastActivityIso(a.room)),
    );
  const archived = entries
    .filter(({ room }) => isRoomArchived(room))
    .toSorted((a, b) => (b.room.archivedAt ?? "").localeCompare(a.room.archivedAt ?? ""));
  const showArchive = expanded ?? archived.some(current);
  const renderRoom = (entry: SidebarRoom) => {
    const { room, environmentId, children, needsAttention } = entry;
    const key = JSON.stringify([environmentId, room.id]);
    const isArchived = isRoomArchived(room);
    const label =
      machines.length > 1 || environmentId !== primary
        ? (machines.find((m) => m.environmentId === environmentId)?.label ?? environmentId)
        : null;
    const details = [
      text("Rooms"),
      label,
      isArchived ? text("Archived") : null,
      needsAttention ? text("Needs you") : room.status === "running" ? text("In progress") : null,
      text("{count} messages", { count: room.messages.length }),
    ]
      .filter(Boolean)
      .join(" · ");
    const Icon = isArchived ? ArchiveIcon : isRoomPinned(room) ? PinIcon : MessagesSquareIcon;
    return (
      <div key={key} data-project-room={room.id}>
        <div data-project-room-row="" className="flex min-w-0 items-center gap-0.5">
          <button
            type="button"
            className={cn(button, "flex-1 py-1.5 pr-1 pl-2")}
            data-project-room-open=""
            aria-current={current(entry) ? "page" : undefined}
            aria-label={room.title + " " + details}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({
                to: "/rooms/$roomId",
                params: { roomId: room.id },
                search: { roomEnvironmentId: environmentId },
              });
            }}
          >
            <Icon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0",
                needsAttention
                  ? "text-warning-foreground"
                  : room.status === "running"
                    ? "text-info-foreground"
                    : "",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ui-body leading-4.5 text-sidebar-foreground">
                {room.title}
              </span>
              <span className="block truncate font-normal">{details}</span>
            </span>
          </button>
          {children.length ? (
            <button
              type="button"
              className={cn(button, "h-8 shrink-0 gap-0.5 px-1")}
              aria-label={text("{count}{title}’s subtasks", {
                count: children.length,
                title: room.title,
              })}

              aria-expanded={openChildren.has(key)}
              data-project-room-subtasks={room.id}
              onClick={() =>
                setOpenChildren((previous) => {
                  const next = new Set(previous);
                  if (!next.delete(key)) next.add(key);
                  return next;
                })
              }
            >
              {children.length}
              <ChevronRightIcon
                aria-hidden
                className={cn("size-3", openChildren.has(key) && "rotate-90")}
              />
            </button>
          ) : null}
        </div>
        {openChildren.has(key)
          ? children.map((child) => (
              <button
                type="button"
                key={subtaskThreadKey(child)}
                data-project-room-child={child.id}
                className={cn(button, "h-7 w-full pr-2 pl-5")}
                aria-label={child.title}
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(scopeThreadRef(child.environmentId, child.id)),
                  });
                }}
              >
                <CornerDownRightIcon aria-hidden className="size-3 shrink-0" />
                <span className="truncate">
                  {child.environmentId !== environmentId
                    ? (machines.find((m) => m.environmentId === child.environmentId)?.label ??
                        child.environmentId) + " · "
                    : ""}
                  {child.title || text("Untitled thread")}
                </span>
              </button>
            ))
          : null}
      </div>
    );
  };
  return (
    <div className="min-w-0" data-thread-selection-safe="" data-project-rooms="">
      {active.map(renderRoom)}
      {archived.length > 1 ? (
        <button
          type="button"
          className={cn(button, "h-7 w-full px-2")}
          data-project-room-archive=""
          aria-expanded={showArchive}
          onClick={() => setExpanded(!showArchive)}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3 shrink-0", showArchive && "rotate-90")}
          />
          {text("Rooms")} · {text("Archived")} ({archived.length})
        </button>
      ) : null}
      {archived.length === 1 || showArchive ? archived.map(renderRoom) : null}
    </div>
  );
}

/** Layouts without project folders still offer one project-scoped list, independent of providers. */
export function ProjectRoomGroups({
  groups,
  byProject,
}: {
  groups: readonly { projectKey: string; displayName: string }[];
  byProject: ReadonlyMap<string, readonly SidebarRoom[]>;
}) {
  const text = useUiText();
  if (byProject.size === 0) return null;
  return (
    <div data-project-room-groups="">
      {groups.map(({ projectKey, displayName }) => {
        const entries = byProject.get(projectKey);
        if (!entries?.length) return null;
        return (
          <details key={projectKey} open={entries.some(({ room }) => !isRoomArchived(room))}>
            <summary className="cursor-pointer truncate rounded px-2 py-1 text-xs font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover">
              {displayName} · {text("Rooms")} ({entries.length})
            </summary>
            <ProjectRoomRows entries={entries} />
          </details>
        );
      })}
    </div>
  );
}
