import { useInteractionCopy } from "../../i18n/useInteractionCopy";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  derivePendingThreadRequests,
  fullAccessOverrideExplanation,
  seedUserInputDraftAnswers,
  type PendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  type CollabRoom,
  type CollabRoomMember,
  type EnvironmentId,
  type ModelSelection,
  type RunId,
  type ServerProvider,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  AtSignIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FileDiffIcon,
  MessageCircleQuestionIcon,
  Trash2Icon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { type CSSProperties, lazy, Suspense, useState } from "react";

import { ArtifactWall } from "~/components/chat/ArtifactWall";
import { ComposerPendingApprovalActions } from "~/components/chat/ComposerPendingApprovalActions";
import { InspectorTabBar } from "~/components/chat/InspectorTabBar";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { ThreadPlanPanel } from "~/components/chat/ThreadPlanPanel";
import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Input } from "~/components/ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useDiffPanelStore } from "~/diffPanelStore";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import { derivePendingUserInputProgress } from "~/pendingUserInput";
import { useRightPanelStore } from "~/rightPanelStore";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import {
  activeTurnsOf,
  extractMemberChangedFiles,
  latestMemberActivity,
  memberDiffRevealPath,
  memberReplyCount,
  mergeRoomChangedFiles,
  type RoomChangedFile,
} from "./collabRoomLive";

const VibeLearningPanel = lazy(() =>
  import("~/components/vibe-learning/VibeLearningPanel").then((module) => ({
    default: module.VibeLearningPanel,
  })),
);

const ROOM_PANEL_TABS = ["members", "changes", "plans", "artifacts", "learn"] as const;
export type RoomPanelTab = (typeof ROOM_PANEL_TABS)[number];
const RoomPanelTabSchema = Schema.Literals(ROOM_PANEL_TABS);
const TAB_STORAGE_KEY = "tianshu.collabRoom.panelTab.v1";
const WIDTH_STORAGE_KEY = "tianshu.collabRoom.panelWidth.v1";
const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const NO_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };

/** The pending approvals and questions of each member, in member order (from their thread structures). */
export function memberRequestsOf(
  structures: ReadonlyArray<EnvironmentThreadStructure | null>,
): ReadonlyArray<PendingThreadRequests> {
  return structures.map((structure) =>
    structure === null ? NO_REQUESTS : derivePendingThreadRequests(structure.projection),
  );
}

/** Opens one member's diff of a file, in that member's own session. */
function useOpenMemberDiff(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  return (member: CollabRoomMember, runId: RunId | null, path: string) => {
    const ref = scopeThreadRef(environmentId, member.threadId);
    if (runId !== null) {
      useDiffPanelStore.getState().selectTurn(ref, runId, memberDiffRevealPath(path));
    }
    useRightPanelStore.getState().open(ref, "diff");
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
}

function MemberApproval(props: {
  environmentId: EnvironmentId;
  member: CollabRoomMember;
  approval: ThreadPendingApproval;
}) {
  const copy = useInteractionCopy();
  const uiText = useUiText();
  const messages = useMessages();
  const canRespond = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = props;
  return (
    <div
      className="border-warning/50 bg-warning-surface mt-2 rounded-md border p-2 text-xs"
      data-collab-room-panel-approval={props.member.name}
    >
      <p className="text-warning-foreground mb-1 font-medium">{uiText("Needs your approval")}</p>
      <pre className="max-h-32 overflow-auto font-mono text-2xs break-words whitespace-pre-wrap">
        {approval.detail || copy.kind(approval.requestKind)}
      </pre>
      {approval.reason ? (
        <p className="text-muted-foreground mt-1">{copy.reason(approval.reason)}</p>
      ) : null}
      {approval.fullAccessOverride ? (
        <p className="text-muted-foreground mt-1">
          {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
        </p>
      ) : null}
      {approval.responseCapability !== "live" ? (
        <p className="text-warning mt-1">
          {uiText("The agent process is gone; stop or restart the member to respond.")}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <ComposerPendingApprovalActions
          presentation="inline"
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || responding) return;
            setResponding(true);
            setError(null);
            const result = await respond({
              environmentId: props.environmentId,
              input: { threadId: props.member.threadId, requestId, decision },
            });
            if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
              const failure = squashAtomCommandFailure(result);
              setError(
                failure instanceof Error
                  ? failure.message
                  : uiText("Failed to submit approval decision."),
              );
            }
            setResponding(false);
            return result;
          }}
        />
      </div>
      {error !== null ? (
        <p role="alert" className="text-destructive mt-1">
          {copy.error(error)}
        </p>
      ) : null}
    </div>
  );
}

