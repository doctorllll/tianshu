import { createFileRoute } from "@tanstack/react-router";
import { roomSearch } from "../components/rooms/roomRoute";

import { CollabRoomsHubPage } from "../components/rooms/CollabRoomsHubPage";

export const Route = createFileRoute("/_chat/rooms/")({
  validateSearch: roomSearch,
  component: CollabRoomsHubPage,
});
