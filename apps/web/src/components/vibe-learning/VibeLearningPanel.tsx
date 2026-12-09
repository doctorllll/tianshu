import {
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type VibeLearningQa,
  type VibeLearningSession,
  type VibeLearningSourceKind,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import {
  BookmarkCheckIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  GraduationCapIcon,
  HistoryIcon,
  MessageSquarePlusIcon,
  NetworkIcon,
  RefreshCwIcon,
  RepeatIcon,
  SendIcon,
  Settings2Icon,
  SquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { TraitsPicker } from "~/components/chat/TraitsPicker";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import {
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
  selectsPlanAgent,
} from "~/modelSelection";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  useVibeLearningKnowledge,
  useVibeLearningSessions,
  vibeLearning,
} from "~/state/vibeLearning";
import { useTextGenerationTargets } from "~/textGenerators";

import { VibeLearningDiagram } from "./VibeLearningDiagram";

type PanelTab = "current" | "history" | "models";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

function modelSummary(
  selection: ModelSelection | null | undefined,
  entries: ReadonlyArray<{ readonly instanceId: string; readonly displayName: string }>,
): string {
  if (!selection) return "";
  const entry = entries.find((item) => item.instanceId === selection.instanceId);
  return entry ? `${entry.displayName} · ${selection.model}` : selection.model;
}

function withBlockKeys(qa: VibeLearningQa) {
  const counts = new Map<string, number>();
  return qa.blocks.map((block, index) => {
    const base = `${qa.id}:${block.t}:${block.t === "text" ? "text" : block.kind}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return {
      key: `${base}#${seen}`,
      index,
      block,
    };
  });
}

