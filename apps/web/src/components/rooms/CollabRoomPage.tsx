import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  COLLAB_ROOM_MAX_MEMBERS,
  COLLAB_ROOM_MIN_MEMBERS,
  type CollabRoom,
  type CollabRoomMember,
  type CollabRoomMessage,
  type EnvironmentId,
  type OrchestrationLoopTarget,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { useLocale } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ClipboardListIcon,
  CopyIcon,
  PanelRightIcon,
  PlayIcon,
  ReplyIcon,
  SendIcon,
  SquareIcon,
  Trash2Icon,
  UserPlusIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { AgentModelEffortPicker, toModelSelection } from "~/components/chat/OrchestrationControls";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
import { Textarea } from "~/components/ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { isChineseLocale } from "~/i18n/customLocale";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "~/rightPanelLayout";
import { useUiText } from "~/i18n/useUiText";
import { collabRooms, useCollabRooms } from "~/state/collabRooms";
import {
  useProjects,
  useQuietThreadProjections,
  useThreadProjection,
  useThreadShell,
} from "~/state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import {
  activeTurnsOf,
  addCustomPlaybook,
  buildCollabPlaybookDraft,
  buildQuoteReplyDraft,
  buildRoomTranscriptMarkdown,
  type CollabPlaybookId,
  type CustomCollabPlaybook,
  computeTurnDurationMs,
  extractActiveMemberProgress,
  formatTurnDuration,
  loadCustomPlaybooks,
  removeCustomPlaybook,
  resolveDraftRecipients,
  resolveHopLimitPending,
  saveCustomPlaybooks,
} from "./collabRoomLive";
import { defaultTargetForSeat } from "./collabRoomPresets";
import { memberRequestsOf, RoomSidePanel } from "./RoomSidePanel";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const HOP_LIMIT_CHOICES = ["4", "8", "12", "20", "30"] as const;

const handleOf = (provider: ServerProvider | undefined, fallback: string) =>
  (provider?.displayName ?? fallback).replace(/[\s@]+/g, "").slice(0, 24);

const failureText = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : null;
};

