import type { HerdrSnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  CornerUpLeftIcon,
  FolderIcon,
  GitBranchIcon,
  KeyboardIcon,
  MessageSquareIcon,
  PowerIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { NativeMessageBox } from "./NativeMessageBox";
import { useChatOperationTarget } from "../components/chat/chatOperationTarget";
import { OperationTargetPicker } from "../components/operation/OperationTargetPicker";
import { splitOperationTarget } from "../components/operation/operationTarget";
import { chooseNativeOperation, prepareNativeOperation } from "./nativeOperation";
import {
  asTarget,
  draftKey as chatDraftKey,
  initialReport,
  shouldSendFirst,
} from "./nativeChat.logic";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Textarea } from "../components/ui/textarea";
import { useHerdr } from "./HerdrProvider";
import { HerdrAgentIcon, agentName } from "./herdrAgentMeta";

export { agentName };

type Launcher = NonNullable<HerdrSnapshot["launch"]>["agents"][number];

function name(entry: Launcher) {
  return entry.launcher === "claude-magpie"
    ? agentName(entry.agent) + " · Magpie"
    : agentName(entry.agent);
}

export function NativeStart() {
  const gt = useGT();
  const state = useHerdr();
  const launch = state?.snapshot?.launch;
  if (!state?.canControl || !launch) return null;
  return (
    <div
      className="scrollbar-gutter-both m-auto flex w-full max-w-2xl flex-col items-center gap-4 overflow-y-auto px-2 py-5"
      data-testid="native-home"
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <FolderIcon className="size-3.5" /> {launch.workspace} · {gt("Native terminals")}
      </div>
      <h2 className="text-xl font-semibold tracking-tight">{gt("Start a native session")}</h2>
      <div className="grid w-full gap-2 sm:grid-cols-2">
        {launch.agents.map((entry) => (
          <button
            key={entry.agent}
            type="button"
            data-testid={"native-start-" + entry.agent}
            disabled={!!state.pending}
            className="flex cursor-pointer items-center gap-3 rounded-2xl border border-border/80 px-4 py-4 text-left shadow-xs transition-colors hover:bg-accent/70 disabled:cursor-wait disabled:opacity-60"
            onClick={() => void state.operate({ kind: "start", agent: entry.agent, parent: null })}
          >
            <HerdrAgentIcon agent={entry.agent} className="size-6 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-sm font-medium">{name(entry)}</span>
              <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
                {entry.model ?? entry.launcher}
              </span>
            </span>
            <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
      <p className="max-w-md text-center text-xs leading-relaxed text-muted-foreground">
        {gt("Uses your local CLI account and its quota. Invite another agent from the session.")}
      </p>
    </div>
  );
}

export function NativeBar() {
  const gt = useGT();
  const state = useHerdr();
  const [ending, setEnding] = useState(false);
  const { snapshot, selected, target } = state ?? {};
  if (!state?.canControl || !snapshot?.launch || !selected?.native || !target) return null;
  const native = selected.native;
  const parent = snapshot.terminals.find((row) => row.address === native.parent);
  const peers = snapshot.launch.agents.filter((entry) => entry.agent !== native.agent);
  const children = snapshot.terminals.filter(
    (row) => row.native?.parent === selected.address && row.status !== "finished",
  );
  return (
    <div className="mb-2 flex min-w-0 shrink-0 flex-wrap items-center gap-1 border-b border-border/60 pb-2 text-xs">
      {parent && (
        <Button
          size={state.chat ? "compact" : "sm"}
          variant="ghost-muted"
          title={parent.address}
          onClick={() => state.select(parent)}
        >
          <CornerUpLeftIcon />
          {gt("Parent")}
          {state.chat ? null : " · " + parent.address}
        </Button>
      )}
      {children.map((child) => (
        <Button
          size={state.chat ? "compact" : "sm"}
          variant="secondary"
          key={child.address}
          title={child.address}
          onClick={() => state.select(child)}
        >
          <GitBranchIcon />
          {state.chat && child.native
            ? agentName(child.native.agent) + (children.length > 1 ? " · " + child.address : "")
            : child.address}
        </Button>
      ))}
      {peers.length === 1 && !ending && (
        <Button
          size={state.chat ? "compact" : "sm"}
          variant="outline"
          data-testid="native-invite"
          disabled={!!state.pending}
          onClick={() =>
            void state.operate({ kind: "start", agent: peers[0]!.agent, parent: target })
          }
        >
          <GitBranchIcon />
          {gt("Invite {agent}", { agent: name(peers[0]!) })}
        </Button>
      )}
      {peers.length > 1 && !ending && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size={state.chat ? "compact" : "sm"}
                variant="outline"
                data-testid="native-invite"
                disabled={!!state.pending}
              />
            }
          >
            <GitBranchIcon />
            {gt("Invite agent")}
            <ChevronDownIcon className="size-3" />
          </MenuTrigger>
          <MenuPopup align="start">
            {peers.map((peer) => (
              <MenuItem
                key={peer.agent}
                data-testid={"native-invite-" + peer.agent}
                onClick={() =>
                  void state.operate({ kind: "start", agent: peer.agent, parent: target })
                }
              >
                <HerdrAgentIcon agent={peer.agent} className="size-4 shrink-0" />
                <span>{name(peer)}</span>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      <div className="ml-auto flex items-center gap-1">
        {ending ? (
          <>
            <Button
              size={state.chat ? "compact" : "sm"}
              variant="ghost-muted"
              onClick={() => setEnding(false)}
            >
              {gt("Cancel")}
            </Button>
            <Button
              size={state.chat ? "compact" : "sm"}
              variant="destructive"
              disabled={!!state.pending}
              data-testid="native-confirm-end"
              onClick={() => void state.operate({ kind: "end", target })}
            >
              {gt("End this session")}
            </Button>
          </>
        ) : (
          <>
            {(!state.chat || selected.status === "working" || state.pending === "delegate") && (
              <Button
                size={state.chat ? "compact" : "sm"}
                variant="ghost-muted"
                disabled={!!state.pending && state.pending !== "delegate"}
                data-testid="native-interrupt"
                onClick={() => void state.operate({ kind: "interrupt", target })}
              >
                <SquareIcon />
                {gt("Interrupt turn")}
              </Button>
            )}
            <Button
              size={state.chat ? "compact" : "sm"}
              variant="ghost-muted"
              disabled={!!state.pending || children.length > 0}
              data-testid="native-end"
              title={children.length ? gt("End child sessions first.") : gt("End this session")}
              onClick={() => setEnding(true)}
            >
              <PowerIcon />
              {gt("End")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

const nativeKeys = [
  ["up", "↑"],
  ["down", "↓"],
  ["left", "←"],
  ["right", "→"],
  ["tab", "Tab"],
  ["esc", "Esc"],
  ["enter", "Enter"],
] as const;

type Route = "direct" | "delegate" | "report";

export function NativeInput({ drafts }: { drafts: Map<string, string> }) {
  const state = useHerdr();
  const gt = useGT();
  const { snapshot, selected, target } = state ?? {};
  const parent = snapshot?.terminals.find(
    (row) => row.address === selected?.native?.parent && row.native && row.status !== "finished",
  );
  const [route, changeRoute] = useState<Route>(parent ? "delegate" : "direct");
  const [keys, showKeys] = useState(false);
  const [autoReply, setAutoReply] = useState(false);
  const draftKey = (mode: Route) =>
    state?.chat && target
      ? chatDraftKey(state.environment.environmentId, selected?.native?.origin ?? target, mode)
      : [
          state?.environment.environmentId,
          target?.coreId,
          target?.address,
          target?.createdAt,
          mode,
        ].join("/");
  const id = draftKey(route);
  const directChat = state?.chat && route === "direct";
  const operationId = useChatOperationTarget(id);
  const operationTargets = state?.environment.serverConfig?.operationTargets;
  const [text, setText] = useState(() => drafts.get(id) ?? "");
  const opening =
    state?.chat && target ? chatDraftKey(state.environment.environmentId, target, "opening") : null;
  const hasMessages = !!state?.conversation?.messages?.length;
  const startWhenReady = useEffectEvent(() => {
    if (!opening || !state || !target || !selected?.native || !snapshot) return;
    const intended = drafts.get(opening);
    if (!intended) return;
    const original = splitOperationTarget(intended);
    const action = shouldSendFirst(selected.status, text, original.text, hasMessages);
    if (action === "wait") return;
    drafts.delete(opening);
    if (action !== "send" || !state.canControl || document.hidden || route !== "direct") return;
    const first = prepareNativeOperation(original.text, id, original.id, operationTargets);
    if (first === null) return;
    void state
      .operate({ kind: "send", target, from: null, text: first }, undefined, id)
      .then((delivered) => {
        if (!delivered || drafts.get(id) !== original.text) return;
        drafts.delete(id);
        setText("");
      });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume the user's first send once after the new CLI becomes ready.
  useEffect(() => {
    if (opening && !state?.pending && selected?.status) void startWhenReady();
  }, [opening, selected?.status, state?.pending]);
  if (!state || !selected?.native || !target || !snapshot) return null;
  const parentTarget = parent ? asTarget(snapshot.coreId, parent) : null;
  const from = route === "delegate" ? parentTarget : route === "report" ? target : null;
  const to = route === "report" ? parentTarget : target;
  const canRelay =
    route === "delegate" &&
    !!parentTarget &&
    !!snapshot.launch?.agents.some(
      (item) => item.agent === selected.native?.agent && item.canRelay,
    );
  const automatic = canRelay && autoReply;
  const recipient = (route === "report" ? parent : selected)?.status;
  const blocked = recipient === "blocked" || recipient === "unknown";
  const showPrompt = selected.status === "blocked" || selected.status === "unknown";
  const keyboard = (
    <Button
      variant="ghost-muted"
      size="icon-sm"
      aria-label={gt("Terminal keys")}
      title={gt("Terminal keys")}
      aria-expanded={keys || showPrompt}
      onClick={() => showKeys(!keys)}
    >
      <KeyboardIcon />
    </Button>
  );
  const disabled =
    !!state.pending ||
    !to ||
    (route !== "direct" && !parentTarget) ||
    blocked ||
    recipient === "working" ||
    (!text.trim() && !state.files.get(id)?.length);
  const update = (value: string) => {
    if (opening) drafts.delete(opening);
    setText(value);
    if (value || (state.chat && route === "report")) drafts.set(id, value);
    else drafts.delete(id);
  };
  const send = async () => {
    if (!to || disabled) return;
    setAutoReply(false);
    const prompt = text.trim() || gt("Attachments");
    const body = directChat
      ? prepareNativeOperation(prompt, id, operationId, operationTargets)
      : prompt;
    if (body === null) return;
    const ok = await state.operate(
      automatic && from
        ? { kind: "delegate", target: to, from, text: body }
        : { kind: "send", target: to, from, text: body },
      undefined,
      id,
    );
    if (ok) {
      update("");
      drafts.delete(id);
    }
  };
  const action =
    route === "report"
      ? gt("Report back")
      : route === "delegate"
        ? gt("Assign task")
        : gt("Send message to agent");
  return (
    <div
      className={
        state.chat
          ? "relative z-10 flex min-w-0 flex-col gap-0.5 px-2 pt-1 text-xs"
          : "flex shrink-0 flex-col gap-1.5 pt-1 text-xs"
      }
      data-testid="native-compose"
    >
      {(!state.chat || parent) && (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size={state.chat ? "compact" : "sm"}
            variant={route === "direct" ? "secondary" : "ghost-muted"}
            aria-pressed={route === "direct"}
            data-testid="native-direct"
            disabled={!!state.pending}
            onClick={() => {
              setAutoReply(false);
              changeRoute("direct");
              setText(drafts.get(draftKey("direct")) ?? "");
            }}
          >
            <MessageSquareIcon />
            {gt("Message {address}", {
              address: state.chat ? agentName(selected.native.agent) : selected.address,
            })}
          </Button>
          {parent &&
            (["delegate", "report"] as const).map((mode) => (
              <Button
                key={mode}
                size={state.chat ? "compact" : "sm"}
                data-testid={"native-" + mode}
                variant={route === mode ? "secondary" : "ghost-muted"}
                aria-pressed={route === mode}
                disabled={!!state.pending}
                onClick={() => {
                  setAutoReply(false);
                  changeRoute(mode);
                  const previous = drafts.get(draftKey(mode));
                  setText(
                    previous ??
                      (mode === "report" && state.chat && selected.status === "done"
                        ? initialReport(state.conversation?.messages)
                        : ""),
                  );
                }}
              >
                {mode === "delegate" ? gt("Assign task") : gt("Report back")}
                {!state.chat && (
                  <span className="font-mono text-2xs">
                    {mode === "delegate"
                      ? parent.address + " → " + selected.address
                      : selected.address + " → " + parent.address}
                  </span>
                )}
              </Button>
            ))}
          {!state.chat && <div className="ml-auto">{keyboard}</div>}
        </div>
      )}
      {canRelay && (
        <label className="flex cursor-pointer items-center gap-1.5 px-1.5 py-1 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={autoReply}
            disabled={!!state.pending}
            data-testid="native-auto"
            onChange={(event) => setAutoReply(event.target.checked)}
          />
          {gt("Send this reply to the parent automatically. This starts another turn.")}
        </label>
      )}
      {state.pending === "delegate" && (
        <span role="status" className="text-xs text-muted-foreground">
          {gt("Waiting for the child session…")}
        </span>
      )}
      {keys || showPrompt ? (
        <div className="flex flex-wrap items-center gap-1" data-testid="native-keys">
          <span className="mr-1 text-muted-foreground">
            {gt("Terminal keys")} · {target.address}
          </span>
          {nativeKeys.map(([key, symbol]) => (
            <Button
              key={key}
              data-testid={"native-key-" + key}
              size="sm"
              variant="outline"
              disabled={!!state.pending && state.pending !== "delegate"}
              onClick={() => void state.operate({ kind: "key", target, key })}
            >
              {symbol}
            </Button>
          ))}
        </div>
      ) : null}
      {state.chat ? (
        <NativeMessageBox
          filesKey={id}
          text={text}
          onChange={update}
          onSend={() => void send()}
          busy={!!state.pending}
          disabled={disabled}
          action={action}
          commands={
            snapshot.launch?.agents.find((item) => item.agent === selected.native?.agent)
              ?.commands ?? []
          }
          placeholder={
            blocked
              ? gt("Use the terminal keys to answer the prompt.")
              : route === "report"
                ? gt("Review or paste the result before sending it to the parent.")
                : route === "delegate"
                  ? gt("Assign a task to {agent}…", { agent: agentName(selected.native.agent) })
                  : gt("Message {agent}…", { agent: agentName(selected.native.agent) })
          }
        >
          <span className="min-w-0 truncate text-muted-foreground">
            {route === "report" && parent?.native
              ? agentName(parent.native.agent)
              : agentName(selected.native.agent)}
            {" · "}
            {route === "direct"
              ? [
                  selected.native.model ??
                    snapshot.launch?.agents.find((item) => item.agent === selected.native?.agent)
                      ?.model ??
                    selected.program,
                  selected.native.effort,
                  selected.native.permissionMode === "bypass" ? gt("Auto-approve") : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : action}
          </span>
          {directChat ? (
            <OperationTargetPicker
              key={id}
              targets={operationTargets ?? []}
              value={operationId}
              disabled={!!state.pending || !state.canControl}
              onChange={(next) => {
                if (next === operationId) return;
                if (opening) drafts.delete(opening);
                chooseNativeOperation(id, next);
              }}
            />
          ) : null}
          {keyboard}
        </NativeMessageBox>
      ) : (
        <div className="flex items-end gap-2 rounded-2xl border border-border bg-background p-2 shadow-xs focus-within:border-foreground/25">
          <div className="min-w-0 flex-1">
            <Textarea
              unstyled
              rows={2}
              value={text}
              maxLength={16384}
              aria-label={action}
              data-testid="native-text"
              readOnly={!!state.pending}
              placeholder={
                blocked
                  ? gt("Use the terminal keys to answer the prompt.")
                  : route === "report"
                    ? gt("Review or paste the result before sending it to the parent.")
                    : gt("Write a message. ⌘/Ctrl + Enter sends.")
              }
              onChange={(event) => update(event.target.value)}
              onKeyDown={(event) => {
                if (
                  !event.nativeEvent.isComposing &&
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
          </div>
          <Button
            size="sm-pill"
            aria-label={action}
            data-testid="native-send"
            disabled={disabled}
            onClick={() => void send()}
          >
            <ArrowUpIcon />
            {state.pending === "send" ? gt("Sending…") : action}
          </Button>
        </div>
      )}
    </div>
  );
}
