import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  CollabRoom,
  CollabRoomMember,
  CollabRoomMessage,
  EnvironmentId,
  ServerProvider,
} from "@t3tools/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { SendIcon, SquareIcon, Trash2Icon } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { useNavigateToMainApp } from "~/components/sidebar/mainAppLocation";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { Textarea } from "~/components/ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useUiText } from "~/i18n/useUiText";
import { collabRooms, useCollabRooms } from "~/state/collabRooms";
import { useProjects, useThreadProjection, useThreadShell } from "~/state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { extractActiveMemberProgress } from "./collabRoomLive";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

const failureText = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : null;
};

function MemberChip(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  member: CollabRoomMember;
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
  const working = props.room.active?.member === props.member.name;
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
  if (props.member.strength === "") return <button {...chipProps}>{inner}</button>;
  return (
    <Tooltip>
      <TooltipTrigger render={<button {...chipProps} />}>{inner}</TooltipTrigger>
      <TooltipPopup side="bottom">{props.member.strength}</TooltipPopup>
    </Tooltip>
  );
}

const timeOf = (at: string) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function NoteRow(props: { message: CollabRoomMessage }) {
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
}) {
  const uiText = useUiText();
  const { message } = props;
  if (message.author === "note") return <NoteRow message={message} />;
  const fromUser = message.author === "user";
  return (
    <div
      className={`flex flex-col gap-1 ${fromUser ? "items-end" : "items-start"}`}
      data-collab-room-message={fromUser ? "user" : (message.member ?? "")}
    >
      <div className="text-muted-foreground flex items-center gap-2 text-xs">
        <span className="text-foreground font-medium">
          {fromUser ? uiText("You") : message.member}
        </span>
        <span>{timeOf(message.at)}</span>
        {message.to.length > 0 ? (
          <span>{message.to.map((name) => `→ @${name}`).join(" ")}</span>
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
  cwd: string | undefined;
  onActivity: () => void;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const ref = scopeThreadRef(props.environmentId, props.member.threadId);
  const shell = useThreadShell(ref);
  const thread = useThreadProjection(ref);
  const progress = extractActiveMemberProgress(thread?.projection ?? null, props.messageId);
  const hasApproval = shell?.hasPendingApprovals === true;
  const hasQuestion = shell?.hasPendingUserInput === true;
  const needsAttention = hasApproval || hasQuestion;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps live streaming output pinned to the bottom when the reader is at the end
  useEffect(() => {
    props.onActivity();
  });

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
        {needsAttention ? (
          <span className="text-warning-foreground font-medium">
            {uiText("Awaiting confirmation")}
          </span>
        ) : (
          <span>{progress.activeToolTitle ?? uiText("Thinking")}</span>
        )}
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
}) {
  const uiText = useUiText();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stuckToEnd = useRef(true);
  const count = props.room.messages.length;
  const activeMember =
    props.room.active === null
      ? undefined
      : props.room.members.find((member) => member.name === props.room.active?.member);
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
        {count === 0 && props.room.active === null ? (
          <p className="text-muted-foreground py-10 text-center text-sm">
            {uiText("Say something. Start a line with @name to hand it to a member.")}
          </p>
        ) : null}
        {props.room.messages.map((message) => (
          <MessageRow
            key={message.seq}
            message={message}
            environmentId={props.environmentId}
            cwd={props.cwd}
          />
        ))}
        {props.room.active !== null && activeMember !== undefined ? (
          <ActiveSpeakerBubble
            environmentId={props.environmentId}
            member={activeMember}
            messageId={props.room.active.messageId}
            cwd={props.cwd}
            onActivity={scrollToEndIfStuck}
          />
        ) : null}
      </div>
    </div>
  );
}

/** The word being typed after an @ before the caret, if any. */
const mentionBefore = (text: string, caret: number) =>
  /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));

function RoomComposer(props: { room: CollabRoom; environmentId: EnvironmentId }) {
  const uiText = useUiText();
  const post = useAtomCommand(collabRooms.post, { reportFailure: false });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const match = mentionBefore(text, caret);
  const typed = match?.[2] ?? "";
  const options =
    match === null
      ? []
      : props.room.members.filter((member) =>
          member.name.toLowerCase().startsWith(typed.toLowerCase()),
        );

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

  const choose = (member: CollabRoomMember) => {
    const value = inputRef.current?.value ?? text;
    const start = caret - typed.length - 1;
    const next = `${value.slice(0, start)}@${member.name} ${value.slice(caret)}`;
    writeValue(next, start + member.name.length + 2);
  };

  const mention = (member: CollabRoomMember) => {
    const value = inputRef.current?.value ?? "";
    const gap = value === "" || /\s$/.test(value) ? "" : " ";
    const next = `${value}${gap}@${member.name} `;
    writeValue(next, next.length);
  };

  const send = async () => {
    const value = (inputRef.current?.value ?? "").trim();
    if (value === "" || sending) return;
    setSending(true);
    setProblem(null);
    const result = await post({
      environmentId: props.environmentId,
      input: { roomId: props.room.id, text: value },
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
        choose(options[Math.min(pick, options.length - 1)]!);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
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
            {options.map((member, index) => (
              <button
                key={member.name}
                type="button"
                role="option"
                aria-selected={index === pick}
                className={`flex w-full flex-col px-3 py-1.5 text-left text-sm ${
                  index === pick ? "bg-accent" : ""
                }`}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(member)}
              >
                <span className="font-medium">{member.name}</span>
                {member.strength === "" ? null : (
                  <span className="text-muted-foreground text-xs">{member.strength}</span>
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
              onClick={() => mention(member)}
            >
              @{member.name}
            </Button>
          ))}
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
    </div>
  );
}

function RoomView(props: { room: CollabRoom; environmentId: EnvironmentId }) {
  const uiText = useUiText();
  const { room } = props;
  const navigateToMainApp = useNavigateToMainApp();
  const stop = useAtomCommand(collabRooms.stop, { reportFailure: false });
  const remove = useAtomCommand(collabRooms.remove, { reportFailure: false });
  const [confirming, setConfirming] = useState(false);
  const cwd = useProjects().find(
    (project) => project.environmentId === props.environmentId && project.id === room.projectId,
  )?.workspaceRoot;
  const running = room.status === "running";
  return (
    <>
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b ps-5 pe-3">
        <h1 className="truncate text-sm font-medium" data-collab-room-title="">
          {room.title}
        </h1>
        <span
          className="text-muted-foreground shrink-0 text-xs"
          data-collab-room-status={room.status}
        >
          {running
            ? uiText("{name} is working", { name: room.active?.member ?? "" })
            : uiText("Your move")}
        </span>
        <div className="ml-auto flex items-center gap-1">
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
              void remove({ environmentId: props.environmentId, input: { roomId: room.id } }).then(
                (result) => {
                  if (result._tag === "Success") void navigateToMainApp();
                },
              );
            }}
            onBlur={() => setConfirming(false)}
          >
            <Trash2Icon />
            {confirming ? uiText("Remove? The sessions of the members stay.") : null}
          </Button>
        </div>
      </header>
      <div className="flex shrink-0 flex-wrap gap-2 border-b px-5 py-2">
        {room.members.map((member) => (
          <MemberChip
            key={member.name}
            environmentId={props.environmentId}
            room={room}
            member={member}
          />
        ))}
      </div>
      <Timeline room={room} environmentId={props.environmentId} cwd={cwd} />
      <RoomComposer room={room} environmentId={props.environmentId} />
    </>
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