function MemberChip(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  member: CollabRoomMember;
  canRemove: boolean;
  onRemove: () => void;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const providers = useEnvironmentProviders().get(props.environmentId) ?? NO_PROVIDERS;
  const ref = scopeThreadRef(props.environmentId, props.member.threadId);
  const shell = useThreadShell(ref);
  const provider = providers.find((item) => item.instanceId === shell?.modelSelection.instanceId);
  const model =
    provider?.models.find((item) => item.slug === shell?.modelSelection.model)?.name ??
    shell?.modelSelection.model;
  const working = activeTurnsOf(props.room).some((turn) => turn.member === props.member.name);
  const waiting = props.room.queue.includes(props.member.name);
  const needsAttention = shell?.hasPendingApprovals === true || shell?.hasPendingUserInput === true;
  const inner = (
    <>
      {provider === undefined ? null : (
        <ProviderInstanceIcon
          driverKind={provider.driver}
          displayName={provider.displayName ?? provider.instanceId}
          size="compact"
        />
      )}
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{props.member.name}</span>
        <span className="text-muted-foreground truncate text-xs">{model ?? ""}</span>
      </span>
      {needsAttention ? (
        <span className="text-warning-foreground ml-1 shrink-0 text-xs font-medium">
          {uiText("Awaiting confirmation")}
        </span>
      ) : working ? (
        <span className="text-primary ml-1 shrink-0 text-xs">{uiText("working")}</span>
      ) : waiting ? (
        <span className="text-muted-foreground ml-1 shrink-0 text-xs">{uiText("next")}</span>
      ) : null}
    </>
  );
  const chipProps = {
    type: "button",
    className: `flex min-w-0 max-w-64 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left hover:bg-accent ${
      needsAttention ? "border-warning/60 bg-warning-surface" : ""
    }`,
    "data-collab-room-member-chip": props.member.name,
    "data-state": needsAttention ? "attention" : working ? "working" : waiting ? "waiting" : "idle",
    onClick: () => {
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
    },
  } as const;
  const trigger =
    props.member.strength === "" ? (
      <button {...chipProps}>{inner}</button>
    ) : (
      <Tooltip>
        <TooltipTrigger render={<button {...chipProps} />}>{inner}</TooltipTrigger>
        <TooltipPopup side="bottom">{props.member.strength}</TooltipPopup>
      </Tooltip>
    );
  return (
    <div className="group relative flex items-center">
      {trigger}
      {props.canRemove && !working ? (
        <button
          type="button"
          className="text-muted-foreground hover:bg-muted hover:text-foreground -ml-1.5 mr-0.5 rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
          aria-label={uiText("Remove {name}", { name: props.member.name })}
          data-collab-room-remove-member={props.member.name}
          onClick={props.onRemove}
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

const PANEL_OPEN_STORAGE_KEY = "tianshu.collabRoom.panelOpen.v1";

function roomShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

const timeOf = (at: string) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function NoteRow(props: {
  message: CollabRoomMessage;
  pending: ReadonlyArray<string>;
  canContinue: boolean;
  continuing: boolean;
  onContinue: (targets: ReadonlyArray<string>) => void;
}) {
  const uiText = useUiText();
  const note = props.message.note;
  if (note === null) return null;
  const who = note.member ?? "";
  const reason = note.detail ?? "";
  const text =
    note.code === "hop_limit"
      ? uiText("The chain stopped after {count} turns. Your move.", { count: reason })
      : note.code === "stopped"
        ? uiText("Stopped. Your move.")
        : note.code === "turn_failed"
          ? uiText("The turn of {name} did not finish: {reason}", { name: who, reason })
          : uiText("{name} could not be asked: {reason}", { name: who, reason });
  if (props.canContinue && note.code === "hop_limit" && props.pending.length > 0) {
    const targetsLabel = props.pending.map((name) => `@${name}`).join(" ");
    return (
      <div
        className="border-warning/40 bg-warning-surface flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs"
        data-collab-room-note={note.code}
      >
        <span className="text-warning-foreground font-medium">{text}</span>
        <Button
          variant="outline"
          size="xs"
          disabled={props.continuing}
          data-collab-room-continue=""
          onClick={() => props.onContinue(props.pending)}
        >
          <PlayIcon className="size-3" />
          {uiText("Continue ({targets})", { targets: targetsLabel })}
        </Button>
      </div>
    );
  }
  return (
    <div
      className="text-muted-foreground py-1 text-center text-xs"
      data-collab-room-note={note.code}
    >
      {text}
    </div>
  );
}

function MessageRow(props: {
  message: CollabRoomMessage;
  environmentId: EnvironmentId;
  cwd: string | undefined;
  durationMs: number | null;
  memberThreadId?: ThreadId | undefined;
  pending: ReadonlyArray<string>;
  canContinue: boolean;
  continuing: boolean;
  onContinue: (targets: ReadonlyArray<string>) => void;
  onQuoteReply?: ((memberName: string, messageText: string) => void) | undefined;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const isZh = isChineseLocale(useLocale());
  const [copied, setCopied] = useState(false);
  const { message } = props;
  if (message.author === "note") {
    return (
      <NoteRow
        message={message}
        pending={props.pending}
        canContinue={props.canContinue}
        continuing={props.continuing}
        onContinue={props.onContinue}
      />
    );
  }
  const fromUser = message.author === "user";
  const durationLabel =
    !fromUser && props.durationMs !== null ? formatTurnDuration(props.durationMs, isZh) : null;
  const copyMessage = () => {
    void navigator.clipboard?.writeText(message.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div
      className={`group/room-msg flex flex-col gap-1 ${fromUser ? "items-end" : "items-start"}`}
      data-collab-room-message={fromUser ? "user" : (message.member ?? "")}
    >
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <span className="text-foreground font-medium">
          {fromUser ? uiText("You") : message.member}
        </span>
        <span>{timeOf(message.at)}</span>
        {durationLabel !== null ? (
          <span className="bg-muted rounded px-1.5 py-0.5 tabular-nums">{durationLabel}</span>
        ) : null}
        {message.to.length > 0 ? (
          <span>{message.to.map((name) => `→ @${name}`).join(" ")}</span>
        ) : null}
        {!fromUser ? (
          <span className="inline-flex items-center gap-1 opacity-0 transition-opacity group-hover/room-msg:opacity-100 focus-within:opacity-100">
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={uiText("Copy message")}
                    onClick={copyMessage}
                    className="hover:text-foreground cursor-pointer rounded p-0.5"
                  />
                }
              >
                {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
              </TooltipTrigger>
              <TooltipPopup side="top">
                {copied ? uiText("Copied!") : uiText("Copy message")}
              </TooltipPopup>
            </Tooltip>
            {message.member !== null && props.onQuoteReply !== undefined ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={uiText("Quote & reply")}
                      data-collab-room-quote-reply=""
                      onClick={() => props.onQuoteReply!(message.member!, message.text)}
                      className="hover:text-foreground cursor-pointer rounded p-0.5"
                    />
                  }
                >
                  <ReplyIcon className="size-3" />
                </TooltipTrigger>
                <TooltipPopup side="top">{uiText("Quote & reply")}</TooltipPopup>
              </Tooltip>
            ) : null}
            {props.memberThreadId !== undefined ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={uiText("Open thread")}
                      onClick={() =>
                        void navigate({
                          to: "/$environmentId/$threadId",
                          params: buildThreadRouteParams(
                            scopeThreadRef(props.environmentId, props.memberThreadId!),
                          ),
                        })
                      }
                      className="hover:text-foreground cursor-pointer rounded p-0.5"
                    />
                  }
                >
                  <ArrowUpRightIcon className="size-3" />
                </TooltipTrigger>
                <TooltipPopup side="top">{uiText("Open thread")}</TooltipPopup>
              </Tooltip>
            ) : null}
          </span>
        ) : null}
      </div>
      <div
        className={`max-w-[min(100%,48rem)] min-w-0 rounded-xl px-3.5 py-2.5 text-sm ${
          fromUser ? "bg-primary/10 whitespace-pre-wrap" : "bg-muted/60"
        }`}
      >
        {fromUser ? (
          message.text
        ) : (
          <ChatMarkdown text={message.text} cwd={props.cwd} environmentId={props.environmentId} />
        )}
      </div>
    </div>
  );
}

function ActiveSpeakerBubble(props: {
  environmentId: EnvironmentId;
  member: CollabRoomMember;
  messageId: string;
  startedAtIso: string;
  cwd: string | undefined;
  onActivity: () => void;
}) {
  const uiText = useUiText();
  const isZh = isChineseLocale(useLocale());
  const navigate = useNavigate();
  const ref = scopeThreadRef(props.environmentId, props.member.threadId);
  const shell = useThreadShell(ref);
  const thread = useThreadProjection(ref);
  const progress = extractActiveMemberProgress(thread?.projection ?? null, props.messageId);
  const hasApproval = shell?.hasPendingApprovals === true;
  const hasQuestion = shell?.hasPendingUserInput === true;
  const needsAttention = hasApproval || hasQuestion;
  const [nowMs, setNowMs] = useState(() => Date.now());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 1s interval ticks the live turn timer while this speaker bubble is mounted
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps live streaming output pinned to the bottom when the reader is at the end
  useEffect(() => {
    props.onActivity();
  });

  const startedMs = Date.parse(props.startedAtIso);
  const elapsedLabel = Number.isFinite(startedMs)
    ? formatTurnDuration(Math.max(0, nowMs - startedMs), isZh)
    : null;

  const openMemberThread = () => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };

  return (
    <div
      className="flex flex-col items-start gap-1"
      data-collab-room-live-speaker={props.member.name}
    >
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <span
          className={`size-1.5 shrink-0 animate-pulse rounded-full ${
            needsAttention ? "bg-warning" : "bg-primary"
          }`}
        />
        <span className="text-foreground font-medium">{props.member.name}</span>
        {elapsedLabel !== null ? <span className="tabular-nums">{elapsedLabel}</span> : null}
        {needsAttention ? (
          <span className="text-warning-foreground font-medium">
            {uiText("Awaiting confirmation")}
          </span>
        ) : (
          <span>{progress.activeToolTitle ?? uiText("Thinking")}</span>
        )}
        {progress.completedToolCount > 0 ? (
          <span>{uiText("{count} tool steps", { count: progress.completedToolCount })}</span>
        ) : null}
        <button
          type="button"
          className={`underline-offset-2 hover:underline ${
            needsAttention
              ? "text-warning-foreground font-medium"
              : "text-muted-foreground hover:text-foreground"
          }`}
          onClick={openMemberThread}
        >
          {hasApproval
            ? uiText("Open approval")
            : hasQuestion
              ? uiText("Open question")
              : uiText("Open thread")}
        </button>
      </div>
      {progress.streamingText !== null ? (
        <div
          className={`max-w-[min(100%,48rem)] min-w-0 rounded-xl px-3.5 py-2.5 text-sm ${
            needsAttention ? "border-warning/40 bg-warning-surface border" : "bg-muted/60"
          }`}
        >
          <ChatMarkdown
            text={progress.streamingText}
            cwd={props.cwd}
            environmentId={props.environmentId}
            isStreaming
          />
        </div>
      ) : (
        <div
          className={`text-muted-foreground rounded-xl px-3.5 py-2 text-xs ${
            needsAttention ? "border-warning/40 bg-warning-surface border" : "bg-muted/40"
          }`}
        >
          {needsAttention
            ? uiText("Awaiting confirmation")
            : (progress.activeToolTitle ?? uiText("Thinking"))}
        </div>
      )}
    </div>
  );
}

function Timeline(props: {
  room: CollabRoom;
  environmentId: EnvironmentId;
  cwd: string | undefined;
  continuing: boolean;
  onContinue: (targets: ReadonlyArray<string>) => void;
  onQuoteReply: (memberName: string, messageText: string) => void;
}) {
  const uiText = useUiText();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stuckToEnd = useRef(true);
  const count = props.room.messages.length;
  const activeTurns = activeTurnsOf(props.room);
  const threadIdByMember = new Map(
    props.room.members.map((member) => [member.name, member.threadId] as const),
  );
  const scrollToEndIfStuck = () => {
    const scroller = scrollerRef.current;
    if (scroller !== null && stuckToEnd.current) scroller.scrollTop = scroller.scrollHeight;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the newest message in view unless the reader scrolled up
  useEffect(() => {
    scrollToEndIfStuck();
  });
  return (
    <div
      ref={scrollerRef}
      className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both"
      data-collab-room-timeline=""
      onScroll={(event) => {
        const scroller = event.currentTarget;
        stuckToEnd.current =
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
      }}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-5 py-4">
        {count === 0 && activeTurns.length === 0 ? (
          <p className="text-muted-foreground py-10 text-center text-sm">
            {uiText("Say something. Start a line with @name to hand it to a member.")}
          </p>
        ) : null}
        {props.room.messages.map((message, index) => (
          <MessageRow
            key={message.seq}
            message={message}
            environmentId={props.environmentId}
            cwd={props.cwd}
            durationMs={computeTurnDurationMs(props.room.messages, index)}
            memberThreadId={
              message.member !== null ? threadIdByMember.get(message.member) : undefined
            }
            pending={resolveHopLimitPending(props.room.messages, index)}
            canContinue={index === count - 1 && props.room.status === "idle"}
            continuing={props.continuing}
            onContinue={props.onContinue}
            onQuoteReply={props.onQuoteReply}
          />
        ))}
        {activeTurns.map((turn) => {
          const speaker = props.room.members.find((member) => member.name === turn.member);
          if (speaker === undefined) return null;
          return (
            <ActiveSpeakerBubble
              key={`${turn.member}:${turn.messageId}`}
              environmentId={props.environmentId}
              member={speaker}
              messageId={turn.messageId}
              startedAtIso={props.room.messages.at(-1)?.at ?? props.room.updatedAt}
              cwd={props.cwd}
              onActivity={scrollToEndIfStuck}
            />
          );
        })}
      </div>
    </div>
  );
}

/** The word being typed after an @ before the caret, if any. */
const mentionBefore = (text: string, caret: number) =>
  /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));

