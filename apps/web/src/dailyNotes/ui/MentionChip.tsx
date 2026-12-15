/**
 * Adapted from LodyAI/Lody (Apache License 2.0): packages/components/src/components/today/today-session-mention.tsx.
 * Modified for Tianshu (Tailwind, thread status from the sidebar's signals).
 */
import { HandIcon, UsersIcon } from "lucide-react";
import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";

import { useTodayEditor } from "../editor/today-editor-context";
import { ROOM_MENTION_KIND, THREAD_MENTION_KIND } from "../thread-mention";
import {
  useRoomMentionDisplay,
  useThreadMentionDisplay,
  type RoomMentionStatus,
  type ThreadMentionStatus,
} from "./threadMentionState";

const RING = {
  cx: 6,
  cy: 6,
  r: 5,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
} as const;
const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const STATUS_SHAPES: Record<Exclude<ThreadMentionStatus, "waiting">, ReactNode> = {
  idle: <circle {...RING} strokeDasharray="2.2 1.8" />,
  running: (
    <>
      <circle {...RING} />
      <path d="M6 2.5 A3.5 3.5 0 0 1 6 9.5 Z" fill="currentColor" />
    </>
  ),
  // A ring like every other state, with a dot inside: a bare dot beside the bullet of a line
  // that starts with the mention reads as a second bullet.
  unread: (
    <>
      <circle {...RING} />
      <circle cx="6" cy="6" r="2.25" fill="currentColor" />
    </>
  ),
  later: (
    <>
      <circle {...RING} />
      <path d="M6 3.5 V6 L7.75 7.1" {...STROKE} />
    </>
  ),
  done: (
    <>
      <circle {...RING} />
      <path d="M3.9 6.1 L5.4 7.5 L8.1 4.7" {...STROKE} />
    </>
  ),
};

/**
 * One family of 12px status marks: the same circle, stroke and weight for every state, told apart
 * by fill and a small mark. Static on purpose: motion inside running text is noise.
 */
function StatusGlyph(props: { status: ThreadMentionStatus }) {
  const { status } = props;
  const className = cn("block text-info", status === "done" && "text-muted-foreground/60");
  if (status === "waiting") {
    return <HandIcon className={cn(className, "size-3")} strokeWidth={1.75} aria-hidden />;
  }
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className={className}>
      {STATUS_SHAPES[status]}
    </svg>
  );
}

// The chip spaces itself only from text that touches it: a space or punctuation beside it already
// separates it, so there its end padding overhangs (negative margin) instead of adding to a word
// space; text touching the start (CJK has no spaces) gets one word space of room.
const MENTION_CLASS =
  "inline select-none pe-1 ps-px [box-decoration-break:clone] [-webkit-box-decoration-break:clone]";

export type TodayMentionGaps = { before: boolean; after: boolean };
export const NO_MENTION_GAPS: TodayMentionGaps = { before: false, after: false };

/** Whether a mention needs its own gap from the character just before or after it. */
function needsGap(neighbour: string | undefined): boolean {
  return neighbour !== undefined && !/[\s\p{P}]/u.test(neighbour);
}

/**
 * Which sides of the mention at `index` of `text` need their own gap. Static rows and the editor
 * decide it from the same node text, so a row keeps its metrics when the editor mounts.
 */
export function todayMentionGaps(text: string, index: number): TodayMentionGaps {
  return { before: needsGap(text[index - 1]), after: needsGap(text[index + 1]) };
}

const gapClass = (gaps: TodayMentionGaps) => cn(gaps.before && "ms-1", !gaps.after && "-me-1");

/**
 * One thread mention: its status icon (a button opening the status menu) and its live title
 * (opens the thread). Static rows and the editor's decorators render this same component so
 * metrics match; its root carries `data-today-mention`, which caret geometry counts as one
 * character. Pointer presses never reach the row, so they never activate the editor.
 */
export function TodayMention(props: {
  mention: { kind: string; id: string };
  selected?: boolean;
  gaps: TodayMentionGaps;
}) {
  const uiText = useUiText();
  const { mention, selected = false, gaps } = props;
  if (mention.kind === ROOM_MENTION_KIND && mention.id) {
    return <RoomMention mentionId={mention.id} selected={selected} gaps={gaps} />;
  }
  if (mention.kind !== THREAD_MENTION_KIND || !mention.id) {
    return (
      <span
        className={cn(
          MENTION_CLASS,
          gapClass(gaps),
          "italic text-muted-foreground/60",
          selected && "bg-info/25",
        )}
        data-today-mention=""
        contentEditable={false}
      >
        {mention.kind ? uiText("Unsupported reference") : "?"}
      </span>
    );
  }
  return <ThreadMention mentionId={mention.id} selected={selected} gaps={gaps} />;
}

