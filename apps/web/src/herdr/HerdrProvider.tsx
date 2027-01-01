import { useAtomValue } from "@effect/atom-react";
import {
  createHerdrControlCommand,
  createHerdrSnapshotCommand,
} from "@t3tools/client-runtime/state/herdr";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ProjectId,
  isHerdrError,
  type HerdrControlInput,
  type HerdrConversation,
  type HerdrError,
  type HerdrSnapshotInput,
  type HerdrTarget,
  type HerdrSnapshot,
  type HerdrTerminal,
  type EnvironmentId,
} from "@t3tools/contracts";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import {
  asTarget,
  chatTitle,
  draftKey,
  operationSlots,
  sessionKey,
  sessionTarget,
} from "./nativeChat.logic";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../state/environments";

import { useEnvironmentScope } from "../state/session";
import {
  prepareAttachmentFile,
  uploadAttachmentFile,
  releasePendingUpload,
} from "../components/chat/uploadAttachmentFile";
import { NativeDrafts } from "./nativeDrafts";
import { stageNativeOpening } from "./nativeOperation";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useHerdrChatSurfaceStore } from "./nativeChatSurfaceStore";

const command = createHerdrSnapshotCommand(connectionAtomRuntime);
const control = createHerdrControlCommand(connectionAtomRuntime);
type PickedFile = { readonly id: string; readonly file: File };
type Action = HerdrControlInput["action"];

type Issue = HerdrError["reason"] | "permission" | "disconnected";
interface Observation {
  projectId: ProjectId | undefined;
  snapshot: HerdrSnapshot | null;
  target: HerdrTarget | null;
  issue: Issue | null;
}

const Context = createContext<{
  environment: EnvironmentPresentation;
  environments: EnvironmentPresentation[];
  changeEnvironment: (id: EnvironmentId) => void;
  snapshot: HerdrSnapshot | null;
  issue: Issue | null;
  selected: HerdrTerminal | null;
  target: HerdrTarget | null;
  select: (terminal: HerdrTerminal | null) => void;
  output: HerdrSnapshot["output"];
  includeFinished: boolean;
  showFinished: (show: boolean) => void;
  refresh: () => void;
  observing: boolean;
  canControl: boolean;
  pending: Action["kind"] | null;
  actionIssue: Issue | null;
  operate: (
    action: Action,
    opening?: string,
    filesKey?: string,
    openingThreadKey?: string,
  ) => Promise<boolean>;
  files: ReadonlyMap<string, readonly PickedFile[]>;
  canAttach: boolean;
  setFiles: (key: string, files: readonly PickedFile[]) => void;
  chat: boolean;
  drafts: Map<string, string>;
  titles: ReadonlyMap<string, string>;
  conversation: HerdrConversation | undefined;
  screen: boolean;
  showScreen: (open: boolean) => void;
  earlier: (before: number) => Promise<HerdrConversation | undefined>;
} | null>(null);

export function useHerdr() {
  return useContext(Context);
}

export function HerdrProvider({
  active,
  chat,
  children,
}: {
  active: boolean;
  chat: boolean;
  children: ReactNode;
}) {
  if (!active && !chat) return children;
  return <ConnectedHerdr chat={chat}>{children}</ConnectedHerdr>;
}

async function applyAction(
  environmentId: EnvironmentId,
  coreId: string,
  action: Action,
  files: readonly PickedFile[],
  project: HerdrControlInput["project"],
): Promise<HerdrTarget | Issue> {
  const uploaded: Awaited<ReturnType<typeof uploadAttachmentFile>>[] = [];
  try {
    if (files.length && (action.kind === "send" || action.kind === "delegate")) {
      try {
        for (const { file } of files) {
          const checked = prepareAttachmentFile(file);
          if (!checked.ok) return "attachment";
          uploaded.push(await uploadAttachmentFile({ environmentId, prepared: checked.prepared }));
        }
        action = { ...action, attachments: uploaded };
      } catch {
        return "attachment";
      }
    }
    const reply = await runAtomCommand(
      appAtomRegistry,
      control,
      { environmentId, input: { coreId, action, ...(project ? { project } : {}) } },
      { reportDefect: false, reportFailure: false },
    );
    if (reply._tag === "Success") return reply.value;
    const error = squashAtomCommandFailure(reply);
    return isHerdrError(error) ? error.reason : "uncertain";
  } catch {
    return "uncertain";
  } finally {
    for (const item of uploaded) releasePendingUpload(environmentId, item.id);
  }
}

