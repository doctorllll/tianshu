import "~/index.css";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { page } from "vite-plus/test/browser";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { getClientSettings } from "../../hooks/useSettings";
import { readProject, useProjects } from "../../state/entities";
import {
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { PocketDraftControls, canUsePocketAgent, pocketAgents } from "./PocketDraftControls";
import { readChatOperationTarget, setChatOperationTarget } from "../chat/chatOperationTarget";
import { PocketStart, isPocketStart } from "./PocketStart";

// The store captures storage at import time and may persist after a test unmounts.
// Keep these simulated drafts out of the browser shared with other test files.
vi.hoisted(async () => {
  const { createMemoryStorage } = await import("../../lib/storage");
  vi.stubGlobal("localStorage", createMemoryStorage());
});
vi.unstubAllGlobals();

vi.mock("../../i18n/customLocale", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../i18n/customLocale")>()),
  readCustomLocale: () => "zh-CN",
}));
const fixture = vi.hoisted(() => ({
  id: "studio",
  connected: true,
  allowed: true,
  available: true,
  hasProject: true,
  changed: false,
  open: vi.fn(),
  native: new Map<string, string>(),
  listeners: new Set<() => void>(),
  version: 0,
}));

vi.mock("../../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => fixture.open }));
vi.mock("../../herdr/HerdrProvider", () => ({
  useHerdr: () => ({
    chat: true,
    environment: { environmentId: fixture.id },
    drafts: fixture.native,
    files: new Map(),
  }),
}));
vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => fixture.allowed,
  readEnvironmentScope: () => fixture.allowed,
}));
vi.mock("../../state/shell", async (original) => ({
  ...(await original<typeof import("../../state/shell")>()),
  useEnvironmentShellStatus: () => "live",
}));
vi.mock("../../state/entities", async (original) => {
  const projects = () => [
    {
      id: "p",
      environmentId: "studio",
      title: "设计文档",
      workspaceRoot: "/demo/docs",
      updatedAt: "2026-01-01",
      archivedAt: fixture.hasProject ? null : "2026-01-01",
    },
    {
      id: "alt",
      environmentId: "studio",
      title: "备选项目名称特别长用于验证手机上不会出现横向溢出",
      workspaceRoot: "/demo/alt",
      updatedAt: "2025-12-31",
      archivedAt: fixture.hasProject ? null : "2026-01-01",
    },
    {
      id: "temp",
      environmentId: "studio",
      title: "临时目录",
      workspaceRoot: "/demo/temp",
      isScratch: true,
      updatedAt: "2026-01-01",
    },
    {
      id: "old",
      environmentId: "studio",
      title: "归档记录",
      workspaceRoot: "/demo/old",
      archivedAt: "2026-01-01",
      updatedAt: "2026-01-01",
    },
    {
      id: "p",
      environmentId: "other",
      title: "其他项目",
      workspaceRoot: "/demo/other",
      updatedAt: "2026-01-01",
    },
  ];
  return {
    ...(await original<typeof import("../../state/entities")>()),
    useProjects: projects,
    readProject: (ref: ScopedProjectRef) =>
      projects().find((p) => p.environmentId === ref.environmentId && p.id === ref.projectId) ??
      null,
  };
});
vi.mock("../../state/environments", async (original) => {
  const environment = () => ({
    environmentId: fixture.id,
    label: fixture.id === "studio" ? "工作电脑" : "另一台电脑",
    connection: { phase: fixture.connected ? "connected" : "disconnected" },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: {
          second: { driver: "codex", enabled: true, config: {} },
        },
      },
      operationTargets: [{ id: "node-a", label: "计算节点" }],
    },
  });
  const agents = () => {
    const one = {
      enabled: true,
      installed: true,
      driver: "codex",
      displayName: "助手甲",
      instanceId: "codex",
      status: "ready",
      auth: { status: "authenticated" },
      workspaceSnapshots: [{ cwd: "/demo/docs", models: [{ slug: "special", name: "项目专用" }] }],
      models: [
        { slug: "first", name: "模型一" },
        { slug: "second", name: "模型二", isDefault: true },
      ],
    };
    return [
      { ...one, installed: false },
      { ...one, instanceId: "second", displayName: "助手乙", installed: fixture.available },
    ];
  };
  return {
    ...(await original<typeof import("../../state/environments")>()),
    useEnvironment: environment,
    readEnvironment: environment,
    usePrimaryEnvironmentId: () => {
      useSyncExternalStore(
        (notify) => {
          fixture.listeners.add(notify);
          return () => void fixture.listeners.delete(notify);
        },
        () => fixture.version,
      );
      return fixture.id;
    },
    readPrimaryEnvironmentId: () => (fixture.changed ? "other" : fixture.id),
    useEnvironmentProviders: () =>
      new Map([
        ["studio", agents()],
        ["other", []],
      ]),
    readEnvironmentProviders: agents,
  };
});

