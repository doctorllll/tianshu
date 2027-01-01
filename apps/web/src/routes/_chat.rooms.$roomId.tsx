import { createFileRoute } from "@tanstack/react-router";
import { roomSearch } from "../components/rooms/roomRoute";

import { CollabRoomPage } from "../components/rooms/CollabRoomPage";

export const Route = createFileRoute("/_chat/rooms/$roomId")({
  validateSearch: roomSearch,
  component: CollabRoomPage,
});
