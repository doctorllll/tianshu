import { stripDisplayedPlanMarkdown, proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { msg } from "gt-react";

import { m, type MessageResolver } from "./i18n/messages";

export function buildCollapsedProposedPlanPreviewMarkdown(
  planMarkdown: string,
  options?: {
    maxLines?: number;
  },
  resolve: MessageResolver = m,
): string {
  const maxLines = options?.maxLines ?? 8;
  const lines = stripDisplayedPlanMarkdown(planMarkdown)
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.trimEnd());
  const previewLines: string[] = [];
  let visibleLineCount = 0;
  let hasMoreContent = false;

  for (const line of lines) {
    const isVisibleLine = line.trim().length > 0;
    if (isVisibleLine && visibleLineCount >= maxLines) {
      hasMoreContent = true;
      break;
    }
    previewLines.push(line);
    if (isVisibleLine) {
      visibleLineCount += 1;
    }
  }

  while (previewLines.length > 0 && previewLines.at(-1)?.trim().length === 0) {
    previewLines.pop();
  }

  if (previewLines.length === 0) {
    return proposedPlanTitle(planMarkdown) ?? resolve(msg("Plan preview unavailable."));
  }

  if (hasMoreContent) {
    previewLines.push("", "...");
  }

  return previewLines.join("\n");
}

function sanitizePlanFileSegment(input: string): string {
  const sanitized = input
    .toLowerCase()
    .replace(/[`'".,!?()[\]{}]+/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized.length > 0 ? sanitized : "plan";
}

export const PLAN_IMPLEMENTATION_PROMPT_PREFIX = "PLEASE IMPLEMENT THIS PLAN:\n";

export function buildProposedPlanMarkdownFilename(planMarkdown: string): string {
  const title = proposedPlanTitle(planMarkdown);
  return `${sanitizePlanFileSegment(title ?? "plan")}.md`;
}

export function normalizePlanMarkdownForExport(planMarkdown: string): string {
  return `${planMarkdown.trimEnd()}\n`;
}

export function downloadPlanAsTextFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

/** The turn items a plan can be read from: only the fields this reads. */
interface PlanSourceItem {
  readonly item: {
    readonly type: string;
    readonly text?: string;
    readonly markdown?: string;
    readonly streaming?: boolean;
  };
}

/**
 * The plan to implement: after the user's last message, the latest proposed plan, else the last
 * finished assistant message (an agent with no plan mode of its own just answers). Null while the
 * reply is still streaming or there is none.
 */
export function latestImplementablePlan(items: ReadonlyArray<PlanSourceItem>): string | null {
  const lastUser = items.findLastIndex((entry) => entry.item.type === "user_message");
  const after = items.slice(lastUser + 1);
  const plan = after.findLast((entry) => entry.item.type === "proposed_plan");
  if (plan !== undefined) {
    const markdown = plan.item.markdown?.trim() ?? "";
    return markdown === "" || plan.item.streaming === true ? null : markdown;
  }
  const reply = after.findLast((entry) => entry.item.type === "assistant_message");
  if (reply === undefined || reply.item.streaming === true) return null;
  const text = reply.item.text?.trim() ?? "";
  return text === "" ? null : text;
}