function MemberQuestion(props: {
  environmentId: EnvironmentId;
  member: CollabRoomMember;
  userInput: ThreadPendingUserInput;
  onOpenSession: () => void;
}) {
  const copy = useInteractionCopy();
  const uiText = useUiText();
  const canRespond = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [draftAnswers, setDraftAnswers] = useState<Record<string, PendingUserInputDraftAnswer>>(
    () => seedUserInputDraftAnswers(props.userInput.questions, {}),
  );
  const [questionIndex, setQuestionIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const questions = props.userInput.questions;
  const seededDrafts = seedUserInputDraftAnswers(questions, draftAnswers);
  const progress = derivePendingUserInputProgress(questions, seededDrafts, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const isResumable = props.userInput.responseCapability !== "not_resumable";
  const builtAnswers = buildPendingUserInputAnswers(questions, seededDrafts);
  const disabled = !canRespond || submitting || !isResumable;

  const submit = async () => {
    if (disabled || builtAnswers === null) return;
    setSubmitting(true);
    setError(null);
    const result = await respond({
      environmentId: props.environmentId,
      input: {
        threadId: props.member.threadId,
        requestId: props.userInput.requestId,
        answers: builtAnswers,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : uiText("Failed to submit answer."));
    }
    setSubmitting(false);
  };

  const handleDismiss = async () => {
    if (!canRespond || submitting || !props.userInput.dismissible) return;
    setSubmitting(true);
    setError(null);
    const result = await dismiss({
      environmentId: props.environmentId,
      input: {
        threadId: props.member.threadId,
        requestId: props.userInput.requestId,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : uiText("Failed to dismiss question."));
    }
    setSubmitting(false);
  };

  return (
    <div
      className="border-warning/50 bg-warning-surface mt-2 rounded-md border p-2 text-xs"
      data-collab-room-panel-question={props.member.name}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-warning-foreground flex items-center gap-1 font-medium">
          <MessageCircleQuestionIcon className="size-3.5 shrink-0" />
          {uiText("Has a question for you")}
        </p>
        {questions.length > 1 ? (
          <span className="text-muted-foreground tabular-nums text-2xs">
            {progress.questionIndex + 1} / {questions.length}
          </span>
        ) : null}
      </div>
      {activeQuestion !== null ? (
        <div className="flex flex-col gap-1.5">
          {activeQuestion.header ? (
            <p className="text-muted-foreground text-2xs font-medium">
              {copy.header(activeQuestion.header)}
            </p>
          ) : null}
          <p className="text-foreground whitespace-pre-wrap break-words">
            {copy.prompt(activeQuestion.question)}
          </p>
          {activeQuestion.options.length > 0 ? (
            <div className="flex flex-col gap-1">
              {activeQuestion.options.map((option) => {
                const optionValue = option.value ?? option.label;
                const selected =
                  !progress.usingCustomAnswer &&
                  progress.selectedOptionValues.includes(optionValue);
                return (
                  <button
                    key={optionValue}
                    type="button"
                    aria-pressed={selected}
                    disabled={disabled}
                    data-collab-room-question-option={optionValue}
                    className={cn(
                      "rounded-md border px-2 py-1 text-left transition-colors",
                      selected
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border/80 bg-background/70 text-foreground/85 hover:bg-background",
                      disabled && "cursor-not-allowed opacity-50",
                    )}
                    onClick={() => {
                      setError(null);
                      setDraftAnswers((current) => ({
                        ...current,
                        [activeQuestion.id]: togglePendingUserInputOptionSelection(
                          activeQuestion,
                          current[activeQuestion.id],
                          optionValue,
                        ),
                      }));
                    }}
                  >
                    <span className="block font-medium">{copy.option(option)}</span>
                    {option.description && option.description !== option.label ? (
                      <span className="text-muted-foreground block text-2xs">
                        {copy.description(option.description)}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
          {activeQuestion.allowCustomAnswer !== false || activeQuestion.options.length === 0 ? (
            <Input
              size="compact"
              value={progress.customAnswer}
              disabled={disabled}
              aria-label={uiText("Your answer")}
              placeholder={uiText("Type your answer...")}
              data-collab-room-question-input={props.member.name}
              onChange={(event) => {
                const nextValue = event.currentTarget.value;
                setError(null);
                setDraftAnswers((current) => ({
                  ...current,
                  [activeQuestion.id]: setPendingUserInputCustomAnswer(
                    activeQuestion,
                    current[activeQuestion.id],
                    nextValue,
                  ),
                }));
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  builtAnswers !== null &&
                  !disabled
                ) {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          ) : null}
        </div>
      ) : null}
      {!isResumable ? (
        <p className="text-warning mt-1.5">
          {uiText("The agent process is gone; stop or restart the member to respond.")}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {questions.length > 1 ? (
          <>
            <Button
              size="xs"
              variant="outline"
              disabled={progress.questionIndex === 0 || submitting}
              onClick={() => setQuestionIndex(Math.max(0, progress.questionIndex - 1))}
            >
              {uiText("Previous")}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={progress.isLastQuestion || submitting}
              onClick={() =>
                setQuestionIndex(Math.min(questions.length - 1, progress.questionIndex + 1))
              }
            >
              {uiText("Next")}
            </Button>
          </>
        ) : null}
        <Button
          size="xs"
          disabled={disabled || builtAnswers === null}
          data-collab-room-question-submit={props.member.name}
          onClick={() => void submit()}
        >
          {uiText("Submit answer")}
        </Button>
        {props.userInput.dismissible ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={!canRespond || submitting}
            data-collab-room-question-dismiss={props.member.name}
            onClick={() => void handleDismiss()}
          >
            {uiText("Dismiss")}
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" className="ml-auto" onClick={props.onOpenSession}>
          {uiText("Open session")}
        </Button>
      </div>
      {error !== null ? (
        <p role="alert" className="text-destructive mt-1">
          {copy.error(error)}
        </p>
      ) : null}
    </div>
  );
}

function MemberCard(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  member: CollabRoomMember;
  structure: EnvironmentThreadStructure | null;
  requests: PendingThreadRequests;
  cwd: string | undefined;
  canRemove: boolean;
  onMention: (name: string) => void;
  onRemove: (name: string) => void;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const providers = useEnvironmentProviders().get(props.environmentId) ?? NO_PROVIDERS;
  const ref = scopeThreadRef(props.environmentId, props.member.threadId);
  const shell = useThreadShell(ref);
  const provider = providers.find((item) => item.instanceId === shell?.modelSelection.instanceId);
  const model =
    provider?.models.find((item) => item.slug === shell?.modelSelection.model)?.name ??
    shell?.modelSelection.model;
  const working = activeTurnsOf(props.room).some((turn) => turn.member === props.member.name);
  const waiting = props.room.queue.includes(props.member.name);
  const { approvals, userInputs } = props.requests;
  const needsYou = approvals.length > 0 || userInputs.length > 0;
  const turnItems = props.structure?.projection.turnItems;
  const activity = working ? latestMemberActivity(turnItems) : null;
  const replies = memberReplyCount(props.room, props.member.name);
  const files = extractMemberChangedFiles(turnItems, props.cwd).length;
  const openSession = () => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  const state = needsYou ? "attention" : working ? "working" : waiting ? "waiting" : "idle";
  return (
    <section
      className={cn(
        "rounded-lg border p-3",
        needsYou ? "border-warning/60" : working ? "border-primary/50" : "border-border",
      )}
      data-collab-room-panel-member={props.member.name}
      data-state={state}
    >
      <div className="flex items-start gap-2">
        {provider === undefined ? null : (
          <ProviderInstanceIcon
            driverKind={provider.driver}
            displayName={provider.displayName ?? provider.instanceId}
            size="compact"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{props.member.name}</span>
            <span
              className={cn(
                "shrink-0 rounded px-1.5 py-0.5 text-2xs",
                state === "attention"
                  ? "bg-warning-surface text-warning-foreground font-medium"
                  : state === "working"
                    ? "bg-primary/10 text-primary"
                    : "bg-muted text-muted-foreground",
              )}
            >
              {state === "attention"
                ? approvals.length > 0
                  ? uiText("Needs your approval")
                  : uiText("Has a question for you")
                : state === "working"
                  ? uiText("working")
                  : state === "waiting"
                    ? uiText("next")
                    : uiText("Idle")}
            </span>
          </div>
          <p className="text-muted-foreground truncate text-xs">{model ?? ""}</p>
        </div>
      </div>
      {props.member.strength !== "" ? (
        <p className="text-muted-foreground mt-1.5 text-xs">{props.member.strength}</p>
      ) : null}
      {activity !== null ? (
        <p
          className="text-foreground mt-1.5 flex items-center gap-1 truncate text-xs"
          data-collab-room-panel-activity=""
        >
          <span className="bg-primary size-1.5 shrink-0 animate-pulse rounded-full" />
          <span className="truncate">{activity}</span>
        </p>
      ) : null}
      <p className="text-muted-foreground mt-1.5 text-2xs tabular-nums">
        {uiText("{count} replies", { count: replies })}
        {" · "}
        {uiText("{count} files", { count: files })}
      </p>
      {approvals.map((approval) => (
        <MemberApproval
          key={approval.requestId}
          environmentId={props.environmentId}
          member={props.member}
          approval={approval}
        />
      ))}
      {userInputs.map((userInput) => (
        <MemberQuestion
          key={userInput.requestId}
          environmentId={props.environmentId}
          member={props.member}
          userInput={userInput}
          onOpenSession={openSession}
        />
      ))}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="ghost"
          aria-label={uiText("Mention {name} in the composer", { name: props.member.name })}
          data-collab-room-panel-mention={props.member.name}
          onClick={() => props.onMention(props.member.name)}
        >
          <AtSignIcon />
          {props.member.name}
        </Button>
        <Button size="xs" variant="ghost" onClick={openSession}>
          <ExternalLinkIcon />
          {uiText("Open session")}
        </Button>
        {props.canRemove && !working ? (
          <Button
            className="ml-auto"
            size="xs"
            variant={confirmingRemove ? "destructive" : "ghost"}
            aria-label={uiText("Remove {name}", { name: props.member.name })}
            onClick={() => {
              if (!confirmingRemove) return setConfirmingRemove(true);
              props.onRemove(props.member.name);
            }}
            onBlur={() => setConfirmingRemove(false)}
          >
            <Trash2Icon />
            {confirmingRemove ? uiText("Remove {name}?", { name: props.member.name }) : null}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function ChangedFileRow(props: {
  file: RoomChangedFile;
  membersByName: ReadonlyMap<string, CollabRoomMember>;
  onOpen: (member: CollabRoomMember, runId: RunId | null, path: string) => void;
}) {
  const uiText = useUiText();
  const { file } = props;
  const slash = file.displayPath.lastIndexOf("/");
  const base = slash === -1 ? file.displayPath : file.displayPath.slice(slash + 1);
  const dir = slash === -1 ? "" : file.displayPath.slice(0, slash);
  const latest = file.members[0];
  const latestMember = latest === undefined ? undefined : props.membersByName.get(latest.name);
  return (
    <li
      className="group rounded-md px-2 py-1.5 hover:bg-accent"
      data-collab-room-panel-file={file.displayPath}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-1.5 text-left"
        disabled={latest === undefined || latestMember === undefined}
        onClick={() => {
          if (latest !== undefined && latestMember !== undefined) {
            props.onOpen(latestMember, latest.runId, file.displayPath);
          }
        }}
      >
        <FileDiffIcon className="text-muted-foreground size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-xs">
          <span className="font-medium">{base}</span>
          {dir !== "" ? <span className="text-muted-foreground"> · {dir}</span> : null}
        </span>
        {file.additions > 0 || file.deletions > 0 ? (
          <span className="shrink-0 text-2xs tabular-nums">
            <span className="text-success">+{file.additions}</span>{" "}
            <span className="text-destructive">-{file.deletions}</span>
          </span>
        ) : null}
      </button>
      <div className="mt-1 flex flex-wrap items-center gap-1 ps-5">
        {file.members.map((entry) => {
          const member = props.membersByName.get(entry.name);
          return (
            <Tooltip key={entry.name}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    className="bg-muted text-muted-foreground hover:text-foreground rounded px-1.5 py-0.5 text-2xs"
                    disabled={member === undefined}
                    data-collab-room-panel-file-member={entry.name}
                    onClick={() => {
                      if (member !== undefined) props.onOpen(member, entry.runId, file.displayPath);
                    }}
                  />
                }
              >
                {entry.name}
                {entry.count > 1 ? ` ×${entry.count}` : ""}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                {uiText("Open the diff from {name}", { name: entry.name })}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    </li>
  );
}

function ChangesTab(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  files: ReadonlyArray<RoomChangedFile>;
}) {
  const uiText = useUiText();
  const openDiff = useOpenMemberDiff(props.environmentId);
  const { files } = props;
  const membersByName = new Map(props.room.members.map((member) => [member.name, member]));
  if (files.length === 0) {
    return (
      <p className="text-muted-foreground px-4 py-6 text-center text-xs">
        {uiText("No member has changed a file yet.")}
      </p>
    );
  }
  const changes = files.reduce((sum, file) => sum + file.count, 0);
  return (
    <div className="px-2 pb-3" data-collab-room-panel-changes="">
      <p className="text-muted-foreground px-2 pb-1 text-2xs">
        {uiText("{files} files, changed {changes} times", { files: files.length, changes })}
      </p>
      <ul className="flex flex-col">
        {files.map((file) => (
          <ChangedFileRow
            key={file.displayPath}
            file={file}
            membersByName={membersByName}
            onOpen={openDiff}
          />
        ))}
      </ul>
    </div>
  );
}

function PlansTab(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  cwd: string | undefined;
}) {
  const speaking = new Set(activeTurnsOf(props.room).map((turn) => turn.member));
  return (
    <div className="flex flex-col gap-2 px-3 pb-3" data-collab-room-panel-plans="">
      {props.room.members.map((member, index) => (
        <div key={member.threadId} className="rounded-lg border">
          <Collapsible defaultOpen={speaking.size === 0 ? index === 0 : speaking.has(member.name)}>
            <CollapsibleTrigger className="group flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm font-medium">
              <ChevronRightIcon className="text-muted-foreground size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-90" />
              <span className="truncate">{member.name}</span>
              {speaking.has(member.name) ? (
                <span className="bg-primary ml-auto size-1.5 shrink-0 animate-pulse rounded-full" />
              ) : null}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="border-t px-3 py-2">
                <ThreadPlanPanel
                  environmentId={props.environmentId}
                  threadId={member.threadId}
                  cwd={props.cwd}
                />
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </div>
      ))}
    </div>
  );
}

/**
 * The room's side panel: members (status, what each is doing, approvals answered in place),
 * the files they changed (each opening its diff), their plans, and the project's artifacts.
 */
export function RoomSidePanel(props: {
  environmentId: EnvironmentId;
  room: CollabRoom;
  structures: ReadonlyArray<EnvironmentThreadStructure | null>;
  requests: ReadonlyArray<PendingThreadRequests>;
  cwd: string | undefined;
  overlay: boolean;
  canRemoveMembers: boolean;
  canAddMember: boolean;
  activeTab?: RoomPanelTab | undefined;
  onTabChange?: ((tab: RoomPanelTab) => void) | undefined;
  learnSessionId?: string | null | undefined;
  onSelectLearnSession?: ((sessionId: string | null) => void) | undefined;
  defaultLearnModelSelection?: ModelSelection | null | undefined;
  onAddMember: () => void;
  onAttachFiles?: (files: File[]) => void;
  onOpenFileInPanel?: ((path: string, line?: number) => void) | undefined;
  onClose: () => void;
  onMention: (name: string) => void;
  onRemoveMember: (name: string) => void;
}) {
  const uiText = useUiText();
  const [storedTab, setStoredTab] = useLocalStorage<RoomPanelTab, RoomPanelTab>(
    TAB_STORAGE_KEY,
    "members",
    RoomPanelTabSchema,
  );
  const tab = props.activeTab ?? storedTab;
  const setTab = (next: RoomPanelTab) => {
    setStoredTab(next);
    props.onTabChange?.(next);
  };
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey: WIDTH_STORAGE_KEY,
    defaultWidth: 360,
    minWidth: 280,
    maxWidth: 640,
    edge: "left",
  });
  const attention = props.requests.filter(
    (requests) => requests.approvals.length > 0 || requests.userInputs.length > 0,
  ).length;
  const mergedChangedFiles = mergeRoomChangedFiles(
    props.room.members.map((member, index) => ({
      name: member.name,
      files: extractMemberChangedFiles(props.structures[index]?.projection.turnItems, props.cwd),
    })),
  );
  const label = (text: string, badge: number, warn = false) => (
    <span className="inline-flex items-center gap-1">
      {text}
      {badge > 0 ? (
        <span
          className={cn(
            "rounded-full px-1 text-2xs tabular-nums",
            warn
              ? "bg-warning-surface text-warning-foreground font-medium"
              : "bg-muted text-muted-foreground",
          )}
        >
          {badge}
        </span>
      ) : null}
    </span>
  );
  const firstMember = props.room.members[0];
  return (
    <aside
      aria-label={uiText("Collaboration panel")}
      className={cn(
        "bg-background relative flex min-h-0 shrink-0 flex-col border-l",
        props.overlay ? "absolute inset-y-0 right-0 z-30 shadow-xl" : "",
      )}
      style={
        {
          [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
          width: `min(var(${RESIZABLE_WIDTH_PROPERTY}), 100%)`,
        } as CSSProperties
      }
      data-collab-room-panel=""
    >
      <RightPanelResizeHandle
        handlers={handlers}
        label={uiText("Resize collaboration panel")}
        tabIndex={0}
        aria-valuenow={width}
        aria-valuemin={280}
        aria-valuemax={640}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setWidth(width + (event.key === "ArrowLeft" ? 16 : -16));
        }}
      />
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-4 pe-2">
        <span className="text-sm font-medium">{uiText("Collaboration panel")}</span>
        <Button
          className="ml-auto"
          size="icon-xs"
          variant="ghost"
          aria-label={uiText("Close panel")}
          data-collab-room-panel-close=""
          onClick={props.onClose}
        >
          <XIcon />
        </Button>
      </div>
      <InspectorTabBar<RoomPanelTab>
        ariaLabel={uiText("Collaboration panel")}
        tabs={ROOM_PANEL_TABS}
        labels={{
          members: label(uiText("Members"), attention, true),
          changes: label(uiText("Edits"), mergedChangedFiles.length),
          plans: uiText("Plans"),
          artifacts: uiText("Artifacts"),
          learn: uiText("Learn"),
        }}
        value={tab}
        onChange={setTab}
      />
      <div
        className={cn(
          "min-h-0 flex-1",
          tab === "learn" ? "overflow-hidden" : "overflow-y-auto pt-2 scrollbar-gutter-both",
        )}
        data-collab-room-panel-tab={tab}
      >
        {tab === "members" ? (
          <div className="flex flex-col gap-2 px-3 pb-3">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                {props.room.queue.length > 0
                  ? uiText("Up next: {names}", {
                      names: props.room.queue.map((name) => `@${name}`).join(" → "),
                    })
                  : null}
              </span>
              {props.canAddMember ? (
                <Button
                  size="xs"
                  variant="outline"
                  data-collab-room-panel-add-member=""
                  onClick={props.onAddMember}
                >
                  <UserPlusIcon />
                  {uiText("Add a member")}
                </Button>
              ) : null}
            </div>
            {props.room.members.map((member, index) => (
              <MemberCard
                key={member.threadId}
                environmentId={props.environmentId}
                room={props.room}
                member={member}
                structure={props.structures[index] ?? null}
                requests={props.requests[index] ?? NO_REQUESTS}
                cwd={props.cwd}
                canRemove={props.canRemoveMembers}
                onMention={props.onMention}
                onRemove={props.onRemoveMember}
              />
            ))}
          </div>
        ) : null}
        {tab === "changes" ? (
          <ChangesTab
            environmentId={props.environmentId}
            room={props.room}
            files={mergedChangedFiles}
          />
        ) : null}
        {tab === "plans" ? (
          <PlansTab environmentId={props.environmentId} room={props.room} cwd={props.cwd} />
        ) : null}
        {tab === "artifacts" && firstMember !== undefined ? (
          <ArtifactWall
            key={firstMember.threadId}
            environmentId={props.environmentId}
            threadId={firstMember.threadId}
            onAttach={props.onAttachFiles}
            onOpenFileInPanel={props.onOpenFileInPanel}
            defaultScope="project"
            scopeSwitchable={false}
          />
        ) : null}
        {tab === "learn" ? (
          <Suspense fallback={null}>
            <VibeLearningPanel
              environmentId={props.environmentId}
              sourceKind="room"
              sourceId={props.room.id}
              sourceTitle={props.room.title}
              defaultModelSelection={props.defaultLearnModelSelection ?? null}
              cwd={props.cwd}
              activeSessionId={props.learnSessionId ?? null}
              onSelectSession={props.onSelectLearnSession}
            />
          </Suspense>
        ) : null}
      </div>
    </aside>
  );
}