// The same computer can get a new provider list without remounting its draft picker.
async function refreshEnvironment() {
  await act(() => {
    fixture.version++;
    for (const notify of fixture.listeners) notify();
  });
}

function setup() {
  fixture.id = "studio";
  fixture.connected = true;
  fixture.allowed = true;
  fixture.available = true;
  fixture.hasProject = true;
  fixture.changed = false;
  fixture.native.clear();
  const store = useComposerDraftStore.getState();
  const suffix = String(++fixture.version);
  const old = DraftId.make("old-note-" + suffix);
  store.setProjectDraftThreadId(
    { environmentId: EnvironmentId.make("studio"), projectId: ProjectId.make("p") },
    old,
  );
  store.setPrompt(old, "Unsent text");
  const draftId = DraftId.make("new-note-" + suffix);
  const threadId = ThreadId.make("new-thread");
  fixture.open.mockReset().mockImplementation(
    async (
      ref: ScopedProjectRef,
      options: {
        preserveDraft: (id: DraftId) => boolean;
        prepareNewDraft: (draftId: DraftId, threadId: ThreadId) => void;
      },
    ) => {
      const key = store.getDraftSession(old)!.logicalProjectKey;
      store.setLogicalProjectDraftThreadId(key, ref, draftId, {
        threadId,
        preservePreviousDraft: options.preserveDraft(old),
      });
      options.prepareNewDraft(draftId, threadId);
      return { draftId, threadId };
    },
  );
  return {
    store,
    old,
    draftId,
    [Symbol.dispose]() {
      store.clearDraftThread(draftId);
      store.clearDraftThread(old);
    },
  };
}

it("recognizes only the explicit Pocket start query", () => {
  expect(isPocketStart("?pocketStart=1")).toBe(true);
  expect(isPocketStart("?other=pocketStart=1")).toBe(false);
  expect(isPocketStart("?pocketStart=0")).toBe(false);
  expect(isPocketStart("")).toBe(false);
});

function Toolbar({ draftId }: { draftId: DraftId }) {
  const env = EnvironmentId.make("studio");
  const session = useComposerDraftStore((s) => s.getDraftSession(draftId));
  const draft = useComposerDraftStore((s) => s.getComposerDraft(draftId));
  const config = useEnvironment(env)?.serverConfig;
  usePrimaryEnvironmentId();
  const project =
    useProjects().find((p) => p.environmentId === env && p.id === session?.projectId) ?? null;
  const entries = providerInstanceEntriesFor(
    useEnvironmentProviders().get(env) ?? [],
    config!.settings,
    project?.id ?? null,
  );
  return (
    <div className="w-full min-w-0 px-3">
      <PocketDraftControls
        draftId={draftId}
        environmentId={env}
        project={project}
        agents={pocketAgents(entries)}
        selected={draft?.activeProvider ?? null}
        disabled={false}
        canChange={() => true}
        onAgent={(id, model) =>
          useComposerDraftStore
            .getState()
            .setModelSelection(draftId, { instanceId: id, model }, { explicit: true })
        }
      />
    </div>
  );
}

