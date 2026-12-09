import { createFileRoute } from "@tanstack/react-router";

import { CollabRoomsHubPage } from "../components/rooms/CollabRoomsHubPage";

export const Route = createFileRoute("/_chat/rooms/")({
  component: CollabRoomsHubPage,
});
