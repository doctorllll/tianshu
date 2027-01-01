import "~/index.css";
import { EnvironmentId, ProjectId, ThreadId, ProviderInstanceId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { useRef, useLayoutEffect } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import {
  DraftId,
  partializeComposerDraftStoreState,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../composerDraftStore";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { attachPocketEditor, bindPocketDraft, createPocketDraftApi } from "./pocketDraftTransfer";

vi.mock(import("../../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig, DEFAULT_KEYBINDINGS } =
    await import("@t3tools/shared/keybindings");
  return {
    ...(await original()),
    primaryServerKeybindingsAtom: Atom.make(
      compileResolvedKeybindingsConfig([...DEFAULT_KEYBINDINGS]),
    ),
  };
});

const nonce = "a".repeat(32);
let serial = 0;
const commands = vi.fn(() => false);

function Input({
  id,
  busy,
  disabled = false,
}: {
  id: DraftId;
  busy: () => boolean;
  disabled?: boolean;
}) {
  const editor = useRef<ComposerPromptEditorHandle>(null);
  const prompt = useRef("");
  const value = useComposerThreadDraft(id).prompt;
  useLayoutEffect(() => attachPocketEditor({ editor, prompt, draftId: id, busy }), [id, busy]);
  return (
    <ComposerPromptEditorTiptap
      editorRef={editor}
      draftKey={id}
      value={value}
      cursor={value.length}
      richTextEnabled
      contextRecords={new Map()}
      skills={[]}
      disabled={disabled}
      placeholder=""
      onChange={(text) => {
        prompt.current = text;
        useComposerDraftStore.getState().setPrompt(id, text);
      }}
      onPaste={() => {}}
      onCommandKeyDown={commands}
    />
  );
}

function setup(cold = true) {
  const draftId = DraftId.make("quick-" + ++serial);
  const threadId = ThreadId.make("thread-" + serial);
  const ref = { environmentId: EnvironmentId.make("desk"), projectId: ProjectId.make("sample") };
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(ref, draftId, { threadId, environmentSelection: "manual" });
  store.setModelSelection(
    draftId,
    { instanceId: ProviderInstanceId.make("example"), model: "demo" },
    { explicit: true },
  );
  const route = { pathname: "/draft/" + draftId, state: { pocketDraftId: draftId } };
  const navigate = vi.fn().mockResolvedValue(undefined);
  const router = {
    state: { matches: [{}], status: "idle", location: route },
    navigate,
  } as unknown as AnyRouter;
  const api = createPocketDraftApi(router, cold ? "?pocketStart=1&pocketRequest=" + nonce : "");
  const target = { ...ref, draftId, threadId, valid: vi.fn(() => true) };
  if (cold) bindPocketDraft(nonce, target);
  const busy = vi.fn(() => false);
  const input = <Input id={draftId} busy={busy} />;
  return { store, draftId, threadId, target, api, route, busy, navigate, input };
}

it("adopts only into the ready Tiptap editor, never sends, and excludes only this draft's text from persistence", async () => {
  await page.viewport(360, 640);
  const { store, draftId, api, input, navigate } = setup();
  const prompt = "随行输入测试 📎\n第二段 ‘示例’";
  expect(api.__pocketDraftState(nonce)).toBe("loading");
  expect(api.__pocketAdoptDraft(nonce, prompt)).toBe("loading");
  await using screen = await render(input);
  await expect.poll(() => api.__pocketDraftState(nonce)).toBe("empty");
  expect(api.__pocketAdoptDraft(nonce, prompt)).toBe("ok");
  expect(api.__pocketDraftState(nonce)).toBe("ok");
  const editor = screen.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent(prompt.replace("\n", ""));
  await expect.element(editor).toHaveFocus();
  expect(api.__pocketAdoptDraft(nonce, "should never replace")).toBe("ok");
  expect(store.getComposerDraft(draftId)).toMatchObject({
    prompt,
    activeProvider: "example",
    modelSelectionExplicit: true,
  });
  const plain = DraftId.make("ordinary");
  store.setProjectDraftThreadId(
    { environmentId: EnvironmentId.make("desk"), projectId: ProjectId.make("ordinary") },
    plain,
  );
  store.setPrompt(plain, "ordinary input");
  await act(() => store.setPrompt(draftId, prompt + " modified"));
  const persisted = partializeComposerDraftStoreState(useComposerDraftStore.getState());
  expect(persisted.draftsByThreadKey[plain]?.prompt).toBe("ordinary input");
  expect(persisted.draftsByThreadKey[draftId]?.prompt).toBe("");
  expect(persisted.draftsByThreadKey[draftId]?.activeProvider).toBe("example");
  expect(JSON.stringify(persisted)).not.toContain("随行输入测试");
  expect(navigate).not.toHaveBeenCalled();
  expect(commands).not.toHaveBeenCalled();
});

it("keeps existing web edits even if native polling saw an empty draft", async () => {
  const { api, draftId, store, input } = setup();
  await using screen = await render(input);
  await expect.poll(() => api.__pocketDraftState(nonce)).toBe("empty");
  await act(() => store.setPrompt(draftId, "already entered"));
  expect(api.__pocketAdoptDraft(nonce, "incoming")).toBe("occupied");
  expect(store.getComposerDraft(draftId)?.prompt).toBe("already entered");
  expect(
    partializeComposerDraftStoreState(useComposerDraftStore.getState()).draftsByThreadKey[draftId]
      ?.prompt,
  ).toBe("already entered");
  await expect.element(screen.getByTestId("composer-editor")).toHaveTextContent("already entered");
});

it("supports warm startup once, ignores stale ids and leaves older Pocket clients unchanged", async () => {
  const { api, navigate, input, target } = setup(false);
  expect(api.__pocketDraftState(nonce)).toBe("changed");
  expect(api.__pocketStartDraft("not-a-request")).toBe(false);
  expect(api.__pocketStartDraft(nonce)).toBe(true);
  expect(api.__pocketStartDraft(nonce)).toBe(true);
  expect(navigate).toHaveBeenCalledExactlyOnceWith({
    href: "/?pocketStart=1&pocketRequest=" + nonce,
    replace: true,
  });
  bindPocketDraft(nonce, target);
  await using screen = await render(input);
  await expect.poll(() => api.__pocketDraftState(nonce)).toBe("empty");
  expect(api.__pocketAdoptDraft(nonce, "")).toBe("failed");
  expect(api.__pocketAdoptDraft(nonce, "a".repeat(32001))).toBe("failed");
  expect(api.__pocketStartDraft("b".repeat(32))).toBe(true);
  expect(api.__pocketAdoptDraft(nonce, "incoming")).toBe("changed");
  expect(screen.container.textContent).not.toContain("incoming");
});

it.each(["route", "project", "auth", "busy", "promotion"])(
  "rejects handoff if %s changed",
  async (kind) => {
    const { api, draftId, store, input, target, busy, route } = setup();
    await using screen = await render(input);
    await expect.poll(() => api.__pocketDraftState(nonce)).toBe("empty");
    if (kind === "route") route.pathname = "/draft/unrelated";
    if (kind === "project")
      store.setDraftThreadContext(draftId, {
        projectRef: { environmentId: target.environmentId, projectId: ProjectId.make("different") },
      });
    if (kind === "auth") target.valid.mockReturnValue(false);
    if (kind === "busy") busy.mockReturnValue(true);
    if (kind === "promotion") store.markDraftThreadPromoting(draftId);
    expect(api.__pocketAdoptDraft(nonce, "incoming")).toBe(
      kind === "busy" ? "occupied" : "changed",
    );
    expect(store.getComposerDraft(draftId)?.prompt ?? "").toBe("");
    expect(screen.container.textContent).not.toContain("incoming");
  },
);

it("returns control to Android if the mounted editor is read-only", async () => {
  const { api, draftId, busy } = setup();
  await using screen = await render(<Input id={draftId} busy={busy} disabled />);
  await expect.poll(() => api.__pocketDraftState(nonce)).toBe("failed");
  expect(api.__pocketAdoptDraft(nonce, "held by the sender")).toBe("failed");
  expect(screen.container.textContent).not.toContain("held by the sender");
});