export function VibeLearningPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly sourceKind: VibeLearningSourceKind;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly defaultModelSelection: ModelSelection | null;
  readonly cwd?: string | null | undefined;
  readonly activeSessionId?: string | null | undefined;
  readonly onSelectSession?: ((sessionId: string | null) => void) | undefined;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const settings = useEnvironmentSettings(props.environmentId);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const providers = useEnvironmentProviders().get(props.environmentId) ?? NO_PROVIDERS;
  const sessions = useVibeLearningSessions(props.environmentId);
  const { nodes: knowledgeNodes } = useVibeLearningKnowledge(props.environmentId);

  const startCmd = useAtomCommand(vibeLearning.start, { reportFailure: false });
  const askCmd = useAtomCommand(vibeLearning.ask, { reportFailure: false });
  const stopCmd = useAtomCommand(vibeLearning.stop, { reportFailure: false });
  const toggleKeptCmd = useAtomCommand(vibeLearning.toggleKept, { reportFailure: false });
  const removeCmd = useAtomCommand(vibeLearning.remove, { reportFailure: false });
  const saveConceptCmd = useAtomCommand(vibeLearning.saveConcept, { reportFailure: false });

  const targets = useTextGenerationTargets({
    environmentId: props.environmentId,
    settings,
    providers,
    projectId: null,
    selections: [settings.vibeLearningModelSelection, props.defaultModelSelection],
  });

  const configuredSelection = settings.vibeLearningModelSelection;
  const resolvedFallback = resolveAppModelSelectionState(
    {
      ...settings,
      textGenerationModelSelection:
        props.defaultModelSelection ?? settings.textGenerationModelSelection,
    },
    targets.providers,
  );
  const effectiveSelection = configuredSelection ?? resolvedFallback;
  const effectiveInstance = targets.entries.find(
    (entry) => entry.instanceId === effectiveSelection.instanceId,
  );
  const modelOptionsByInstance = getTextGenerationModelOptionsByInstance(
    settings,
    targets.providers,
    effectiveSelection.instanceId,
    effectiveSelection.model,
  );

  const [tab, setTab] = useState<PanelTab>("current");
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const [followUpText, setFollowUpText] = useState("");
  const [anchorText, setAnchorText] = useState<string | null>(null);
  const [selectionPrompt, setSelectionPrompt] = useState<string | null>(null);
  const [retellTargetQaId, setRetellTargetQaId] = useState<string | null>(null);
  const [retellInput, setRetellInput] = useState("");
  const [editingDraftQaId, setEditingDraftQaId] = useState<string | null>(null);
  const [draftTitleInput, setDraftTitleInput] = useState("");
  const [draftDomainInput, setDraftDomainInput] = useState("");
  const [draftSummaryInput, setDraftSummaryInput] = useState("");
  const [historyFilter, setHistoryFilter] = useState("");
  const [showAllSources, setShowAllSources] = useState(false);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const followUpInputRef = useRef<HTMLTextAreaElement>(null);

  const sourceSessions = sessions.filter(
    (session) => session.sourceKind === props.sourceKind && session.sourceId === props.sourceId,
  );
  const activeSession: VibeLearningSession | null =
    (props.activeSessionId
      ? sessions.find((session) => session.id === props.activeSessionId)
      : undefined) ??
    sourceSessions[0] ??
    sessions[0] ??
    null;

  const isStreaming = activeSession?.qas.some((qa) => qa.status === "streaming") ?? false;

  const mentalModels = sessions.flatMap((session) =>
    session.qas.flatMap((qa) =>
      qa.blocks.flatMap((block, blockIndex) =>
        block.t === "view" &&
        (block.kind === "draw" || block.kind === "steps") &&
        block.keptAt != null
          ? [{ session, qa, blockIndex, block, keptAt: block.keptAt }]
          : [],
      ),
    ),
  );

  const selectSession = (sessionId: string | null) => {
    props.onSelectSession?.(sessionId);
    setTab("current");
  };

  const sendFollowUp = () => {
    const trimmed = followUpText.trim();
    if (!activeSession || !trimmed) return;
    setFollowUpText("");
    const currentAnchor = anchorText;
    setAnchorText(null);
    setSelectionPrompt(null);
    void askCmd({
      environmentId: props.environmentId,
      input: {
        sessionId: activeSession.id,
        question: trimmed,
        mode: "followup",
        ...(currentAnchor ? { anchorText: currentAnchor } : {}),
        modelSelection: effectiveSelection,
        cwd: props.cwd ?? null,
      },
    });
  };

  const sendRetell = (targetQaId: string) => {
    const trimmed = retellInput.trim();
    if (!activeSession || !trimmed) return;
    setRetellInput("");
    setRetellTargetQaId(null);
    void askCmd({
      environmentId: props.environmentId,
      input: {
        sessionId: activeSession.id,
        question: trimmed,
        mode: "retell",
        retellOfQaId: targetQaId,
        modelSelection: effectiveSelection,
        cwd: props.cwd ?? null,
      },
    });
  };

  const regenerateCurrent = () => {
    if (!activeSession) return;
    void startCmd({
      environmentId: props.environmentId,
      input: {
        sourceKind: activeSession.sourceKind,
        sourceId: activeSession.sourceId,
        sourceMessageId: activeSession.sourceMessageId ?? null,
        sourceTitle: activeSession.sourceTitle,
        selectedText: activeSession.selectedText,
        surroundingContext: activeSession.surroundingContext,
        modelSelection: effectiveSelection,
        cwd: props.cwd ?? null,
      },
    }).then((result) => {
      if (result._tag === "Success") {
        selectSession(result.value.sessionId);
      }
    });
  };

  const handleCardMouseUp = () => {
    const native = window.getSelection();
    const text = native?.toString().trim() ?? "";
    if (text.length >= 2 && text.length <= 800) {
      setSelectionPrompt(text);
    } else {
      setSelectionPrompt(null);
    }
  };

  const visibleHistorySessions = (showAllSources ? sessions : sourceSessions).filter((session) => {
    const needle = historyFilter.trim().toLowerCase();
    if (!needle) return true;
    return (
      session.title.toLowerCase().includes(needle) ||
      session.selectedText.toLowerCase().includes(needle) ||
      session.sourceTitle.toLowerCase().includes(needle)
    );
  });

  const renderQaCard = (session: VibeLearningSession, qa: VibeLearningQa) => {
    const modeLabel =
      qa.mode === "retell"
        ? uiText("Teach-back check")
        : qa.mode === "followup"
          ? uiText("Follow-up")
          : uiText("Visual guide");
    const qaModelLabel = modelSummary(qa.modelSelection, targets.entries);
    return (
      <div
        key={qa.id}
        className="flex flex-col gap-2.5 rounded-xl border border-border/75 bg-card/45 p-3"
        onMouseUp={handleCardMouseUp}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-2xs">
          <span
            className={cn(
              "rounded px-1.5 py-0.5 font-medium",
              qa.mode === "retell"
                ? "bg-warning-surface text-foreground"
                : qa.mode === "followup"
                  ? "bg-muted text-muted-foreground"
                  : "bg-primary/15 text-primary",
            )}
          >
            {modeLabel}
          </span>
          {qaModelLabel ? (
            <span className="max-w-44 truncate text-muted-foreground">{qaModelLabel}</span>
          ) : null}
          {qa.status === "streaming" ? (
            <span className="ml-auto inline-flex items-center gap-1 text-primary">
              <Spinner className="size-3" />
              {uiText("Drawing...")}
            </span>
          ) : qa.status === "stopped" ? (
            <span className="ml-auto text-muted-foreground">{uiText("Stopped")}</span>
          ) : null}
        </div>

        {qa.mode !== "explain" ? (
          <div className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-xs text-foreground">
            {qa.anchorText ? (
              <p className="mb-1 border-l-2 border-primary/60 pl-2 text-2xs text-muted-foreground line-clamp-2">
                {qa.anchorText}
              </p>
            ) : null}
            <p className="whitespace-pre-wrap">{qa.question}</p>
          </div>
        ) : null}

        {qa.error ? (
          <p className="rounded-lg bg-destructive/12 px-2.5 py-2 text-xs text-destructive">
            {qa.error}
          </p>
        ) : null}

        <div className="flex flex-col gap-2.5">
          {withBlockKeys(qa).map(({ key, index: blockIndex, block }) =>
            block.t === "text" ? (
              <div key={key} className="text-xs leading-relaxed">
                <ChatMarkdown
                  text={block.md}
                  cwd={props.cwd ?? undefined}
                  environmentId={props.environmentId}
                  isStreaming={qa.status === "streaming"}
                />
              </div>
            ) : (
              <VibeLearningDiagram
                key={key}
                block={block}
                onToggleKeep={
                  block.kind === "draw" || block.kind === "steps"
                    ? () =>
                        void toggleKeptCmd({
                          environmentId: props.environmentId,
                          input: {
                            sessionId: session.id,
                            qaId: qa.id,
                            blockIndex,
                            kept: !block.keptAt,
                          },
                        })
                    : undefined
                }
              />
            ),
          )}
        </div>

        {qa.status === "completed" && qa.mode !== "retell" ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Button
              type="button"
              size="xs"
              variant={retellTargetQaId === qa.id ? "secondary" : "ghost"}
              data-vl-retell-toggle={qa.id}
              onClick={() => setRetellTargetQaId((current) => (current === qa.id ? null : qa.id))}
            >
              <RepeatIcon className="size-3" />
              {uiText("Feynman teach-back")}
            </Button>
          </div>
        ) : null}

        {qa.status === "completed" && qa.knowledgeDraft ? (
          <div
            className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background/60 p-2.5 text-xs"
            data-vl-knowledge-capture={qa.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 rounded bg-primary/12 px-1.5 py-0.5 text-2xs font-medium text-primary">
                  {qa.knowledgeDraft.domain}
                </span>
                <span className="truncate font-medium text-foreground">
                  {qa.knowledgeDraft.title}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {qa.knowledgeDraft.savedNodeId ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() =>
                      void navigate({
                        to: "/learning",
                        search: { node: qa.knowledgeDraft!.savedNodeId! },
                      })
                    }
                  >
                    <CheckIcon className="size-3 text-success" />
                    {uiText("Saved · View in graph")}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        if (editingDraftQaId === qa.id) {
                          setEditingDraftQaId(null);
                          return;
                        }
                        setDraftTitleInput(qa.knowledgeDraft!.title);
                        setDraftDomainInput(qa.knowledgeDraft!.domain);
                        setDraftSummaryInput(qa.knowledgeDraft!.summary);
                        setEditingDraftQaId(qa.id);
                      }}
                    >
                      {editingDraftQaId === qa.id ? uiText("Cancel") : uiText("Edit")}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void saveConceptCmd({
                          environmentId: props.environmentId,
                          input: {
                            sessionId: session.id,
                            qaId: qa.id,
                            ...(editingDraftQaId === qa.id
                              ? {
                                  ...(draftTitleInput.trim()
                                    ? { title: draftTitleInput.trim() }
                                    : {}),
                                  domain: draftDomainInput.trim() || uiText("General knowledge"),
                                  summary: draftSummaryInput.trim(),
                                }
                              : {}),
                          },
                        }).then((result) => {
                          if (result._tag === "Success") {
                            setEditingDraftQaId(null);
                          }
                        })
                      }
                    >
                      <BookmarkCheckIcon className="size-3" />
                      {qa.knowledgeDraft.mergeIntoNodeId
                        ? uiText("Merge into graph")
                        : uiText("Save to graph")}
                    </Button>
                  </>
                )}
              </div>
            </div>
            {editingDraftQaId === qa.id ? (
              <div className="flex flex-col gap-1.5 pt-1">
                <Input
                  size="sm"
                  value={draftTitleInput}
                  placeholder={uiText("Concept title")}
                  onChange={(e) => setDraftTitleInput(e.currentTarget.value)}
                />
                <Input
                  size="sm"
                  value={draftDomainInput}
                  placeholder={uiText("Domain")}
                  onChange={(e) => setDraftDomainInput(e.currentTarget.value)}
                />
                <Input
                  size="sm"
                  value={draftSummaryInput}
                  placeholder={uiText("One-line essence...")}
                  onChange={(e) => setDraftSummaryInput(e.currentTarget.value)}
                />
              </div>
            ) : (
              <>
                <p className="line-clamp-2 text-2xs text-muted-foreground">
                  {qa.knowledgeDraft.summary}
                </p>
                {qa.knowledgeDraft.suggestedLinks.length > 0 ? (
                  <p className="truncate text-2xs text-muted-foreground">
                    {uiText("Links: {targets}", {
                      targets: qa.knowledgeDraft.suggestedLinks
                        .map((link) => link.targetTitle)
                        .join(" · "),
                    })}
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {retellTargetQaId === qa.id ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/70 p-2.5">
            <p className="text-2xs text-muted-foreground">
              {uiText(
                "Explain the model in your own words. AI will draw your mental model alongside corrections.",
              )}
            </p>
            <textarea
              rows={3}
              value={retellInput}
              placeholder={uiText("Write how you understand it...")}
              className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
              onChange={(event) => setRetellInput(event.currentTarget.value)}
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setRetellTargetQaId(null)}
              >
                {uiText("Cancel")}
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={!retellInput.trim()}
                onClick={() => sendRetell(qa.id)}
              >
                {uiText("Compare my model")}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-vibe-learning-panel="">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 px-3 py-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant={tab === "current" ? "secondary" : "ghost"}
            data-vl-tab="current"
            onClick={() => setTab("current")}
          >
            <GraduationCapIcon className="size-3.5" />
            {uiText("Current")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={tab === "history" ? "secondary" : "ghost"}
            data-vl-tab="history"
            onClick={() => setTab("history")}
          >
            <HistoryIcon className="size-3.5" />
            {uiText("History")}
            {sessions.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
                {sessions.length}
              </span>
            ) : null}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={tab === "models" ? "secondary" : "ghost"}
            data-vl-tab="models"
            onClick={() => setTab("models")}
          >
            <BookmarkIcon className="size-3.5" />
            {uiText("Mental models")}
            {mentalModels.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
                {mentalModels.length}
              </span>
            ) : null}
          </Button>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-vl-open-hub=""
                  onClick={() => void navigate({ to: "/learning" })}
                >
                  <NetworkIcon className="size-3" />
                  <ExternalLinkIcon className="size-2.5" />
                  {knowledgeNodes.length > 0 ? (
                    <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
                      {knowledgeNodes.length}
                    </span>
                  ) : null}
                </Button>
              }
            />
            <TooltipPopup>{uiText("Open Knowledge Graph")}</TooltipPopup>
          </Tooltip>
          <div className="relative">
            <Button
              type="button"
              size="xs"
              variant={configuredSelection ? "secondary" : "outline"}
              data-vl-model-trigger=""
              onClick={() => setModelPopoverOpen((current) => !current)}
            >
              <Settings2Icon className="size-3" />
              <span className="max-w-36 truncate">
                {configuredSelection === null
                  ? uiText("Follow chat ({model})", { model: effectiveSelection.model })
                  : modelSummary(configuredSelection, targets.entries)}
              </span>
            </Button>
          </div>
        </div>
      </div>

      {modelPopoverOpen ? (
        <div className="flex flex-col gap-2 border-b border-border/70 bg-muted/35 px-3 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">{uiText("Vibe Learning LLM")}</span>
            <div className="flex items-center gap-1">
              {configuredSelection !== null ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => updateSettings({ vibeLearningModelSelection: null })}
                >
                  {uiText("Follow current conversation")}
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  void navigate({
                    to: "/settings/providers",
                    search: { environmentId: props.environmentId },
                  })
                }
              >
                {uiText("Configure API")}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <ProviderModelPicker
              environmentId={props.environmentId}
              activeInstanceId={effectiveSelection.instanceId}
              model={effectiveSelection.model}
              lockedProvider={null}
              instanceEntries={targets.entries}
              modelOptionsByInstance={modelOptionsByInstance}
              onOpenProviderSetup={(instanceId: ProviderInstanceId) =>
                void navigate({
                  to: "/settings/providers",
                  search: { environmentId: props.environmentId, instanceId },
                })
              }
              onInstanceModelChange={(instanceId, model) =>
                updateSettings({
                  vibeLearningModelSelection: pickModelSelection(
                    effectiveSelection,
                    instanceId,
                    model,
                  ),
                })
              }
            />
            {effectiveInstance ? (
              <TraitsPicker
                provider={effectiveInstance.driverKind}
                models={effectiveInstance.models}
                model={effectiveSelection.model}
                modelOptions={effectiveSelection.options ?? []}
                allowPromptInjectedEffort={false}
                includePlanAgent={selectsPlanAgent(effectiveSelection.options ?? [])}
                onModelOptionsChange={(nextOptions) =>
                  updateSettings({
                    vibeLearningModelSelection: createModelSelection(
                      effectiveSelection.instanceId,
                      effectiveSelection.model,
                      nextOptions,
                    ),
                  })
                }
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {tab === "current" ? (
        activeSession === null ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
            <GraduationCapIcon className="size-7 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">{uiText("Vibe Learning")}</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {uiText(
                "Select any passage in an assistant response and right-click → Vibe Learning to get a structured visual explanation here.",
              )}
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2 border-b border-border/60 bg-muted/20 px-3 py-2">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                onClick={() => setQuoteExpanded((current) => !current)}
              >
                <ChevronRightIcon
                  className={cn(
                    "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
                    quoteExpanded ? "rotate-90" : "",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-2xs font-medium text-muted-foreground">
                    {activeSession.sourceTitle || uiText("Selected passage")}
                  </p>
                  <p
                    className={cn(
                      "text-xs text-foreground/90",
                      quoteExpanded ? "whitespace-pre-wrap" : "line-clamp-2",
                    )}
                  >
                    {activeSession.selectedText}
                  </p>
                </div>
              </button>
              <div className="flex shrink-0 items-center gap-0.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={uiText("Regenerate explanation")}
                        onClick={regenerateCurrent}
                      />
                    }
                  >
                    <RefreshCwIcon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipPopup side="bottom">{uiText("Regenerate explanation")}</TooltipPopup>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label={uiText("Delete learning session")}
                        onClick={() =>
                          void removeCmd({
                            environmentId: props.environmentId,
                            input: { sessionId: activeSession.id },
                          })
                        }
                      />
                    }
                  >
                    <Trash2Icon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipPopup side="bottom">{uiText("Delete learning session")}</TooltipPopup>
                </Tooltip>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-3 py-3">
              <div className="flex flex-col gap-3">
                {activeSession.qas.map((qa) => renderQaCard(activeSession, qa))}
              </div>
            </div>

            {selectionPrompt ? (
              <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-primary/8 px-3 py-1.5 text-xs">
                <span className="truncate text-muted-foreground">{selectionPrompt}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => {
                    setAnchorText(selectionPrompt);
                    setSelectionPrompt(null);
                    window.getSelection()?.removeAllRanges();
                    followUpInputRef.current?.focus();
                  }}
                >
                  <MessageSquarePlusIcon className="size-3" />
                  {uiText("Ask about selection")}
                </Button>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5 border-t border-border/70 bg-background px-3 py-2.5">
              {anchorText ? (
                <div className="flex items-center justify-between gap-2 rounded-md bg-muted/60 px-2 py-1 text-2xs">
                  <span className="truncate text-muted-foreground">{anchorText}</span>
                  <button
                    type="button"
                    aria-label={uiText("Clear quoted passage")}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                    onClick={() => setAnchorText(null)}
                  >
                    <XIcon className="size-3" />
                  </button>
                </div>
              ) : null}
              <div className="flex items-end gap-1.5">
                <textarea
                  ref={followUpInputRef}
                  rows={2}
                  value={followUpText}
                  placeholder={uiText("Ask a follow-up question...")}
                  className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-card/50 px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
                  onChange={(event) => setFollowUpText(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      sendFollowUp();
                    }
                  }}
                />
                {isStreaming ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-vl-stop=""
                    onClick={() =>
                      void stopCmd({
                        environmentId: props.environmentId,
                        input: { sessionId: activeSession.id },
                      })
                    }
                  >
                    <SquareIcon className="size-3.5" />
                    {uiText("Stop")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!followUpText.trim()}
                    data-vl-send=""
                    onClick={sendFollowUp}
                  >
                    <SendIcon className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </>
        )
      ) : tab === "history" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
          <div className="flex items-center gap-2">
            <Input
              size="sm"
              value={historyFilter}
              placeholder={uiText("Filter learning history...")}
              aria-label={uiText("Filter learning history")}
              onChange={(event) => setHistoryFilter(event.currentTarget.value)}
            />
            <Button
              type="button"
              size="xs"
              variant={showAllSources ? "secondary" : "outline"}
              onClick={() => setShowAllSources((current) => !current)}
            >
              {showAllSources ? uiText("All threads") : uiText("This thread")}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
            {visibleHistorySessions.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                {uiText("No learning sessions yet.")}
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {visibleHistorySessions.map((session) => (
                  <div
                    key={session.id}
                    className={cn(
                      "flex items-start justify-between gap-2 rounded-lg border px-2.5 py-2",
                      activeSession?.id === session.id
                        ? "border-primary/50 bg-primary/8"
                        : "border-border/70 bg-card/40 hover:bg-accent/50",
                    )}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => selectSession(session.id)}
                    >
                      <p className="truncate text-xs font-medium text-foreground">
                        {session.title}
                      </p>
                      <p className="truncate text-2xs text-muted-foreground">
                        {session.sourceTitle} ·{" "}
                        {uiText("{count} rounds", { count: session.qas.length })}
                      </p>
                    </button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={uiText("Delete learning session")}
                      onClick={() =>
                        void removeCmd({
                          environmentId: props.environmentId,
                          input: { sessionId: session.id },
                        })
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both p-3">
          {mentalModels.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <BookmarkCheckIcon className="size-6 text-muted-foreground/60" />
              <p className="text-xs text-muted-foreground">
                {uiText("Bookmark any diagram to build your mental model library.")}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {mentalModels.map((entry) => (
                <div
                  key={`${entry.session.id}:${entry.qa.id}:${entry.blockIndex}`}
                  className="flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <button
                      type="button"
                      className="truncate text-2xs font-medium text-primary hover:underline"
                      onClick={() => selectSession(entry.session.id)}
                    >
                      {entry.session.title}
                    </button>
                  </div>
                  <VibeLearningDiagram
                    block={entry.block}
                    onToggleKeep={() =>
                      void toggleKeptCmd({
                        environmentId: props.environmentId,
                        input: {
                          sessionId: entry.session.id,
                          qaId: entry.qa.id,
                          blockIndex: entry.blockIndex,
                          kept: false,
                        },
                      })
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