it("opens the real draft route directly without a selection screen or a send", async () => {
  using testDraft = setup();
  const { store, old, draftId } = testDraft;
  fixture.available = false;
  await using screen = await render(<PocketStart />, { router: "/?pocketStart=1" });
  expect(fixture.open).toHaveBeenCalledExactlyOnceWith(
    { environmentId: "studio", projectId: "p" },
    expect.objectContaining({ forceNew: true, replace: true, envMode: "local", pocket: true }),
  );
  expect(screen.container.textContent).not.toMatch(/选择项目|创建对话|其他项目/);
  expect(store.getDraftSession(draftId)).toMatchObject({
    environmentId: "studio",
    projectId: "p",
    environmentSelection: "manual",
    loadBalancedEnvironmentId: null,
  });
  expect(store.getComposerDraft(draftId)?.prompt ?? "").toBe("");
  expect(store.getComposerDraft(old)?.prompt).toBe("Unsent text");
  expect(store.getDraftSession(old)).not.toBeNull();
});

it("retains an otherwise empty native draft when starting a new SDK draft", async () => {
  using testDraft = setup();
  const { store, old } = testDraft;
  store.setPrompt(old, "");
  fixture.native.set(old, "Pending native note");
  await using screen = await render(<PocketStart />, { router: "/?pocketStart=1" });
  expect(screen.container.textContent).not.toMatch(/创建对话/);
  expect(fixture.open).toHaveBeenCalledOnce();
  expect(store.getDraftSession(old)?.projectId).toBe("p");
  expect(fixture.native.get(old)).toBe("Pending native note");
});

it("keeps the project and agent on one row at 360px, switching in place with text, previous draft and operation target intact", async () => {
  await page.viewport(360, 640);
  using testDraft = setup();
  const { store, draftId, old } = testDraft;
  await using screen = await render(<PocketStart />, { router: "/?pocketStart=1" });
  store.setPrompt(draftId, "Current text");
  setChatOperationTarget("studio:new-thread", "node-a");
  const alt = DraftId.make("alternate");
  const second = readProjectFixture();
  const key = deriveLogicalProjectKeyFromSettings(
    second,
    selectProjectGroupingSettings(getClientSettings()),
  );
  store.setLogicalProjectDraftThreadId(
    key,
    { environmentId: second.environmentId, projectId: second.id },
    alt,
  );
  store.setPrompt(alt, "Target text");
  await screen.rerender(<Toolbar draftId={draftId} />);
  const projects = screen.getByRole("button", { name: /项目.*设计文档/ });
  const agents = screen.getByRole("button", { name: /智能体.*选择智能体/ });
  const rect = projects.element().getBoundingClientRect();
  const peer = agents.element().getBoundingClientRect();
  expect(rect.top).toBe(peer.top);
  expect(rect.right).toBeLessThanOrEqual(peer.left);
  expect(peer.right).toBeLessThanOrEqual(360);
  await projects.click();
  expect(screen.container.textContent).not.toMatch(/其他项目|归档记录|临时目录/);
  await screen.getByRole("searchbox", { name: "搜索项目" }).fill("备选");
  await screen.getByRole("button", { name: /^备选/ }).click();
  await expect.element(screen.getByRole("button", { name: /项目.*备选/ })).toBeVisible();
  expect(store.getDraftSession(draftId)?.projectId).toBe("alt");
  expect(store.getComposerDraft(old)?.prompt).toBe("Unsent text");
  expect(store.getComposerDraft(alt)?.prompt).toBe("Target text");
  expect(store.getComposerDraft(draftId)?.prompt).toBe("Current text");
  expect(readChatOperationTarget("studio:new-thread")).toBe("node-a");
  await screen.getByRole("button", { name: /智能体/ }).click();
  expect(screen.container.textContent).not.toContain("助手甲");
  await screen.getByRole("button", { name: "助手乙" }).click();
  await expect.element(screen.getByRole("button", { name: /智能体.*助手乙/ })).toBeVisible();
  expect(store.getComposerDraft(draftId)).toMatchObject({
    activeProvider: "second",
    modelSelectionExplicit: true,
    modelSelectionByProvider: { second: { instanceId: "second", model: "second" } },
  });
  expect(screen.container.scrollWidth).toBeLessThanOrEqual(360);
  expect(fixture.open).toHaveBeenCalledOnce();
});