function ConnectedHerdr({ children, chat }: { children: ReactNode; chat: boolean }) {
  const machine = useParams({ strict: false, select: (params) => params.machine });
  const primary = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const [chosen, changeEnvironment] = useState<EnvironmentId | null>(null);
  const { activeDraftThread, activeThread, defaultProjectRef } = useHandleNewThread();
  const onRoute = useSearch({ strict: false, select: (params) => params.nativeProject });
  const active = activeDraftThread ?? activeThread ?? defaultProjectRef;
  const projectId = !chat
    ? undefined
    : machine && onRoute
      ? ProjectId.make(onRoute)
      : active?.environmentId === (machine ?? primary)
        ? active.projectId
        : undefined;
  const environment = chat
    ? environments.find((item) => item.environmentId === (machine ?? primary))
    : (environments.find((item) => item.environmentId === (chosen ?? primary)) ?? environments[0]);
  if (!environment) return children;
  return (
    <Observer
      key={environment.environmentId}
      projectId={projectId}
      environment={environment}
      chat={chat}
      environments={environments}
      changeEnvironment={changeEnvironment}
    >
      {children}
    </Observer>
  );
}

interface ObserverProps {
  projectId: ProjectId | undefined;
  chat: boolean;
  environment: EnvironmentPresentation;
  environments: EnvironmentPresentation[];
  changeEnvironment: (id: EnvironmentId) => void;
  children: ReactNode;
}

function Observer(props: ObserverProps) {
  const read = useEnvironmentScope(props.environment.environmentId, AuthOrchestrationReadScope);
  const permitted =
    useAtomValue(command.permissionAtom(props.environment.environmentId)) &&
    ((!props.projectId && !props.chat) || read);
  return (
    <ObservationSession key={permitted ? "allowed" : "denied"} permitted={permitted} {...props} />
  );
}

function matchesTerminal(row: HerdrTerminal, target: HerdrTarget) {
  return (
    (row.address === target.address && row.createdAt === target.createdAt) ||
    (!!row.native?.origin && sessionKey(row.native.origin) === sessionKey(target))
  );
}

function viewRequest(
  chat: boolean,
  session: string | undefined,
  screen: boolean,
  options: HerdrSnapshotInput,
  projectId: ProjectId | undefined,
): HerdrSnapshotInput {
  if (!chat) return options;
  const target = sessionTarget(session);
  return {
    target,
    chat: true,
    ...(projectId ? { projectId } : {}),
    includeFinished: true,
    ...(target ? { conversation: { screen } } : {}),
  };
}

