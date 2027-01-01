import type {
  HerdrAgent,
  HerdrAgentModel,
  HerdrEffort,
  HerdrPermissionMode,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, GaugeIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  composerDraftHasUserContent,
  useComposerDraftStore,
  type DraftId,
} from "../composerDraftStore";
import { prepareAttachmentFile } from "../components/chat/uploadAttachmentFile";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useHerdr } from "./HerdrProvider";
import { useChatProject } from "./NativeChatList";
import { agentName, isHerdrAgent } from "./herdrAgentMeta";
import { useIssueText } from "./HerdrPage";
import { NativeMessageBox } from "./NativeMessageBox";
import { NativeAgentPicker, type LaunchAgent } from "./NativeAgentPicker";
import { NativeChannelBar } from "./NativeChannelBar";
import { useChatOperationTarget } from "../components/chat/chatOperationTarget";
import { prepareNativeOperation } from "./nativeOperation";

function effortLabel(level: HerdrEffort, gt: ReturnType<typeof useGT>) {
  switch (level) {
    case "off":
      return gt("Off");
    case "minimal":
      return gt("Minimal");
    case "low":
      return gt("Low");
    case "medium":
      return gt("Medium");
    case "high":
      return gt("High");
    case "xhigh":
      return gt("Extra High");
    case "max":
      return gt("Max");
  }
}

export function NativeDraft({
  id,
  threadKey,
  children,
}: {
  id: DraftId;
  threadKey: string;
  children: ReactNode;
}) {
  const state = useHerdr();
  const draft = useComposerDraftStore((store) => store.getDraftSession(id));
  if (
    !state?.chat ||
    !draft ||
    draft.environmentId !== state.environment.environmentId ||
    draft.promotedTo ||
    draft.envMode !== "local" ||
    draft.worktreePath ||
    draft.checkoutPullRequest ||
    draft.loadBalancedEnvironmentId
  )
    return children;
  return (
    <NativeDraftActive id={id} state={state} draft={draft} threadKey={threadKey}>
      {children}
    </NativeDraftActive>
  );
}