function readProjectFixture() {
  return readProject({
    environmentId: EnvironmentId.make("studio"),
    projectId: ProjectId.make("alt"),
  })!;
}

it("keeps projects accessible without a model and prevents stale selections from crossing computers", async () => {
  using testDraft = setup();
  const { draftId, store } = testDraft;
  await using screen = await render(<PocketStart />, { router: "/?pocketStart=1" });
  fixture.available = false;
  await screen.rerender(<Toolbar draftId={draftId} />);
  await expect.element(screen.getByText(/没有可用模型/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /智能体/ })).toBeDisabled();
  await screen.getByRole("button", { name: /项目.*设计文档/ }).click();
  await screen.getByRole("button", { name: /^备选/ }).click();
  expect(store.getDraftSession(draftId)?.projectId).toBe("alt");
  fixture.available = true;
  await refreshEnvironment();
  await screen.getByRole("button", { name: /智能体/ }).click();
  fixture.changed = true;
  await screen.getByRole("button", { name: "助手乙" }).click();
  await expect.element(screen.getByText(/智能体已变化/)).toBeVisible();
  fixture.id = "other";
  await refreshEnvironment();
  await expect.element(screen.getByText(/电脑已变化/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /项目.*备选/ })).toBeDisabled();
  expect(store.getDraftSession(draftId)?.environmentId).toBe("studio");
});

it("never substitutes another computer on missing scopes, disconnection or no projects", async () => {
  using _draft = setup();
  fixture.allowed = false;
  await using screen = await render(<PocketStart />, { router: "/?pocketStart=1" });
  await expect.element(screen.getByText(/配对缺少/)).toBeVisible();
  fixture.connected = false;
  await refreshEnvironment();
  await expect.element(screen.getByText(/尚未连接/)).toBeVisible();
  fixture.connected = true;
  fixture.allowed = true;
  fixture.hasProject = false;
  await refreshEnvironment();
  await expect.element(screen.getByText(/没有可用项目/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "重试" })).toBeVisible();
  expect(fixture.open).not.toHaveBeenCalled();
});

it("checks the current project catalog before accepting a provider or model", () => {
  using _draft = setup();
  const project = readProject({
    environmentId: EnvironmentId.make("studio"),
    projectId: ProjectId.make("p"),
  })!;
  const id = ProviderInstanceId.make("second");
  expect(canUsePocketAgent(project, id, "special")).toBe(true);
  expect(canUsePocketAgent(project, id, "first")).toBe(false);
  expect(canUsePocketAgent(readProjectFixture(), id, "first")).toBe(true);
});
it.each([
  ["pocketKind=temp", "temp"],
  ["pocketKind=create", "temp"],
  ["pocketProject=alt", "alt"],
] as const)("binds host and explicit destination: %s", async (params, expected) => {
  using _draft = setup();
  await using _screen = await render(<PocketStart />, {
    router: "/?pocketStart=1&pocketEnv=studio&" + params,
  });
  expect(fixture.open).toHaveBeenCalledExactlyOnceWith(
    { environmentId: "studio", projectId: expected },
    expect.objectContaining({ forceNew: true, pocket: true }),
  );
});
it.each([
  "pocketEnv=other&pocketKind=temp",
  "pocketEnv=studio&pocketProject=old",
  "pocketProject=missing",
])("does not fall back to a different project: %s", async (params) => {
  using _draft = setup();
  await using _screen = await render(<PocketStart />, { router: "/?pocketStart=1&" + params });
  expect(fixture.open).not.toHaveBeenCalled();
});
