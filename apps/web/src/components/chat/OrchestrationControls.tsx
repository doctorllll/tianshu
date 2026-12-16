import type {
  EnvironmentId,
  ModelSelection,
  OrchestrationLoop,
  OrchestrationLoopMode,
  OrchestrationLoopTarget,
  ProviderInstanceId,
  RuntimeMode,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { SendHorizontalIcon, WorkflowIcon } from "lucide-react";
import { memo, useState } from "react";

import { useScratchProject } from "~/hooks/useScratchProject";
import { useUiText } from "~/i18n/useUiText";
import {
  useOrchestrationStore,
  DEFAULT_MAX_ROUNDS,
  type OrchestrationConfig,
} from "~/orchestrationStore";
import { useChildThreadInputs } from "~/state/entities";
import { orchestrationLoops } from "~/state/orchestrationLoops";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { ComposerControl, ComposerControlIcon } from "./ComposerControl";
import {
  ORCHESTRATION_PRESETS,
  buildOrchestrationPresetConfig,
  type OrchestrationPresetId,
} from "./orchestrationPresets";
import { defaultEffort, subSessionEffortControl } from "./SubSessionButton";
import { resolveCompatibleRuntimeMode, resolveRuntimeModeOption } from "./runtimeModeConfig";
import { defaultSubSessionModel, rankSubSessionAgents } from "./subSessionPrompt";

const NONE: ReadonlyArray<OrchestrationLoop> = [];
const ACTIVE = new Set(["planning", "plan_ready", "executing", "reviewing"]);
const WORKING = new Set(["executing", "reviewing"]);

export const isLoopActive = (loop: OrchestrationLoop | undefined) =>
  loop !== undefined && ACTIVE.has(loop.status);
/** The planner and executor are working on their own: the user's composer waits. */
const isLoopWorking = (loop: OrchestrationLoop | undefined) =>
  loop !== undefined && WORKING.has(loop.status);

/** The newest loop of a thread, finished or not; the server pushes every change. */
export function useThreadOrchestrationLoop(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): OrchestrationLoop | undefined {
  const query = useEnvironmentQuery(orchestrationLoops.list({ environmentId, input: {} }));
  const loops = query.data ?? NONE;
  return threadId === null
    ? undefined
    : loops
        .filter((loop) => loop.threadId === threadId)
        .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt))
        .at(-1);
}

/** Starts the plan that is waiting, the same as the bar's Start button. */
export function useLoopConfirm(environmentId: EnvironmentId, threadId: ThreadId | null) {
  const confirm = useAtomCommand(orchestrationLoops.confirm);
  return async () => {
    if (threadId === null) return;
    await confirm({ environmentId, input: { threadId } });
  };
}

export const toModelSelection = (target: OrchestrationLoopTarget): ModelSelection =>
  ({
    instanceId: target.providerInstanceId,
    model: target.model,
    ...(target.options.length > 0 ? { options: target.options } : {}),
  }) as ModelSelection;

/** On when this composer has orchestration set up; a click opens the dialog to set or change it. */
export const ComposerOrchestrationToggle = memo(function ComposerOrchestrationToggle(props: {
  composerKey: string;
  size?: "sm" | "xs";
}) {
  const uiText = useUiText();
  const size = props.size ?? "sm";
  const enabled = useOrchestrationStore((state) => props.composerKey in state.configByKey);
  const openDialog = useOrchestrationStore((state) => state.openDialog);
  return (
    <ComposerControl
      size={size}
      aria-pressed={enabled}
      aria-label={uiText("Orchestrate")}
      data-composer-orchestration={enabled ? "on" : "off"}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => openDialog(props.composerKey)}
    >
      <ComposerControlIcon icon={WorkflowIcon} size={size} />
      <span data-composer-control-label>{uiText("Orchestrate")}</span>
    </ComposerControl>
  );
});

const INHERIT = "inherit";