function NativeDraftActive({
  id,
  threadKey,
  state,
  draft,
  children,
}: {
  id: DraftId;
  threadKey: string;
  state: NonNullable<ReturnType<typeof useHerdr>>;
  draft: NonNullable<
    ReturnType<ReturnType<typeof useComposerDraftStore.getState>["getDraftSession"]>
  >;
  children: ReactNode;
}) {
  const gt = useGT();
  const { project } = useChatProject();
  const operationId = useChatOperationTarget(threadKey);
  const [classic, changeMode] = useState(
    () =>
      state.drafts.get("mode/" + id) === "classic" ||
      (!state.drafts.has("mode/" + id) &&
        composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(id))),
  );
  const [agent, choose] = useState<HerdrAgent | null>(() => {
    const saved = state.drafts.get("mode/" + id);
    if (isHerdrAgent(saved)) return saved;
    const last = state.drafts.get("last-agent");
    return isHerdrAgent(last) ? last : null;
  });
  const [text, setText] = useState(() => state.drafts.get(id) ?? "");
  // The shared draft map is mutable, so choices made here also live in state to re-render.
  const [choices, setChoices] = useState<ReadonlyMap<string, string | undefined>>(new Map());
  const readChoice = (key: string) => (choices.has(key) ? choices.get(key) : state.drafts.get(key));
  const saveChoice = (key: string, value: string | undefined) => {
    if (value === undefined) state.drafts.delete(key);
    else state.drafts.set(key, value);
    setChoices((current) => new Map(current).set(key, value));
  };
  const issue = useIssueText(state.issue ?? state.actionIssue ?? null);
  const launch = state.snapshot?.launch;

  const switchToSdk = () => {
    const store = useComposerDraftStore.getState();
    const attachments = state.files.get(id) ?? [];
    for (const item of attachments) {
      const checked = prepareAttachmentFile(item.file);
      if (!checked.ok) return;
      const { file, mimeType, kind } = checked.prepared;
      const asset = { id: item.id, name: file.name || kind, mimeType, sizeBytes: file.size, file };
      if (kind === "image")
        store.addImage(id, { ...asset, type: kind, previewUrl: URL.createObjectURL(file) });
      else store.addFiles(id, [{ ...asset, type: kind }]);
    }
    if (attachments.length) state.setFiles(id, []);
    state.drafts.set("mode/" + id, "classic");
    changeMode(true);
    if (text) {
      store.setPrompt(id, text);
      state.drafts.delete(id);
      setText("");
    }
  };

  const switchToHerdr = () => {
    const store = useComposerDraftStore.getState();
    const existing = store.getComposerDraft(id)?.prompt ?? "";
    state.drafts.delete("mode/" + id);
    changeMode(false);
    if (existing && !text) {
      setText(existing);
      state.drafts.set(id, existing);
      store.setPrompt(id, "");
    }
  };

  if (
    !launch?.chatProjectId ||
    project?.id !== draft.projectId ||
    !state.canControl ||
    !launch.agents.length
  ) {
    if (!text || classic) return children;
    return (
      <div className="flex flex-col gap-2 p-3 text-sm">
        <p role="alert" className="text-muted-foreground">
          {issue ?? gt("Native sessions are not enabled on this machine.")}
        </p>
        <pre className="max-h-32 overflow-auto font-sans whitespace-pre-wrap">{text}</pre>
        <div className="flex items-center gap-1">
          <Button size="compact" onClick={state.refresh}>
            {gt("Retry")}
          </Button>
          <Button size="compact" variant="outline" onClick={switchToSdk}>
            {gt("SDK access")}
          </Button>
        </div>
      </div>
    );
  }

  if (classic) {
    return (
      <div data-testid="sdk-draft-wrapper">
        <NativeChannelBar
          mode="sdk"
          disabled={!!state.pending}
          onSelect={(mode) => {
            if (mode === "herdr") switchToHerdr();
          }}
        />
        {children}
      </div>
    );
  }

  const selected: LaunchAgent =
    (agent && launch.agents.find((a) => a.agent === agent)) || launch.agents[0]!;

  const modelKey = `model/${selected.agent}`;
  const effortKey = `effort/${selected.agent}`;
  const permKey = `perm/${selected.agent}`;

  const savedModel = readChoice(modelKey);
  const chosenModel = savedModel && savedModel !== "__default__" ? savedModel : undefined;
  const availableModels: readonly HerdrAgentModel[] = selected.models ?? [];
  const activeModelObj = chosenModel
    ? availableModels.find((m) => m.id === chosenModel)
    : selected.defaultModel
      ? availableModels.find((m) => m.id === selected.defaultModel)
      : undefined;
  const modelLabel =
    activeModelObj?.label ?? chosenModel ?? selected.defaultModel ?? selected.model ?? undefined;

  const allowedEfforts: readonly HerdrEffort[] =
    activeModelObj?.efforts !== undefined ? activeModelObj.efforts : (selected.efforts ?? []);
  const savedEffort = readChoice(effortKey);
  const chosenEffort = allowedEfforts.find((level) => level === savedEffort);
  const displayEffort =
    chosenEffort ?? activeModelObj?.defaultEffort ?? selected.defaultEffort ?? undefined;

  const permissionMode: HerdrPermissionMode =
    selected.supportsPermissionMode !== false && readChoice(permKey) === "bypass"
      ? "bypass"
      : "ask";

  const update = (value: string) => {
    setText(value);
    if (value) state.drafts.set(id, value);
    else state.drafts.delete(id);
  };
  const attached = !!state.files.get(id)?.length;
  const submit = async () => {
    if ((!text.trim() && !attached) || state.pending) return;
    const opening = prepareNativeOperation(
      text.trim() || gt("Attachments"),
      threadKey,
      operationId,
      state.environment.serverConfig?.operationTargets,
    );
    if (opening === null) return;
    const started = await state.operate(
      {
        kind: "start",
        agent: selected.agent,
        parent: null,
        ...(chosenModel ? { model: chosenModel } : {}),
        ...(chosenEffort ? { effort: chosenEffort } : {}),
        ...(selected.supportsPermissionMode !== false ? { permissionMode } : {}),
      },
      opening,
      id,
      threadKey,
    );
    if (started) update("");
  };

  return (
    <div data-testid="native-draft">
      <NativeChannelBar
        mode="herdr"
        disabled={!!state.pending}
        onSelect={(mode) => {
          if (mode === "sdk") switchToSdk();
        }}
      />
      {issue ? (
        <div className="px-4 pt-2 text-xs text-destructive" role="alert">
          {issue}
        </div>
      ) : null}
      <NativeMessageBox
        filesKey={id}
        text={text}
        onChange={update}
        onSend={() => void submit()}
        action={gt("Send message to agent")}
        placeholder={
          selected.commands?.length
            ? gt("Message {agent}, or type / for commands…", { agent: agentName(selected.agent) })
            : gt("Message {agent}…", { agent: agentName(selected.agent) })
        }
        busy={!!state.pending}
        disabled={!text.trim() && !attached}
        {...(selected.commands ? { commands: selected.commands } : {})}
      >
        <NativeAgentPicker
          agents={launch.agents}
          selected={selected}
          model={chosenModel}
          modelLabel={modelLabel}
          disabled={!!state.pending}
          onAgentChange={(next) => {
            state.drafts.set("mode/" + id, next);
            state.drafts.set("last-agent", next);
            choose(next);
          }}
          onModelChange={(next) => saveChoice(modelKey, next)}
        />

        {allowedEfforts.length > 0 && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="sm"
                  variant="ghost-muted"
                  data-testid="native-effort-picker"
                  disabled={!!state.pending}
                />
              }
            >
              <GaugeIcon className="size-3.5 shrink-0" />
              <span>{displayEffort ? effortLabel(displayEffort, gt) : gt("Default")}</span>
              <ChevronDownIcon className="size-3 shrink-0" />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem
                data-testid="native-effort-default"
                onClick={() => saveChoice(effortKey, undefined)}
              >
                {gt("Default")}
              </MenuItem>
              {allowedEfforts.map((level) => (
                <MenuItem
                  key={level}
                  data-testid={"native-effort-" + level}
                  onClick={() => saveChoice(effortKey, level)}
                >
                  {effortLabel(level, gt)}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        )}

        {selected.supportsPermissionMode !== false && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="sm"
                  variant={permissionMode === "bypass" ? "warning-outline" : "ghost-muted"}
                  data-testid="native-permission-picker"
                  disabled={!!state.pending}
                />
              }
            >
              {permissionMode === "bypass" ? (
                <ShieldAlertIcon className="size-3.5 shrink-0" />
              ) : (
                <ShieldCheckIcon className="size-3.5 shrink-0" />
              )}
              <span>
                {permissionMode === "bypass" ? gt("Auto-approve") : gt("Ask before edits")}
              </span>
              <ChevronDownIcon className="size-3 shrink-0" />
            </MenuTrigger>
            <MenuPopup align="start">
              <MenuItem
                data-testid="native-permission-ask"
                onClick={() => saveChoice(permKey, "ask")}
              >
                <ShieldCheckIcon className="size-3.5 shrink-0" />
                {gt("Ask before edits")}
              </MenuItem>
              <MenuItem
                data-testid="native-permission-bypass"
                onClick={() => saveChoice(permKey, "bypass")}
              >
                <ShieldAlertIcon className="size-3.5 shrink-0 text-warning-foreground" />
                {gt("Auto-approve")}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </NativeMessageBox>
    </div>
  );
}