function RoomStatusGlyph(props: { status: RoomMentionStatus }) {
  const className = cn(
    "size-3",
    props.status === "waiting"
      ? "text-warning-foreground"
      : props.status === "running"
        ? "text-primary"
        : props.status === "archived"
          ? "text-muted-foreground/60"
          : "text-info",
  );
  return <UsersIcon className={className} strokeWidth={1.75} aria-hidden />;
}

function RoomMention(props: { mentionId: string; selected: boolean; gaps: TodayMentionGaps }) {
  const uiText = useUiText();
  const controller = useTodayEditor();
  const display = useRoomMentionDisplay(props.mentionId);
  const rootProps = {
    "data-today-mention": "",
    "data-today-room": props.mentionId,
    contentEditable: false,
    onPointerDown: (event: ReactPointerEvent) => event.stopPropagation(),
  } as const;
  if (display.state !== "ok") {
    return (
      <span
        className={cn(
          MENTION_CLASS,
          gapClass(props.gaps),
          "italic text-muted-foreground/60",
          props.selected && "bg-info/25",
        )}
        {...rootProps}
      >
        {display.state === "missing" ? uiText("Room deleted") : "…"}
      </span>
    );
  }
  const title = display.title || uiText("Untitled room");
  const statusLabel = {
    waiting: uiText("Waiting for you"),
    running: uiText("Running"),
    archived: uiText("Archived"),
    idle: uiText("Idle"),
  }[display.status];
  return (
    <span
      className={cn(MENTION_CLASS, gapClass(props.gaps), props.selected && "bg-info/25")}
      {...rootProps}
      data-today-status={display.status}
    >
      <span className="inline-flex h-5 w-3.5 items-center justify-center align-top me-0.5">
        <RoomStatusGlyph status={display.status} />
      </span>
      <span
        role="button"
        className={cn(
          "inline cursor-pointer text-info underline decoration-transparent underline-offset-4 hover:decoration-current",
          display.status === "archived" && "text-muted-foreground/60",
        )}
        aria-label={uiText("Room: {title}, {status}", { title, status: statusLabel })}
        tabIndex={-1}
        onClick={(event) => controller?.onOpenRoom?.(props.mentionId, event)}
      >
        {title}
      </span>
    </span>
  );
}

function ThreadMention(props: { mentionId: string; selected: boolean; gaps: TodayMentionGaps }) {
  const uiText = useUiText();
  const controller = useTodayEditor();
  const display = useThreadMentionDisplay(props.mentionId);
  const rootProps = {
    "data-today-mention": "",
    "data-today-thread": props.mentionId,
    contentEditable: false,
    onPointerDown: (event: ReactPointerEvent) => event.stopPropagation(),
  } as const;
  const pressedStatus = useRef(false);
  if (display.state !== "ok") {
    return (
      <span
        className={cn(
          MENTION_CLASS,
          gapClass(props.gaps),
          "italic text-muted-foreground/60",
          props.selected && "bg-info/25",
        )}
        {...rootProps}
      >
        {display.state === "missing" ? uiText("Thread deleted") : "…"}
      </span>
    );
  }
  const title = display.title || uiText("Untitled thread");
  const statusLabel = {
    waiting: uiText("Waiting for you"),
    running: uiText("Running"),
    later: uiText("Later"),
    done: uiText("Done"),
    unread: uiText("Unread"),
    idle: uiText("Idle"),
  }[display.status];
  return (
    <span
      className={cn(MENTION_CLASS, gapClass(props.gaps), props.selected && "bg-info/25")}
      {...rootProps}
      data-today-status={display.status}
    >
      <button
        type="button"
        className="inline-block cursor-pointer rounded-sm border-0 bg-transparent py-0 ps-0.5 pe-0.5 ms-0 me-0.5 align-baseline text-start leading-5 text-inherit outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-info"
        data-today-mention-status=""
        aria-haspopup="menu"
        aria-label={uiText("Status: {status}. Change status", { status: statusLabel })}
        tabIndex={-1}
        onPointerDown={(event) => {
          pressedStatus.current = true;
          // Keep the editor's focus and selection where they are.
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          controller?.onMentionMenu?.(props.mentionId, event.currentTarget);
        }}
      >
        <span className="inline-flex h-5 w-3 items-center justify-center align-top">
          <StatusGlyph status={display.status} />
        </span>
      </button>
      {/* A span: a button never wraps, leaving the status icon alone on the line above. */}
      <span
        role="button"
        className={cn(
          "inline cursor-pointer text-info underline decoration-transparent underline-offset-4 hover:decoration-current",
          display.status === "done" && "text-muted-foreground/60 line-through decoration-current",
        )}
        aria-label={uiText("Thread: {title}, {status}", { title, status: statusLabel })}
        tabIndex={-1}
        onClick={(event) => controller?.onOpenSession?.(props.mentionId, event)}
      >
        {title}
      </span>
    </span>
  );
}
