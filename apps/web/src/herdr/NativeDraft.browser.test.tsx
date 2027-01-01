import {
  scopedThreadKey,
  scopeThreadRef,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import {
  readChatOperationTarget,
  setChatOperationTarget,
} from "../components/chat/chatOperationTarget";
import { withOperationTarget } from "../components/operation/operationTarget";
import { NativeInput } from "./NativeSession";
import { draftKey } from "./nativeChat.logic";
import { stageNativeOpening } from "./nativeOperation";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { NativeDraft } from "./NativeDraft";

const herdr = vi.hoisted(() => ({ state: undefined as unknown }));
vi.mock("./HerdrProvider", () => ({ useHerdr: () => herdr.state }));
vi.mock("./HerdrPage", () => ({ useIssueText: () => null }));
vi.mock("./NativeChatList", () => ({ useChatProject: () => ({ project: { id: "project" } }) }));

it("starts the agent with the model and effort shown on the buttons", async () => {
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("project");
  const draftId = DraftId.make("native-draft");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(environmentId, projectId), draftId);
  const operate = vi.fn(async () => true);
  const agent = (name: string, model: string) => ({
    agent: name,
    launcher: name,
    defaultModel: `${name}-default`,
    models: [`${name}-default`, model].map((id) => ({ id, efforts: ["low", "high"] })),
    defaultEffort: "low",
  });
  herdr.state = {
    chat: true,
    canControl: true,
    environment: { environmentId },
    snapshot: {
      launch: {
        chatProjectId: projectId,
        workspace: "studio",
        agents: [agent("claude", "opus"), agent("codex", "astra")],
      },
    },
    drafts: new Map(),
    files: new Map(),
    operate,
  };

  const key = scopedThreadKey(
    scopeThreadRef(
      environmentId,
      useComposerDraftStore.getState().getDraftSession(draftId)!.threadId,
    ),
  );
  await using screen = await render(
    <NativeDraft id={draftId} threadKey={key}>
      classic composer
    </NativeDraft>,
  );
  const picker = screen.getByTestId("native-model-picker");
  await userEvent.click(picker);
  await userEvent.click(page.getByTestId("native-choose-codex"));
  await userEvent.click(page.getByTestId("native-model-astra"));
  await expect.element(picker).toHaveAccessibleName("Codex · astra");
  await userEvent.click(screen.getByTestId("native-effort-picker"));
  await userEvent.click(page.getByTestId("native-effort-high"));
  await expect.element(screen.getByTestId("native-effort-picker")).toHaveTextContent("High");

  await userEvent.type(screen.getByTestId("native-text"), "Tidy the notes{Enter}");
  expect(operate).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "start", agent: "codex", model: "astra", effort: "high" }),
    "Tidy the notes",
    draftId,
    key,
  );
});

function operationFixture(name: string) {
  const environmentId = EnvironmentId.make("host-" + name);
  const projectId = ProjectId.make("project");
  const draftId = DraftId.make("draft-" + name);
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(scopeProjectRef(environmentId, projectId), draftId);
  const source = scopedThreadKey(
    scopeThreadRef(environmentId, store.getDraftSession(draftId)!.threadId),
  );
  const target = { address: "t1", createdAt: 45, coreId: "test-core" };
  const direct = draftKey(environmentId, target, "direct");
  const intent = draftKey(environmentId, target, "opening");
  const drafts = new Map<string, string>();
  const operate = vi.fn(async () => true);
  const operationTargets = [{ id: "node-a", label: "Studio" }];
  const state = {
    chat: true,
    canControl: true,
    target,
    selected: { ...target, native: { agent: "codex", model: "demo" }, status: "idle" },
    environment: { environmentId, serverConfig: { operationTargets } },
    snapshot: {
      coreId: target.coreId,
      terminals: [],
      launch: { chatProjectId: projectId, agents: [{ agent: "codex", launcher: "codex" }] },
    },
    drafts,
    files: new Map(),
    operate,
  };
  herdr.state = state;
  return { drafts, target, source, direct, intent, draftId, state, operate };
}