interface RoomComposerHandle {
  readonly insertDraft: (value: string, parallel?: boolean) => void;
}

function CustomPlaybookForm(props: {
  initialPrompt: string;
  initialParallel: boolean;
  items: ReadonlyArray<CustomCollabPlaybook>;
  onSave: (next: ReadonlyArray<CustomCollabPlaybook>) => void;
  onClose: () => void;
}) {
  const uiText = useUiText();
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState(props.initialPrompt);
  const [parallel, setParallel] = useState(props.initialParallel);

  const canSave = title.trim() !== "" && prompt.trim() !== "";

  const handleAdd = () => {
    if (!canSave) return;
    const next = addCustomPlaybook(props.items, { title, prompt, parallel });
    props.onSave(next);
    setTitle("");
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{uiText("Custom playbooks")}</DialogTitle>
        <DialogDescription>
          {uiText("Save reusable prompt templates for this composer.")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label>{uiText("Playbook title")}</Label>
            <Input
              value={title}
              placeholder={uiText("e.g. Case gap cross-check")}
              aria-label={uiText("Playbook title")}
              data-collab-room-playbook-title=""
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{uiText("Prompt template")}</Label>
            <Textarea
              className="min-h-20"
              value={prompt}
              placeholder={uiText("Write what members should do when this playbook is picked.")}
              aria-label={uiText("Prompt template")}
              data-collab-room-playbook-prompt=""
              onChange={(event) => setPrompt(event.currentTarget.value)}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Label>{uiText("Run mode")}</Label>
            <Button
              variant={parallel ? "secondary" : "outline"}
              size="xs"
              aria-pressed={parallel}
              onClick={() => setParallel((current) => !current)}
            >
              {parallel ? uiText("Parallel") : uiText("Sequential")}
            </Button>
          </div>
          <div className="border-t pt-2">
            <p className="text-muted-foreground mb-1.5 text-xs font-medium">
              {uiText("Saved playbooks")}
            </p>
            {props.items.length === 0 ? (
              <p className="text-muted-foreground text-xs">{uiText("No saved playbooks yet.")}</p>
            ) : (
              <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
                {props.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium">{item.title}</span>
                        <span className="bg-muted text-muted-foreground text-3xs shrink-0 rounded px-1 py-0.5">
                          {item.parallel ? uiText("Parallel") : uiText("Sequential")}
                        </span>
                      </div>
                      <p className="text-muted-foreground truncate">{item.prompt}</p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={uiText("Delete playbook")}
                      onClick={() => props.onSave(removeCustomPlaybook(props.items, item.id))}
                    >
                      <XIcon />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose}>
          {uiText("Close")}
        </Button>
        <Button disabled={!canSave} data-collab-room-playbook-save="" onClick={handleAdd}>
          {uiText("Save playbook")}
        </Button>
      </DialogFooter>
    </>
  );
}

function CustomPlaybookDialog(props: {
  open: boolean;
  initialPrompt: string;
  initialParallel: boolean;
  items: ReadonlyArray<CustomCollabPlaybook>;
  onSave: (next: ReadonlyArray<CustomCollabPlaybook>) => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        {props.open ? (
          <CustomPlaybookForm
            initialPrompt={props.initialPrompt}
            initialParallel={props.initialParallel}
            items={props.items}
            onSave={props.onSave}
            onClose={() => props.onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function RoomComposer(props: {
  room: CollabRoom;
  environmentId: EnvironmentId;
  composerRef?: RefObject<RoomComposerHandle | null> | undefined;
}) {
  const uiText = useUiText();
  const post = useAtomCommand(collabRooms.post, { reportFailure: false });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [parallel, setParallel] = useState(false);
  const [customPlaybooks, setCustomPlaybooks] = useState<ReadonlyArray<CustomCollabPlaybook>>(() =>
    loadCustomPlaybooks(),
  );
  const [playbookDialogOpen, setPlaybookDialogOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const match = mentionBefore(text, caret);
  const typed = match?.[2] ?? "";
  const memberOptions =
    match === null
      ? []
      : props.room.members
          .filter((member) => member.name.toLowerCase().startsWith(typed.toLowerCase()))
          .map((member) => ({
            key: member.name,
            label: member.name,
            description: member.strength,
          }));
  const options =
    match !== null && "all".startsWith(typed.toLowerCase())
      ? [
          ...memberOptions,
          { key: "all", label: "all", description: uiText("Ask every member in order") },
        ]
      : memberOptions;
  const routing = resolveDraftRecipients(text, props.room.members, props.room.lastSpeaker);
  const effectiveParallel = parallel && routing.recipients.length > 1;

  const writeValue = (value: string, position: number) => {
    const input = inputRef.current;
    if (input === null) return;
    input.value = value;
    input.focus();
    input.setSelectionRange(position, position);
    setText(value);
    setCaret(position);
    setPick(0);
  };

  useImperativeHandle(props.composerRef, () => ({
    // The quote goes in front of whatever is already typed, which stays.
    insertDraft: (value, nextParallel) => {
      if (nextParallel !== undefined) setParallel(nextParallel);
      const typedSoFar = (inputRef.current?.value ?? text).trim();
      writeValue(typedSoFar === "" ? value : `${value}${typedSoFar}`, value.length);
    },
  }));

  const choose = (label: string) => {
    const value = inputRef.current?.value ?? text;
    const start = caret - typed.length - 1;
    const next = `${value.slice(0, start)}@${label} ${value.slice(caret)}`;
    writeValue(next, start + label.length + 2);
  };

  const mention = (label: string) => {
    const value = inputRef.current?.value ?? "";
    const gap = value === "" || /\s$/.test(value) ? "" : " ";
    const next = `${value}${gap}@${label} `;
    writeValue(next, next.length);
  };

  const send = async () => {
    const value = (inputRef.current?.value ?? "").trim();
    if (value === "" || sending) return;
    setSending(true);
    setProblem(null);
    const result = await post({
      environmentId: props.environmentId,
      input: {
        roomId: props.room.id,
        text: value,
        ...(effectiveParallel ? { parallel: true } : {}),
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      writeValue("", 0);
      return;
    }
    setProblem(failureText(result.cause) ?? uiText("Could not send the message."));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (options.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : options.length - 1;
        setPick((pick + step) % options.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        choose(options[Math.min(pick, options.length - 1)]!.label);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  const routingText =
    routing.recipients.length === 0
      ? null
      : routing.isDefault
        ? uiText("Default to {targets}", { targets: `@${routing.recipients[0]}` })
        : routing.recipients.length === 1
          ? uiText("Hand to {targets}", { targets: `@${routing.recipients[0]}` })
          : effectiveParallel
            ? uiText("Ask in parallel: {targets}", {
                targets: routing.recipients.map((name) => `@${name}`).join(" · "),
              })
            : uiText("Hand in order: {targets}", {
                targets: routing.recipients.map((name) => `@${name}`).join(" → "),
              });

  const applyPlaybook = (id: CollabPlaybookId) => {
    const draft = buildCollabPlaybookDraft(id, props.room.members, props.room.lastSpeaker, {
      blindReview: uiText(
        "Please review this independently from your perspective, list concrete issues and suggestions, and wait for synthesis.",
      ),
      pipeline: uiText(
        "{first} please verify the facts and outline the plan, then hand off to {second} to execute and check.",
      ),
      synthesize: uiText(
        "Synthesize the views above into key points, disagreements, and clear next steps.",
      ),
    });
    if (draft.text === "") return;
    setParallel(draft.parallel);
    writeValue(draft.text, draft.text.length);
  };

  return (
    <div className="border-t px-5 py-3" data-collab-room-composer="">
      <div className="relative mx-auto flex w-full max-w-4xl flex-col gap-2">
        {options.length > 0 ? (
          <div
            role="listbox"
            className="bg-popover absolute bottom-full left-0 z-10 mb-1 min-w-48 overflow-hidden rounded-lg border shadow-md"
            data-collab-room-mention-menu=""
          >
            {options.map((option, index) => (
              <button
                key={option.key}
                type="button"
                role="option"
                aria-selected={index === pick}
                className={`flex w-full flex-col px-3 py-1.5 text-left text-sm ${
                  index === pick ? "bg-accent" : ""
                }`}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(option.label)}
              >
                <span className="font-medium">@{option.label}</span>
                {option.description === "" ? null : (
                  <span className="text-muted-foreground text-xs">{option.description}</span>
                )}
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          {props.room.members.map((member) => (
            <Button
              key={member.name}
              variant="outline"
              size="xs"
              data-collab-room-mention={member.name}
              onClick={() => mention(member.name)}
            >
              @{member.name}
            </Button>
          ))}
          <Button
            variant="outline"
            size="xs"
            data-collab-room-mention="all"
            onClick={() => mention("all")}
          >
            @all
          </Button>
          <Menu>
            <MenuTrigger
              render={<Button variant="outline" size="xs" data-collab-room-playbooks="" />}
            >
              <WorkflowIcon />
              {uiText("Playbooks")}
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem onClick={() => applyPlaybook("blind_review")}>
                {uiText("Blind review (parallel)")}
              </MenuItem>
              <MenuItem onClick={() => applyPlaybook("pipeline")}>
                {uiText("Sequential handoff")}
              </MenuItem>
              <MenuItem onClick={() => applyPlaybook("synthesize")}>
                {uiText("Synthesize & conclude")}
              </MenuItem>
              {customPlaybooks.length > 0 ? <MenuSeparator /> : null}
              {customPlaybooks.map((pb) => (
                <MenuItem
                  key={pb.id}
                  data-collab-room-custom-playbook={pb.id}
                  onClick={() => {
                    setParallel(pb.parallel);
                    writeValue(pb.prompt, pb.prompt.length);
                  }}
                >
                  {pb.title}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem
                data-collab-room-save-playbook=""
                onClick={() => setPlaybookDialogOpen(true)}
              >
                {uiText("Custom playbooks...")}
              </MenuItem>
            </MenuPopup>
          </Menu>
          {routing.recipients.length > 1 ? (
            <Button
              variant={effectiveParallel ? "secondary" : "outline"}
              size="xs"
              aria-pressed={effectiveParallel}
              title={uiText("Switch between sequential handoff and parallel independent answers")}
              data-collab-room-parallel-toggle=""
              onClick={() => setParallel((current) => !current)}
            >
              {effectiveParallel ? uiText("Parallel") : uiText("Sequential")}
            </Button>
          ) : null}
          {routingText !== null ? (
            <span
              className="text-muted-foreground ml-auto truncate text-xs"
              data-collab-room-routing-preview=""
            >
              {routingText}
            </span>
          ) : null}
        </div>
        <div className="flex items-end gap-2">
          <Textarea
            ref={inputRef}
            className="min-h-16 flex-1"
            aria-label={uiText("Message to the room")}
            placeholder={uiText("Message the room. @name hands it to a member.")}
            defaultValue=""
            onChange={(event) => {
              setText(event.currentTarget.value);
              setCaret(event.currentTarget.selectionStart);
              setPick(0);
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
          />
          <Button
            disabled={text.trim() === "" || sending}
            aria-label={uiText("Send")}
            data-collab-room-send=""
            onClick={() => void send()}
          >
            <SendIcon />
          </Button>
        </div>
        {problem === null ? null : (
          <p className="text-destructive text-sm" role="alert">
            {problem}
          </p>
        )}
      </div>
      <CustomPlaybookDialog
        open={playbookDialogOpen}
        initialPrompt={text}
        initialParallel={parallel}
        items={customPlaybooks}
        onSave={(next) => {
          setCustomPlaybooks(next);
          saveCustomPlaybooks(next);
        }}
        onOpenChange={setPlaybookDialogOpen}
      />
    </div>
  );
}

function AddMemberForm(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  onClose: () => void;
}) {
  const uiText = useUiText();
  const providers = useEnvironmentProviders().get(props.environmentId) ?? NO_PROVIDERS;
  const update = useAtomCommand(collabRooms.update, { reportFailure: false });
  const [name, setName] = useState("");
  const [strength, setStrength] = useState("");
  const [target, setTarget] = useState<OrchestrationLoopTarget | null>(() =>
    defaultTargetForSeat(providers, props.room.members.length),
  );
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const selectedTarget = target ?? defaultTargetForSeat(providers, props.room.members.length);
  const selectedAgent = providers.find(
    (item) => item.instanceId === selectedTarget?.providerInstanceId,
  );
  const fallbackName = handleOf(selectedAgent, String(props.room.members.length + 1));

  const submit = async () => {
    if (selectedTarget === null) {
      setProblem(uiText("An agent has no model to pick yet."));
      return;
    }
    setProblem(null);
    setSaving(true);
    const result = await update({
      environmentId: props.environmentId,
      input: {
        roomId: props.room.id,
        addMembers: [
          {
            name: name.trim() || fallbackName,
            strength: strength.trim(),
            modelSelection: toModelSelection(selectedTarget),
            runtimeMode: selectedTarget.runtimeMode ?? "full-access",
          },
        ],
      },
    });
    setSaving(false);
    if (result._tag === "Success") {
      props.onClose();
      return;
    }
    setProblem(failureText(result.cause) ?? uiText("Could not update the room."));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{uiText("Add a member")}</DialogTitle>
        <DialogDescription>
          {uiText("New member joins the room with an isolated session.")}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-[8rem_1fr] gap-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label>{uiText("Name")}</Label>
              <Input
                value={name}
                placeholder={fallbackName}
                aria-label={uiText("Name")}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label>{uiText("Good at")}</Label>
              <Input
                value={strength}
                placeholder={uiText("e.g. thorough, good at planning")}
                aria-label={uiText("Good at")}
                onChange={(event) => setStrength(event.currentTarget.value)}
              />
            </div>
          </div>
          <AgentModelEffortPicker
            label={uiText("Member")}
            providers={providers}
            value={selectedTarget}
            defaultMode="full-access"
            onChange={(next) => setTarget(next)}
          />
          {problem === null ? null : (
            <p className="text-destructive text-sm" role="alert">
              {problem}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose}>
          {uiText("Cancel")}
        </Button>
        <Button
          disabled={saving}
          data-collab-room-add-member-submit=""
          onClick={() => void submit()}
        >
          {saving ? uiText("Adding...") : uiText("Add")}
        </Button>
      </DialogFooter>
    </>
  );
}

function AddMemberDialog(props: {
  open: boolean;
  environmentId: EnvironmentId;
  room: CollabRoom;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup>
        {props.open ? (
          <AddMemberForm
            environmentId={props.environmentId}
            room={props.room}
            onClose={() => props.onOpenChange(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function RoomView(props: { room: CollabRoom; environmentId: EnvironmentId }) {
  const uiText = useUiText();
  const { room } = props;
  const navigateToMainApp = useNavigateToMainApp();
  const post = useAtomCommand(collabRooms.post, { reportFailure: false });
  const update = useAtomCommand(collabRooms.update, { reportFailure: false });
  const stop = useAtomCommand(collabRooms.stop, { reportFailure: false });
  const remove = useAtomCommand(collabRooms.remove, { reportFailure: false });
  const [confirming, setConfirming] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [transcriptCopied, setTranscriptCopied] = useState(false);
  const composerRef = useRef<RoomComposerHandle | null>(null);
  const memberRefs = room.members.map((member) =>
    scopeThreadRef(props.environmentId, member.threadId),
  );
  const structures = useQuietThreadProjections(memberRefs);
  const requests = memberRequestsOf(structures);
  const needsYou = requests.some(
    (pending) => pending.approvals.length > 0 || pending.userInputs.length > 0,
  );
  // Wide windows keep the panel beside the room and remember it; narrow ones float it on demand.
  const narrow = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const [panelPreferred, setPanelPreferred] = useLocalStorage(
    PANEL_OPEN_STORAGE_KEY,
    true,
    Schema.Boolean,
  );
  const [overlayOpen, setOverlayOpen] = useState(false);
  const panelOpen = narrow ? overlayOpen : panelPreferred;
  const togglePanel = () => {
    if (narrow) setOverlayOpen((open) => !open);
    else setPanelPreferred((open) => !open);
  };
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const panelShortcutLabel = shortcutLabelForCommand(keybindings, "rightPanel.toggle");
  const onPanelShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen()) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: roomShortcutContext(),
    });
    if (command !== "rightPanel.toggle") return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) togglePanel();
  });
  const onPanelMenuAction = useEffectEvent((action: string) => {
    if (action === "rightPanel.toggle") togglePanel();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document shortcut and desktop menu action that toggle the room panel
  useEffect(() => {
    document.addEventListener("keydown", onPanelShortcut);
    const stopMenu = window.desktopBridge?.onMenuAction((action) => onPanelMenuAction(action));
    return () => {
      document.removeEventListener("keydown", onPanelShortcut);
      stopMenu?.();
    };
  }, []);
  const removeMember = (name: string) =>
    void update({
      environmentId: props.environmentId,
      input: { roomId: room.id, removeMemberNames: [name] },
    });
  const copyTranscript = () => {
    const markdown = buildRoomTranscriptMarkdown(room, {
      userLabel: uiText("You"),
      membersLabel: uiText("Members"),
    });
    void navigator.clipboard?.writeText(markdown).then(() => {
      setTranscriptCopied(true);
      window.setTimeout(() => setTranscriptCopied(false), 1500);
    });
  };
  const cwd = useProjects().find(
    (project) => project.environmentId === props.environmentId && project.id === room.projectId,
  )?.workspaceRoot;
  const running = room.status === "running";
  const activeTurns = activeTurnsOf(room);
  const hopWarn = room.hops >= room.maxHops || (running && room.hops >= room.maxHops - 1);
  const hopChoices = Array.from(new Set([...HOP_LIMIT_CHOICES, String(room.maxHops)])).sort(
    (a, b) => Number(a) - Number(b),
  );
  const handleContinue = (targets: ReadonlyArray<string>) => {
    if (continuing || targets.length === 0) return;
    setContinuing(true);
    const mentions = targets.map((name) => `@${name}`).join(" ");
    void post({
      environmentId: props.environmentId,
      input: { roomId: room.id, text: `${mentions} ${uiText("Please continue.")}` },
    }).finally(() => setContinuing(false));
  };
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-3 border-b ps-5 pe-3">
          <h1 className="truncate text-sm font-medium" data-collab-room-title="">
            {room.title}
          </h1>
          <span
            className="text-muted-foreground shrink-0 text-xs"
            data-collab-room-status={room.status}
          >
            {running
              ? activeTurns.length > 1
                ? uiText("{count} members are working", { count: activeTurns.length })
                : uiText("{name} is working", { name: activeTurns[0]?.member ?? "" })
              : uiText("Your move")}
          </span>
          <div
            className={`shrink-0 rounded-md tabular-nums ${
              hopWarn
                ? "bg-warning-surface text-warning-foreground font-medium"
                : "bg-muted text-muted-foreground"
            }`}
          >
            <Select
              value={String(room.maxHops)}
              onValueChange={(value) => {
                if (value === null) return;
                const nextMaxHops = Number(value);
                if (!Number.isFinite(nextMaxHops) || nextMaxHops === room.maxHops) return;
                void update({
                  environmentId: props.environmentId,
                  input: { roomId: room.id, maxHops: nextMaxHops },
                });
              }}
            >
              <SelectTrigger
                size="xs"
                variant="ghost"
                aria-label={uiText("Turns per chain")}
                data-collab-room-max-hops=""
                className="w-auto min-w-0"
              >
                <SelectValue data-collab-room-hops="">
                  {uiText("{hops}/{maxHops} turns", { hops: room.hops, maxHops: room.maxHops })}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {hopChoices.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {choice}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant={panelOpen ? "secondary" : "ghost"}
                    size="sm"
                    aria-label={uiText("Toggle collaboration panel")}
                    aria-pressed={panelOpen}
                    data-collab-room-panel-toggle=""
                    className="relative"
                    onClick={togglePanel}
                  />
                }
              >
                <PanelRightIcon />
                {needsYou && !panelOpen ? (
                  <span
                    className="bg-warning absolute top-1 right-1 size-1.5 rounded-full"
                    data-collab-room-panel-attention=""
                  />
                ) : null}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                {panelShortcutLabel
                  ? `${uiText("Collaboration panel")} (${panelShortcutLabel})`
                  : uiText("Collaboration panel")}
              </TooltipPopup>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={room.messages.length === 0}
                    aria-label={uiText("Copy transcript")}
                    data-collab-room-copy-transcript=""
                    onClick={copyTranscript}
                  />
                }
              >
                {transcriptCopied ? <CheckIcon /> : <ClipboardListIcon />}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                {transcriptCopied ? uiText("Transcript copied") : uiText("Copy transcript")}
              </TooltipPopup>
            </Tooltip>
            {running ? (
              <Button
                variant="outline"
                size="sm"
                data-collab-room-stop=""
                onClick={() =>
                  void stop({ environmentId: props.environmentId, input: { roomId: room.id } })
                }
              >
                <SquareIcon />
                {uiText("Stop")}
              </Button>
            ) : null}
            <Button
              variant={confirming ? "destructive" : "ghost"}
              size="sm"
              aria-label={uiText("Remove this room")}
              data-collab-room-remove=""
              onClick={() => {
                if (!confirming) return setConfirming(true);
                void remove({
                  environmentId: props.environmentId,
                  input: { roomId: room.id },
                }).then((result) => {
                  if (result._tag === "Success") void navigateToMainApp();
                });
              }}
              onBlur={() => setConfirming(false)}
            >
              <Trash2Icon />
              {confirming ? uiText("Remove? The sessions of the members stay.") : null}
            </Button>
          </div>
        </header>
        {panelOpen && !narrow ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-5 py-2">
            {room.members.map((member) => (
              <MemberChip
                key={member.name}
                environmentId={props.environmentId}
                room={room}
                member={member}
                canRemove={room.members.length > COLLAB_ROOM_MIN_MEMBERS}
                onRemove={() => removeMember(member.name)}
              />
            ))}
            {room.members.length < COLLAB_ROOM_MAX_MEMBERS ? (
              <Button
                variant="outline"
                size="xs"
                aria-label={uiText("Add a member")}
                data-collab-room-add-member-live=""
                onClick={() => setAddingMember(true)}
              >
                <UserPlusIcon />
              </Button>
            ) : null}
            {room.queue.length > 0 ? (
              <span className="text-muted-foreground ml-auto text-xs" data-collab-room-queue="">
                {uiText("Up next: {names}", {
                  names: room.queue.map((name) => `@${name}`).join(" → "),
                })}
              </span>
            ) : null}
          </div>
        )}
        <Timeline
          room={room}
          environmentId={props.environmentId}
          cwd={cwd}
          continuing={continuing}
          onContinue={handleContinue}
          onQuoteReply={(memberName, messageText) =>
            composerRef.current?.insertDraft(buildQuoteReplyDraft(memberName, messageText), false)
          }
        />
        <RoomComposer room={room} environmentId={props.environmentId} composerRef={composerRef} />
        <AddMemberDialog
          open={addingMember}
          environmentId={props.environmentId}
          room={room}
          onOpenChange={setAddingMember}
        />
      </div>
      {panelOpen ? (
        <RoomSidePanel
          environmentId={props.environmentId}
          room={room}
          structures={structures}
          requests={requests}
          cwd={cwd}
          overlay={narrow}
          canRemoveMembers={room.members.length > COLLAB_ROOM_MIN_MEMBERS}
          canAddMember={room.members.length < COLLAB_ROOM_MAX_MEMBERS}
          onAddMember={() => setAddingMember(true)}
          onClose={togglePanel}
          onMention={(name) => composerRef.current?.insertDraft(`@${name} `)}
          onRemoveMember={removeMember}
        />
      ) : null}
    </div>
  );
}

/** A collaboration room as a page of the main area (route `/rooms/$roomId`). */
export function CollabRoomPage() {
  const uiText = useUiText();
  const { roomId } = useParams({ from: "/_chat/rooms/$roomId" });
  const environmentId = usePrimaryEnvironmentId();
  const room = useCollabRooms(environmentId).find((candidate) => candidate.id === roomId);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background"
        data-collab-room-page=""
      >
        {environmentId === null || room === undefined ? (
          <p className="text-muted-foreground p-8 text-sm">
            {uiText("This room is not here. It may have been removed.")}
          </p>
        ) : (
          <RoomView room={room} environmentId={environmentId} />
        )}
      </div>
    </SidebarInset>
  );
}