export function AgentModelEffortPicker(props: {
  label: string;
  providers: ReadonlyArray<ServerProvider>;
  value: OrchestrationLoopTarget | null;
  /** What an unset permission means for this role, when it is not "same as the session". */
  defaultMode?: RuntimeMode;
  onChange: (value: OrchestrationLoopTarget) => void;
}) {
  const uiText = useUiText();
  const messages = useMessages();
  const [openedAt] = useState(() => Date.now());
  const agents = rankSubSessionAgents(props.providers, openedAt).map((entry) => entry.provider);
  const agent =
    agents.find((candidate) => candidate.instanceId === props.value?.providerInstanceId) ??
    agents[0];
  const model =
    props.value !== null && agent?.models.some((item) => item.slug === props.value?.model)
      ? props.value.model
      : defaultSubSessionModel(agent);
  const control = subSessionEffortControl(agent, model);
  const savedEffort = props.value?.options.find((option) => option.id === control?.id)?.value;
  const effort = typeof savedEffort === "string" ? savedEffort : defaultEffort(control);
  const { modes } = resolveCompatibleRuntimeMode("approval-required", agent?.supportedRuntimeModes);
  const savedMode = props.value?.runtimeMode;
  const fallbackMode =
    props.defaultMode === undefined
      ? undefined
      : modes.includes(props.defaultMode)
        ? props.defaultMode
        : modes[0];
  const mode = savedMode !== undefined && modes.includes(savedMode) ? savedMode : fallbackMode;

  const emit = (
    next: ServerProvider | undefined,
    slug: string | null,
    level: string | null,
    nextMode: RuntimeMode | undefined,
  ) => {
    if (next === undefined || slug === null) return;
    const nextControl = subSessionEffortControl(next, slug);
    const chosen =
      nextControl !== undefined && nextControl.options.some((choice) => choice.id === level)
        ? level
        : defaultEffort(nextControl);
    const offered = resolveCompatibleRuntimeMode(
      "approval-required",
      next.supportedRuntimeModes,
    ).modes;
    props.onChange({
      providerInstanceId: next.instanceId as ProviderInstanceId,
      model: slug,
      options:
        nextControl !== undefined && chosen !== null ? [{ id: nextControl.id, value: chosen }] : [],
      ...(nextMode !== undefined && offered.includes(nextMode) ? { runtimeMode: nextMode } : {}),
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-orchestration-picker={props.label}>
      <Label>{props.label}</Label>
      <div className="grid grid-cols-3 gap-2">
        <Select
          value={agent?.instanceId ?? ""}
          onValueChange={(value) => {
            if (value === null) return;
            const next = agents.find((item) => item.instanceId === value);
            emit(next, defaultSubSessionModel(next), effort, mode);
          }}
        >
          <SelectTrigger aria-label={`${props.label} ${uiText("Agent")}`}>
            <SelectValue>{agent?.displayName ?? agent?.instanceId ?? ""}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {agents.map((item) => (
              <SelectItem key={item.instanceId} value={item.instanceId}>
                {item.displayName ?? item.instanceId}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Select
          value={model ?? ""}
          onValueChange={(value) => {
            if (value !== null) emit(agent, value, effort, mode);
          }}
        >
          <SelectTrigger aria-label={`${props.label} ${uiText("Model")}`}>
            <SelectValue>
              {agent?.models.find((item) => item.slug === model)?.name ?? model ?? ""}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {(agent?.models ?? []).map((item) => (
              <SelectItem key={item.slug} value={item.slug}>
                {item.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {control !== undefined ? (
          <Select
            value={effort ?? ""}
            onValueChange={(value) => {
              if (value !== null) emit(agent, model, value, mode);
            }}
          >
            <SelectTrigger aria-label={`${props.label} ${uiText("Thinking level")}`}>
              <SelectValue>
                {uiText(
                  control.options.find((choice) => choice.id === effort)?.label ?? effort ?? "",
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {control.options.map((choice) => (
                <SelectItem key={choice.id} value={choice.id}>
                  {uiText(choice.label)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : (
          <div />
        )}
      </div>
      <div className="flex items-center gap-2">
        <Label className="shrink-0">{uiText("Permissions")}</Label>
        <Select
          value={mode ?? INHERIT}
          onValueChange={(value) => {
            if (value === null) return;
            emit(agent, model, effort, value === INHERIT ? undefined : (value as RuntimeMode));
          }}
        >
          <SelectTrigger
            className="w-48"
            aria-label={`${props.label} ${uiText("Permissions")}`}
            data-orchestration-permissions={mode ?? INHERIT}
          >
            <SelectValue>
              {mode === undefined
                ? uiText("Same as the session")
                : resolveRuntimeModeOption(mode, messages).label}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {props.defaultMode === undefined ? (
              <SelectItem value={INHERIT}>{uiText("Same as the session")}</SelectItem>
            ) : null}
            {modes.map((item) => (
              <SelectItem key={item} value={item}>
                {resolveRuntimeModeOption(item, messages).label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    </div>
  );
}

const ROUND_CHOICES = ["1", "2", "3", "4", "5"] as const;

/** What the dialog and the convert-to-task dialog edit: the roles, the rounds and the gate. */
export interface OrchestrationDraft {
  readonly mode: OrchestrationLoopMode;
  readonly setMode: (value: OrchestrationLoopMode) => void;
  readonly planner: OrchestrationLoopTarget | null;
  readonly executor: OrchestrationLoopTarget | null;
  readonly explorer: OrchestrationLoopTarget | null;
  readonly setPlanner: (value: OrchestrationLoopTarget) => void;
  readonly setExecutor: (value: OrchestrationLoopTarget) => void;
  readonly setExplorer: (value: OrchestrationLoopTarget | null) => void;
  readonly rounds: string;
  readonly setRounds: (value: string) => void;
  readonly confirmPlan: boolean;
  readonly setConfirmPlan: (value: boolean) => void;
  readonly activePreset: OrchestrationPresetId | null;
  readonly applyPreset: (presetId: OrchestrationPresetId) => void;
  /** The finished choice, or null while an agent has no model to pick. */
  readonly config: OrchestrationConfig | null;
}

export function useOrchestrationDraft(
  providers: ReadonlyArray<ServerProvider>,
  saved: OrchestrationConfig | null,
): OrchestrationDraft {
  const initialDefault = saved ?? buildOrchestrationPresetConfig("advisor-trio", providers);
  const [mode, setMode] = useState<OrchestrationLoopMode>(initialDefault?.mode ?? "advisor");
  const [planner, setPlanner] = useState<OrchestrationLoopTarget | null>(
    initialDefault?.planner ?? null,
  );
  const [executor, setExecutor] = useState<OrchestrationLoopTarget | null>(
    initialDefault?.executor ?? null,
  );
  const [explorer, setExplorer] = useState<OrchestrationLoopTarget | null>(
    initialDefault?.explorer ?? null,
  );
  const [rounds, setRounds] = useState<string>(
    String(initialDefault?.maxRounds ?? DEFAULT_MAX_ROUNDS),
  );
  const [confirmPlan, setConfirmPlan] = useState(initialDefault?.confirmPlan ?? false);
  const [activePreset, setActivePreset] = useState<OrchestrationPresetId | null>(() =>
    saved === null ? "advisor-trio" : null,
  );
  const firstAgent = rankSubSessionAgents(providers, 0)[0]?.provider;
  const fallback = (): OrchestrationLoopTarget | null => {
    const model = defaultSubSessionModel(firstAgent);
    if (firstAgent === undefined || model === null) return null;
    const control = subSessionEffortControl(firstAgent, model);
    const level = defaultEffort(control);
    return {
      providerInstanceId: firstAgent.instanceId as ProviderInstanceId,
      model,
      options: control !== undefined && level !== null ? [{ id: control.id, value: level }] : [],
    };
  };
  const plannerValue = planner ?? fallback();
  const executorValue = executor ?? fallback();
  const applyPreset = (presetId: OrchestrationPresetId) => {
    const built = buildOrchestrationPresetConfig(presetId, providers);
    if (built === null) return;
    setMode(built.mode ?? "advisor");
    setPlanner(built.planner);
    setExecutor(built.executor);
    setExplorer(built.explorer ?? null);
    setRounds(String(built.maxRounds));
    setConfirmPlan(built.confirmPlan);
    setActivePreset(presetId);
  };
  return {
    mode,
    setMode: (next) => {
      setMode(next);
      setActivePreset(null);
    },
    planner: plannerValue,
    executor: executorValue,
    explorer,
    setPlanner: (value) => {
      setPlanner(value);
      setActivePreset(null);
    },
    setExecutor: (value) => {
      setExecutor(value);
      setActivePreset(null);
    },
    setExplorer: (value) => {
      setExplorer(value);
      setActivePreset(null);
    },
    rounds,
    setRounds: (value) => {
      setRounds(value);
      setActivePreset(null);
    },
    confirmPlan,
    setConfirmPlan: (value) => {
      setConfirmPlan(value);
      setActivePreset(null);
    },
    activePreset,
    applyPreset,
    config:
      plannerValue === null || executorValue === null
        ? null
        : {
            mode,
            planner: plannerValue,
            executor: executorValue,
            explorer,
            maxRounds: Number(rounds),
            confirmPlan,
          },
  };
}

/**
 * Who plans/advises, who builds (and optionally explores), how many review rounds are allowed,
 * and whether the plan waits for the user.
 */
export function OrchestrationFields(props: {
  providers: ReadonlyArray<ServerProvider>;
  draft: OrchestrationDraft;
}) {
  const uiText = useUiText();
  const { draft } = props;
  const firstAgent = rankSubSessionAgents(props.providers, 0)[0]?.provider;
  const explorerFallback = () => {
    const built = buildOrchestrationPresetConfig("advisor-trio", props.providers);
    if (built?.explorer) return built.explorer;
    const model = defaultSubSessionModel(firstAgent);
    if (firstAgent === undefined || model === null) return null;
    return {
      providerInstanceId: firstAgent.instanceId as ProviderInstanceId,
      model,
      options: [],
    };
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5" data-orchestration-presets="">
        <Label>{uiText("Presets")}</Label>
        <div className="flex flex-wrap gap-1.5">
          {ORCHESTRATION_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              size="xs"
              variant={draft.activePreset === preset.id ? "secondary" : "outline"}
              data-orchestration-preset={preset.id}
              title={uiText(preset.descriptionKey)}
              onClick={() => draft.applyPreset(preset.id)}
            >
              {uiText(preset.labelKey)}
            </Button>
          ))}
        </div>
      </div>
      <AgentModelEffortPicker
        label={
          draft.mode === "advisor" ? uiText("Advisor (reviews & unblocks)") : uiText("Planner")
        }
        providers={props.providers}
        value={draft.planner}
        onChange={draft.setPlanner}
      />
      <AgentModelEffortPicker
        label={draft.mode === "advisor" ? uiText("Builder (executes)") : uiText("Executor")}
        providers={props.providers}
        value={draft.executor}
        defaultMode="full-access"
        onChange={draft.setExecutor}
      />
      {draft.mode === "advisor" ? (
        draft.explorer !== null ? (
          <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">
                {uiText("Lightweight model for noisy file & log exploration")}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => draft.setExplorer(null)}
              >
                {uiText("Remove")}
              </Button>
            </div>
            <AgentModelEffortPicker
              label={uiText("Explorer (optional)")}
              providers={props.providers}
              value={draft.explorer}
              onChange={draft.setExplorer}
            />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">
              {uiText("Optional: add a lightweight Explorer to isolate noisy searches.")}
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-orchestration-add-explorer=""
              onClick={() => {
                const picked = explorerFallback();
                if (picked !== null) draft.setExplorer(picked);
              }}
            >
              {uiText("Add Explorer")}
            </Button>
          </div>
        )
      ) : null}
      <div className="flex items-center gap-3">
        <Label className="shrink-0">{uiText("Review rounds at most")}</Label>
        <Select
          value={draft.rounds}
          onValueChange={(value) => {
            if (value !== null) draft.setRounds(value);
          }}
        >
          <SelectTrigger className="w-24" aria-label={uiText("Review rounds at most")}>
            <SelectValue>{draft.rounds}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {ROUND_CHOICES.map((choice) => (
              <SelectItem key={choice} value={choice}>
                {choice}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={draft.confirmPlan}
          data-orchestration-confirm-plan=""
          onChange={(event) => draft.setConfirmPlan(event.currentTarget.checked)}
        />
        {uiText("Let me confirm the plan before it runs")}
      </label>
    </div>
  );
}

/**
 * The composer's dialog: choose the roles and what each may do, and whether the plan waits for
 * the user's go-ahead.
 */
export function OrchestrationDialog(props: {
  composerKey: string;
  providers: ReadonlyArray<ServerProvider>;
  /** Applies the planner's model, permissions and plan mode to the composer, once saved. */
  onEnabled: (planner: OrchestrationLoopTarget) => void;
  onDisabled: () => void;
  onStartWithPlan?: (config: OrchestrationConfig, planMarkdown: string) => void;
}) {
  const open = useOrchestrationStore((state) => state.dialogKey === props.composerKey);
  const pendingInitialPlan = useOrchestrationStore((state) => state.pendingInitialPlan);
  const saved = useOrchestrationStore(
    (state) => state.configByKey[props.composerKey] ?? state.last,
  );
  const enabled = useOrchestrationStore((state) => props.composerKey in state.configByKey);
  const closeDialog = useOrchestrationStore((state) => state.closeDialog);
  const enable = useOrchestrationStore((state) => state.enable);
  const disable = useOrchestrationStore((state) => state.disable);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeDialog();
      }}
    >
      <DialogPopup>
        {open ? (
          <OrchestrationForm
            key={props.composerKey}
            providers={props.providers}
            saved={saved}
            enabled={enabled}
            pendingInitialPlan={pendingInitialPlan}
            onCancel={closeDialog}
            onTurnOff={() => {
              disable(props.composerKey);
              props.onDisabled();
            }}
            onSave={(config) => {
              const planToStart = pendingInitialPlan;
              enable(props.composerKey, config);
              if (planToStart !== null && props.onStartWithPlan !== undefined) {
                props.onStartWithPlan(config, planToStart);
              } else {
                props.onEnabled(config.planner);
              }
            }}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function OrchestrationForm(props: {
  providers: ReadonlyArray<ServerProvider>;
  saved: OrchestrationConfig | null;
  enabled: boolean;
  pendingInitialPlan: string | null;
  onCancel: () => void;
  onTurnOff: () => void;
  onSave: (config: OrchestrationConfig) => void;
}) {
  const uiText = useUiText();
  const draft = useOrchestrationDraft(props.providers, props.saved);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{uiText("Orchestration")}</DialogTitle>
        <DialogDescription>
          {uiText(
            "Pick a preset or assign Advisor, Builder, and optional Explorer. Strong models only review and unblock, keeping context clean.",
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          {props.pendingInitialPlan !== null ? (
            <div className="rounded-md border border-info/40 bg-info/10 px-3 py-2 text-xs text-foreground">
              {uiText(
                "Ready to run your finalized plan directly; the planning step will be skipped.",
              )}
            </div>
          ) : null}
          <OrchestrationFields providers={props.providers} draft={draft} />
        </div>
      </DialogPanel>
      <DialogFooter>
        {props.enabled ? (
          <Button variant="ghost" className="mr-auto" onClick={props.onTurnOff}>
            {uiText("Turn off orchestration")}
          </Button>
        ) : null}
        <Button variant="outline" onClick={props.onCancel}>
          {uiText("Cancel")}
        </Button>
        <Button
          disabled={draft.config === null}
          onClick={() => {
            if (draft.config !== null) props.onSave(draft.config);
          }}
        >
          {props.pendingInitialPlan !== null
            ? uiText("Start orchestration")
            : uiText("Use orchestration")}
        </Button>
      </DialogFooter>
    </>
  );
}

const agentLabel = (providers: ReadonlyArray<ServerProvider>, target: OrchestrationLoopTarget) => {
  const provider = providers.find(
    (candidate) => candidate.instanceId === target.providerInstanceId,
  );
  const model = provider?.models.find((item) => item.slug === target.model)?.name ?? target.model;
  return `${provider?.displayName ?? target.providerInstanceId} · ${model}`;
};

/** What would stop the executor or make it wait, checked again while the plan is on show. */
function ExecutorFindings(props: { environmentId: EnvironmentId; threadId: ThreadId }) {
  const uiText = useUiText();
  const query = useEnvironmentQuery(
    orchestrationLoops.preflight({
      environmentId: props.environmentId,
      input: { threadId: props.threadId },
    }),
  );
  const findings = query.data?.findings ?? [];
  if (findings.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5 text-xs" data-orchestration-findings="">
      {findings.map((finding) => (
        <div
          key={finding.message}
          className={
            finding.level === "warning" ? "text-warning-foreground" : "text-muted-foreground"
          }
        >
          {uiText(finding.message)}
        </div>
      ))}
    </div>
  );
}

/**
 * The loop's state above the composer: the plan waiting for the go-ahead, the round in progress with
 * Stop, or how the loop ended.
 */
export function OrchestrationLoopBar(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  composerKey: string;
  providers: ReadonlyArray<ServerProvider>;
  /** The folder the thread works in, which is where the executor will work too. */
  cwd?: string | null;
  onKeepEditing: () => void;
}) {
  const uiText = useUiText();
  const { scratchWorkspaceRootFor } = useScratchProject();
  const navigate = useNavigate();
  const childInputs = useChildThreadInputs(scopeThreadRef(props.environmentId, props.threadId));
  const loop = useThreadOrchestrationLoop(props.environmentId, props.threadId);
  const confirm = useAtomCommand(orchestrationLoops.confirm);
  const stop = useAtomCommand(orchestrationLoops.stop);
  const steer = useAtomCommand(orchestrationLoops.steer, { reportFailure: false });
  const openDialog = useOrchestrationStore((state) => state.openDialog);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [steerText, setSteerText] = useState("");
  const [steering, setSteering] = useState(false);
  if (loop === undefined || dismissed === loop.id) return null;
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  const finished = !isLoopActive(loop);
  const canContinue = loop.status === "blocked" && loop.childThreadId !== null;
  // The executor stopped to ask for an approval or an answer, which only the user can give.
  const waiting =
    loop.status === "executing" && loop.childThreadId !== null
      ? childInputs.find((child) => child.id === loop.childThreadId)
      : undefined;
  const folder = props.cwd ?? null;
  const scratchRoot = scratchWorkspaceRootFor(props.environmentId);
  const inScratch =
    folder !== null &&
    ((scratchRoot != null && folder.startsWith(scratchRoot)) ||
      folder.includes("/.tianshu/scratch/"));
  const title =
    loop.status === "planning"
      ? uiText("Planning")
      : loop.status === "plan_ready"
        ? uiText("The plan is ready")
        : loop.status === "executing"
          ? uiText("Round {round} of {max}: executing", { round: loop.round, max: loop.maxRounds })
          : loop.status === "reviewing"
            ? uiText("Round {round} of {max}: reviewing", {
                round: loop.round,
                max: loop.maxRounds,
              })
            : loop.status === "passed"
              ? uiText("Passed")
              : loop.status === "exhausted"
                ? uiText("Not passed after the last round")
                : loop.status === "blocked"
                  ? uiText("Blocked")
                  : loop.status === "stopped"
                    ? uiText("Stopped")
                    : uiText("Stopped by an error");
  const submitSteer = () => {
    const text = steerText.trim();
    if (text === "" || steering) return;
    setSteering(true);
    void steer({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, text },
    }).then((result) => {
      setSteering(false);
      if (result._tag === "Success") {
        setSteerText("");
        toastManager.add({ type: "success", title: uiText("Sent to executor") });
      } else {
        toastManager.add({
          type: "error",
          title: uiText("Could not send to executor"),
        });
      }
    });
  };
  return (
    <div
      data-orchestration-loop={loop.status}
      className="mb-2 flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <WorkflowIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-medium">{title}</span>
        {loop.mode === "advisor" ? (
          <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-2xs">
            {uiText("Builder + Advisor")}
          </span>
        ) : null}
        <span className="ml-auto min-w-0 truncate text-muted-foreground text-xs">
          {agentLabel(props.providers, loop.planner)} → {agentLabel(props.providers, loop.executor)}
        </span>
      </div>
      {folder === null || finished ? null : (
        <div className="min-w-0 truncate text-muted-foreground text-xs">
          {uiText("The executor works in {folder}", { folder })}
        </div>
      )}
      {folder !== null && inScratch && !finished && loop.status !== "executing" ? (
        <div className="text-warning-foreground text-xs">
          {uiText(
            "This thread has no project, so the executor would work in an empty temporary folder and cannot see your files. Start a thread in the folder's project and turn orchestration on there.",
          )}
        </div>
      ) : null}
      {loop.status === "planning" || loop.status === "plan_ready" ? (
        <ExecutorFindings environmentId={props.environmentId} threadId={props.threadId} />
      ) : null}
      {waiting === undefined ? null : (
        <div className="flex items-center gap-2 text-info-foreground text-xs">
          <span className="min-w-0 truncate">
            {waiting.hasPendingApprovals
              ? uiText("The executor is waiting for your approval")
              : uiText("The executor is waiting for your answer")}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(waiting.environmentId, waiting.id)),
              })
            }
          >
            {waiting.hasPendingApprovals ? uiText("Open approval") : uiText("Open question")}
          </Button>
        </div>
      )}
      {loop.note ? <div className="text-muted-foreground text-xs">{uiText(loop.note)}</div> : null}
      {loop.status === "executing" && loop.childThreadId !== null ? (
        <div className="flex items-center gap-1.5">
          <Input
            size="compact"
            value={steerText}
            placeholder={uiText("Send an interjection to the running executor...")}
            aria-label={uiText("Interject executor")}
            disabled={steering}
            onChange={(event) => setSteerText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              submitSteer();
            }}
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={steering || steerText.trim() === ""}
            onClick={submitSteer}
          >
            <SendHorizontalIcon className="size-3.5" />
            {uiText("Interject")}
          </Button>
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        {loop.status === "plan_ready" ? (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={props.onKeepEditing}>
              {uiText("Keep editing the plan")}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  confirm({
                    environmentId: props.environmentId,
                    input: { threadId: props.threadId },
                  }),
                )
              }
            >
              {uiText("Implement")}
            </Button>
          </>
        ) : null}
        {loop.status === "executing" ||
        loop.status === "reviewing" ||
        loop.status === "planning" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(() =>
                stop({ environmentId: props.environmentId, input: { threadId: props.threadId } }),
              )
            }
          >
            {uiText("Stop")}
          </Button>
        ) : null}
        {finished ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setDismissed(loop.id)}>
              {uiText("Dismiss")}
            </Button>
            {canContinue ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    confirm({
                      environmentId: props.environmentId,
                      input: { threadId: props.threadId },
                    }),
                  )
                }
              >
                {uiText("Continue")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={canContinue ? "outline" : "default"}
              onClick={() => openDialog(props.composerKey)}
            >
              {uiText("Another round")}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Called before a message is sent. With orchestration on and no loop going, it starts a loop on
 * this thread first (the next message is its request); while the plan is only being written it lets
 * the message through; while the work runs it holds the message back. Resolves to whether to send.
 */
export function useOrchestrationBeforeSend(input: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  composerKey: string;
}) {
  const uiText = useUiText();
  const loop = useThreadOrchestrationLoop(input.environmentId, input.threadId);
  const start = useAtomCommand(orchestrationLoops.start, { reportFailure: false });
  return async (): Promise<boolean> => {
    if (isLoopWorking(loop)) {
      toastManager.add({
        type: "warning",
        title: uiText("Orchestration is working"),
        description: uiText("Wait for it to finish, or stop it first."),
      });
      return false;
    }
    const config = useOrchestrationStore.getState().configByKey[input.composerKey];
    if (config === undefined || input.threadId === null) return true;
    if (isLoopActive(loop)) return true;
    const result = await start({
      environmentId: input.environmentId,
      input: {
        threadId: input.threadId,
        ...(config.mode === undefined ? {} : { mode: config.mode }),
        planner: config.planner,
        executor: config.executor,
        ...(config.explorer ? { explorer: config.explorer } : {}),
        maxRounds: config.maxRounds,
        confirmPlan: config.confirmPlan,
      },
    });
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: uiText("Could not start orchestration"),
    });
    return false;
  };
}