it("moves the SDK draft target to the native conversation and uses it for later direct messages", async () => {
  using _locale = testUiLocale("en");
  const { drafts, source, direct, intent, draftId, target, operate } = operationFixture("native");
  expect(setChatOperationTarget(source, "node-a")).toBe(true);
  await using screen = await render(
    <NativeDraft id={draftId} threadKey={source}>
      fallback
    </NativeDraft>,
  );
  const opening = withOperationTarget("First note", "node-a");
  await userEvent.type(screen.getByTestId("native-text"), "First note{Enter}");
  expect(operate).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "start" }),
    opening,
    draftId,
    source,
  );
  stageNativeOpening({ drafts, source, direct, intent, opening, arm: true });
  expect(readChatOperationTarget(source)).toBe("");
  expect(readChatOperationTarget(direct)).toBe("node-a");
  expect(drafts.get(direct)).toBe("First note");

  await screen.rerender(
    <div style={{ paddingTop: "45vh" }}>
      <NativeInput drafts={drafts} />
    </div>,
  );
  await expect.element(screen.getByRole("button", { name: /Studio/ })).toBeVisible();
  await expect.element(screen.getByTestId("native-text")).toHaveValue("");
  expect(operate).toHaveBeenCalledWith(
    { kind: "send", target, from: null, text: opening },
    undefined,
    direct,
  );
  expect(drafts.has(intent)).toBe(false);
  await userEvent.type(screen.getByTestId("native-text"), "Next note{Enter}");
  expect(operate).toHaveBeenLastCalledWith(
    { kind: "send", target, from: null, text: withOperationTarget("Next note", "node-a") },
    undefined,
    direct,
  );
  await screen.getByRole("button", { name: /Studio/ }).click();
  await page.getByRole("button", { name: /Same as agent/ }).click();
  await userEvent.type(screen.getByTestId("native-text"), "Local note{Enter}");
  expect(operate).toHaveBeenLastCalledWith(
    { kind: "send", target, from: null, text: "Local note" },
    undefined,
    direct,
  );
});

it("does not send a slash command or fall back to the host if the target disappears during startup", async () => {
  using _locale = testUiLocale("en");
  const { drafts, source, direct, intent, draftId, state, operate } =
    operationFixture("disconnected");
  expect(setChatOperationTarget(source, "node-a")).toBe(true);
  await using screen = await render(
    <NativeDraft id={draftId} threadKey={source}>
      fallback
    </NativeDraft>,
  );
  await userEvent.type(screen.getByTestId("native-text"), "/clear{Enter}");
  expect(operate).not.toHaveBeenCalled();
  stageNativeOpening({
    drafts,
    source,
    direct,
    intent,
    opening: withOperationTarget("Do not send", "node-a"),
    arm: true,
  });
  state.environment.serverConfig.operationTargets = [];
  await screen.rerender(<NativeInput drafts={drafts} />);
  await expect.element(screen.getByRole("button", { name: /Unavailable computer/ })).toBeVisible();
  await expect.element(screen.getByTestId("native-text")).toHaveValue("Do not send");
  expect(drafts.has(intent)).toBe(false);
  await screen.getByTestId("native-send").click();
  expect(operate).not.toHaveBeenCalled();
});

it.each([true, false])(
  "keeps the chosen computer through startup and sends only for an empty conversation (has messages: %s)",
  async (hasMessages) => {
    const { drafts, source, direct, intent, state, target, operate } = operationFixture(
      hasMessages ? "resumed" : "starting",
    );
    expect(setChatOperationTarget(source, "node-a")).toBe(true);
    const opening = withOperationTarget("Check the draft", "node-a");
    stageNativeOpening({ drafts, source, direct, intent, opening, arm: true });
    state.selected.status = "working";
    await using screen = await render(<NativeInput drafts={drafts} />);
    expect(operate).not.toHaveBeenCalled();
    expect(drafts.get(intent)).toBe(opening);
    herdr.state = {
      ...state,
      selected: { ...state.selected, status: "idle" },
      conversation: { messages: hasMessages ? [{ text: "Already sent" }] : [] },
    };
    await screen.rerender(<NativeInput drafts={drafts} />);
    expect(drafts.has(intent)).toBe(false);
    expect(readChatOperationTarget(direct)).toBe("node-a");
    if (hasMessages) {
      expect(operate).not.toHaveBeenCalled();
      expect(drafts.get(direct)).toBe("Check the draft");
    } else {
      expect(operate).toHaveBeenCalledExactlyOnceWith(
        { kind: "send", target, from: null, text: opening },
        undefined,
        direct,
      );
    }
  },
);
