import { createFileRoute } from "@tanstack/react-router";

import { LearningHubPage } from "../components/vibe-learning/LearningHubPage";

export interface LearningRouteSearch {
  readonly node?: string;
}

export const Route = createFileRoute("/_chat/learning")({
  validateSearch: (search: Record<string, unknown>): LearningRouteSearch =>
    typeof search.node === "string" && search.node.trim().length > 0
      ? { node: search.node.trim() }
      : {},
  component: LearningHubPage,
});
