import { createFileRoute } from "@tanstack/react-router";

import { CollabRoomPage } from "../components/rooms/CollabRoomPage";

export const Route = createFileRoute("/_chat/rooms/$roomId")({
  component: CollabRoomPage,
});
