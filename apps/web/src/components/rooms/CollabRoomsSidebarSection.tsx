import { useNavigate, useRouterState } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { useCollabRooms } from "~/state/collabRooms";
import { usePrimaryEnvironmentId } from "~/state/environments";

import { NewCollabRoomDialog } from "./NewCollabRoomDialog";

const SHOWN_ROOMS = 6;

/** The rooms of agents that talk as equals, newest first, and the way to open one. */
export function CollabRoomsSidebarSection() {
  const uiText = useUiText();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const rooms = useCollabRooms(environmentId);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [opening, setOpening] = useState(false);
  if (environmentId === null) return null;
  return (
    <div className="flex flex-col gap-0.5 px-2 pt-1" data-collab-rooms-section="">
      <div className="text-muted-foreground flex items-center justify-between ps-1.5 pe-0.5 text-xs">
        <span>{uiText("Rooms")}</span>
        <button
          type="button"
          className="hover:bg-accent hover:text-foreground rounded p-1"
          aria-label={uiText("New collaboration room")}
          data-collab-rooms-new=""
          onClick={() => setOpening(true)}
        >
          <PlusIcon className="size-3.5" />
        </button>
      </div>
      {rooms.slice(0, SHOWN_ROOMS).map((room) => (
        <button
          key={room.id}
          type="button"
          className={`hover:bg-accent flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm ${
            pathname === `/rooms/${room.id}` ? "bg-accent" : ""
          }`}
          data-collab-rooms-item={room.id}
          data-state={room.status}
          onClick={() => void navigate({ to: "/rooms/$roomId", params: { roomId: room.id } })}
        >
          <span
            className={`size-1.5 shrink-0 rounded-full ${
              room.status === "running" ? "bg-primary animate-pulse" : "bg-muted-foreground/40"
            }`}
          />
          <span className="truncate">{room.title}</span>
        </button>
      ))}
      <NewCollabRoomDialog open={opening} environmentId={environmentId} onOpenChange={setOpening} />
    </div>
  );
}