function ObservationSession({
  projectId,
  chat,
  environment,
  environments,
  changeEnvironment,
  children,
  permitted,
}: ObserverProps & { permitted: boolean }) {
  const { environmentId } = environment;
  const operator = useAtomValue(control.permissionAtom(environmentId));
  const inFlight = useRef(new Map<string, Action["kind"]>());
  const [operations, setOperations] = useState(() => new Map<string, Action["kind"]>());
  const [actionIssue, setActionIssue] = useState<{ key: string; reason: Issue } | null>(null);
  const [options, setInput] = useState<HerdrSnapshotInput>({
    target: null,
    includeFinished: false,
  });
  const session = useParams({ strict: false, select: (params) => params.session });
  const slot = chat ? (session ?? "new") : "terminal";
  const canUpload = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [files, changeFiles] = useState(() => new Map<string, readonly PickedFile[]>());
  const setFiles = (key: string, items: readonly PickedFile[]) =>
    changeFiles((current) => {
      const next = new Map(current);
      if (items.length) next.set(key, items);
      else next.delete(key);
      return next;
    });
  const [screenFor, setScreenFor] = useState<string | null>(null);
  const screen = !!session && session === screenFor;
  const input = viewRequest(chat, session, screen, options, projectId);
  const navigate = useNavigate();
  const router = useRouter();
  const [drafts] = useState(() => new NativeDrafts());
  const [titles, setTitles] = useState(() => new Map<string, string>());
  const openChat = (to: HerdrTarget, targetProjectId?: ProjectId | null) => {
    setScreenFor(null);
    setActionIssue(null);
    const resolvedProject = targetProjectId ?? projectId;
    void navigate({
      to: "/chat/$machine/$session",
      params: { machine: environmentId, session: sessionKey(to) },
      search: resolvedProject ? { nativeProject: resolvedProject } : {},
    });
  };
  const [latest, setResult] = useState<Observation | null>(null);
  const result = latest?.projectId === projectId ? latest : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving a new conversation must revoke its unsent first-turn intent, even when coming back via browser history.
  useEffect(() => {
    const targetOnRoute = chat ? sessionTarget(session) : null;
    if (!targetOnRoute) return;
    const disarm = () => {
      drafts.delete(draftKey(environmentId, targetOnRoute, "opening"));
    };
    const unsubscribe = router.subscribe("onBeforeNavigate", disarm);
    document.addEventListener("visibilitychange", disarm);
    return () => {
      document.removeEventListener("visibilitychange", disarm);
      unsubscribe();
    };
  }, [drafts, environmentId, router, session, chat]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one in-flight observation per visible Herdr view, cancelled on target, connection or permission change.
  useEffect(() => {
    if (!permitted) return;
    const request = viewRequest(chat, session, screen, options, projectId);
    const { target } = request;
    let timer: number | undefined;
    let current: AbortController | undefined;
    let page: HerdrConversation | undefined;
    const observe = async () => {
      if (document.hidden) return;
      const controller = new AbortController();
      current = controller;
      const reply = await runAtomCommand(
        appAtomRegistry,
        command,
        {
          environmentId,
          input:
            page && request.conversation
              ? { ...request, conversation: { ...request.conversation, revision: page.revision } }
              : request,
        },
        { signal: controller.signal, reportDefect: false, reportFailure: false },
      );
      if (controller.signal.aborted) return;
      if (reply._tag === "Success") {
        const updated = reply.value.conversation;
        page = updated && !updated.messages && updated.revision === page?.revision ? page : updated;
        const first =
          page?.before === null ? page.messages?.find((m) => m.role === "user") : undefined;
        if (first && target) {
          const key = sessionKey(target);
          setTitles((previous) =>
            previous.has(key) ? previous : new Map(previous).set(key, chatTitle(first.text)),
          );
        }
        setResult({
          projectId,
          snapshot: page ? { ...reply.value, conversation: page } : reply.value,
          issue: null,
          target,
        });
      } else {
        if (target) drafts.delete(draftKey(environmentId, target, "opening"));
        const error = squashAtomCommandFailure(reply);
        setResult({
          projectId,
          snapshot: null,
          target,
          issue: isHerdrError(error) ? error.reason : "disconnected",
        });
      }
      const interactive =
        reply._tag === "Success" &&
        target &&
        reply.value.terminals.some(
          (row) => row.native && row.status !== "finished" && matchesTerminal(row, target),
        );
      timer = window.setTimeout(
        observe,
        reply._tag === "Failure" ? 8_000 : interactive ? 900 : target ? 2_000 : 5_000,
      );
    };
    const stop = () => {
      current?.abort();
      window.clearTimeout(timer);
    };
    const visibility = () => {
      stop();
      if (!document.hidden) void observe();
    };
    void observe();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [drafts, environmentId, permitted, chat, session, screen, options, projectId]);

  const { target, includeFinished } = input;
  const matched =
    target && result?.target
      ? sessionKey(result.target) === sessionKey(target)
      : result?.target === target;
  const snapshot = permitted ? (latest?.snapshot ?? null) : null;
  const selected =
    target && (!chat || matched) && snapshot?.coreId === target.coreId
      ? (snapshot.terminals.find((row) => matchesTerminal(row, target)) ?? null)
      : null;
  const actual = chat && selected && snapshot ? asTarget(snapshot.coreId, selected) : target;
  const pending = operations.get(chat && actual ? sessionKey(actual) : slot) ?? null;
  const canAttach = canUpload && !!snapshot?.launch?.files;
  const launchMatchesProject = !chat || !projectId || latest?.projectId === projectId;
  const canControl =
    operator &&
    launchMatchesProject &&
    !!snapshot?.launch &&
    (!chat || !!snapshot.launch.chatProjectId) &&
    (!snapshot.launch.projectBinding ||
      (canUpload && !!projectId && snapshot.launch.chatProjectId === projectId));
  const earlier = async (before: number) => {
    if (!chat || !target || !selected?.native || !permitted) return undefined;
    const reply = await runAtomCommand(
      appAtomRegistry,
      command,
      { environmentId, input: { ...input, conversation: { screen: false, before } } },
      { reportDefect: false, reportFailure: false },
    );
    return reply._tag === "Success" ? reply.value.conversation : undefined;
  };
  const operate = async (
    action: Action,
    opening?: string,
    filesKey?: string,
    openingThreadKey?: string,
  ) => {
    const picked = filesKey ? (files.get(filesKey) ?? []) : [];
    if (picked.length && !canAttach) {
      setActionIssue({ key: slot, reason: "attachment" });
      return false;
    }
    const at = router.state.location;
    if (!canControl || !snapshot || (chat && target && !matched)) return false;
    if (chat && (action.kind === "key" || action.kind === "interrupt")) {
      drafts.delete(draftKey(environmentId, action.target, "opening"));
    }
    const slots = operationSlots(action, chat);
    const occupied = slots.some((key) => inFlight.current.has(key));
    const assist =
      (action.kind === "key" || action.kind === "interrupt") &&
      inFlight.current.get(slots[0]!) === "delegate";
    if (occupied && !assist) return false;
    const locks = assist ? slots.map((key) => "assist/" + key) : slots;
    if (locks.some((key) => inFlight.current.has(key))) return false;
    for (const key of locks) inFlight.current.set(key, action.kind);
    setOperations(new Map(inFlight.current));
    setActionIssue(null);
    const binding = snapshot.launch?.projectBinding;
    const result = await applyAction(
      environmentId,
      snapshot.coreId,
      action,
      picked,
      binding && projectId ? { id: projectId, binding } : undefined,
    );
    for (const key of locks) inFlight.current.delete(key);
    setOperations(new Map(inFlight.current));
    if (filesKey && picked.length && (typeof result !== "string" || result === "held"))
      setFiles(filesKey, []);
    if (typeof result === "string") {
      setActionIssue({ key: slot, reason: result });
      setInput((current) => ({ ...current }));
      return result === "held";
    }
    if (chat) {
      if (action.kind === "resume" && at === router.state.location) setScreenFor(null);
      if (action.kind === "start" && opening) {
        const direct = draftKey(environmentId, result, "direct");
        stageNativeOpening({
          drafts,
          direct,
          intent: draftKey(environmentId, result, "opening"),
          source: openingThreadKey,
          opening,
          arm: at === router.state.location,
        });
        if (picked.length) setFiles(direct, picked);
      }
      const title =
        opening ?? (action.kind === "send" || action.kind === "delegate" ? action.text : null);
      if (title) {
        const key = sessionKey(
          action.kind === "send" || action.kind === "delegate" ? action.target : result,
        );
        setTitles((previous) =>
          previous.has(key) ? previous : new Map(previous).set(key, chatTitle(title)),
        );
      }
      if (
        at === router.state.location &&
        (action.kind === "start" ||
          action.kind === "delegate" ||
          (action.kind === "send" && action.from && sessionKey(result) !== session))
      )
        openChat(
          snapshot.terminals.find(
            (row) => row.address === result.address && row.createdAt === result.createdAt,
          )?.native?.origin ?? result,
        );
      setInput((current) => ({ ...current }));
      return true;
    }
    setInput((current) => {
      if (current.target !== target) return { ...current };
      if (action.kind === "end") return { target: result, includeFinished: true };
      if (
        action.kind === "start" ||
        action.kind === "delegate" ||
        (action.kind === "send" && action.from)
      ) {
        return { ...current, target: result };
      }
      return { ...current };
    });
    return true;
  };
  const select = (row: HerdrTerminal | null) => {
    setActionIssue(null);
    if (chat && row && snapshot)
      return openChat(row.native?.origin ?? asTarget(snapshot.coreId, row), row.native?.projectId);
    setInput({
      ...input,
      target:
        row && snapshot
          ? { coreId: snapshot.coreId, address: row.address, createdAt: row.createdAt }
          : null,
    });
  };
  const selectRef = useRef(select);
  const outputText = selected && matched ? (snapshot?.output?.text ?? null) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep latest select callback accessible to the root-mounted CommandPalette.
  useEffect(() => {
    selectRef.current = select;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Share live Herdr chat snapshot with root-mounted CommandPalette.
  useEffect(() => {
    if (!chat) return;
    if (!permitted || !snapshot) {
      useHerdrChatSurfaceStore.getState().setSurface(null);
      return;
    }
    useHerdrChatSurfaceStore.getState().setSurface({
      environmentId,
      snapshot,
      titles,
      selectedAddress: selected?.address ?? null,
      outputText,
      select: (terminal) => selectRef.current(terminal),
    });
  }, [chat, environmentId, outputText, permitted, selected?.address, snapshot, titles]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear shared Herdr surface when chat observer unmounts.
  useEffect(() => {
    if (!chat) return;
    return () => {
      useHerdrChatSurfaceStore.getState().setSurface(null);
    };
  }, [chat]);
  return (
    <Context
      value={{
        environment,
        environments,
        changeEnvironment,
        snapshot,
        issue: !permitted ? "permission" : (result?.issue ?? null),
        target: actual,
        selected,
        select,
        files,
        setFiles,
        canAttach,
        includeFinished,
        showFinished: (show) => {
          setInput({
            target: !show && selected?.status === "finished" ? null : target,
            includeFinished: show,
          });
        },
        output: selected && matched ? (snapshot?.output ?? null) : null,
        observing: !result || !matched,
        canControl,
        chat,
        drafts,
        titles,
        conversation: selected && matched ? snapshot?.conversation : undefined,
        screen,
        showScreen: (open) => setScreenFor(open ? (session ?? null) : null),
        earlier,
        pending,
        actionIssue: actionIssue?.key === slot ? actionIssue.reason : null,
        operate,
        refresh: () => {
          setActionIssue(null);
          setInput((current) => ({ ...current }));
        },
      }}
    >
      {children}
    </Context>
  );
}
