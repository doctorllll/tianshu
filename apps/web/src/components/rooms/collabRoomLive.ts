import type { OrchestrationV2ThreadProjection, OrchestrationV2TurnItem } from "@t3tools/contracts";

export interface ActiveMemberProgress {
  readonly streamingText: string | null;
  readonly activeToolTitle: string | null;
  readonly completedToolCount: number;
}

const EMPTY_PROGRESS: ActiveMemberProgress = {
  streamingText: null,
  activeToolTitle: null,
  completedToolCount: 0,
};

const ACTIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

const WORK_ITEM_TYPES = new Set<OrchestrationV2TurnItem["type"]>([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
  "proposed_plan",
  "todo_list",
  "compaction",
]);

function clampLabel(text: string): string {
  const firstLine = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return firstLine.length > 64 ? `${firstLine.slice(0, 61)}...` : firstLine;
}

function workItemLabel(item: OrchestrationV2TurnItem): string | null {
  if (typeof item.title === "string" && item.title.trim() !== "") {
    return clampLabel(item.title);
  }
  switch (item.type) {
    case "dynamic_tool":
      return item.toolName ? clampLabel(item.toolName) : null;
    case "file_change":
      return clampLabel(item.fileName);
    case "command_execution":
      return item.input.trim() !== "" ? clampLabel(item.input) : null;
    case "file_search":
      return item.pattern ? clampLabel(item.pattern) : null;
    case "web_search":
      return item.patterns?.[0] ? clampLabel(item.patterns[0]) : null;
    default:
      return null;
  }
}

export type ActiveMemberProgressSource = Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "messages" | "turnItems"
>;

/**
 * Extracts the active turn's live streaming reply and running/completed tool summary for the
 * collaboration room speaker bubble, following any restart-continuation chain from `messageId`.
 */
export function extractActiveMemberProgress(
  projection: ActiveMemberProgressSource | null,
  messageId: string,
): ActiveMemberProgress {
  if (projection === null) return EMPTY_PROGRESS;

  const rootRun = projection.runs.find((candidate) => candidate.userMessageId === messageId);
  let targetRun = rootRun;
  if (targetRun !== undefined) {
    for (let hops = 0; hops < projection.runs.length; hops++) {
      const next = projection.runs.find(
        (candidate) => candidate.restartContinuationOfRunId === targetRun?.id,
      );
      if (next === undefined) break;
      targetRun = next;
    }
  } else {
    targetRun = projection.runs
      .filter((candidate) => ACTIVE_RUN_STATUSES.has(candidate.status))
      .toSorted((left, right) => right.ordinal - left.ordinal)[0];
  }

  if (targetRun === undefined) return EMPTY_PROGRESS;

  const latestReply = projection.messages
    .filter(
      (message) =>
        message.role === "assistant" &&
        message.runId === targetRun.id &&
        message.text.trim() !== "",
    )
    .at(-1);

  const runWorkItems = projection.turnItems
    .filter((item) => item.runId === targetRun.id && WORK_ITEM_TYPES.has(item.type))
    .toSorted((left, right) => left.ordinal - right.ordinal);

  let completedToolCount = 0;
  let activeToolTitle: string | null = null;
  for (const item of runWorkItems) {
    if (item.status === "completed") {
      completedToolCount += 1;
    } else if (item.status === "running" || item.status === "waiting") {
      activeToolTitle = workItemLabel(item) ?? activeToolTitle;
    }
  }

  return {
    streamingText: latestReply?.text ?? null,
    activeToolTitle,
    completedToolCount,
  };
}
