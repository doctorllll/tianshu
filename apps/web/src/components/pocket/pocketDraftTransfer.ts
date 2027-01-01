import type { AnyRouter } from "@tanstack/react-router";
import { flushSync } from "react-dom";
import type { ProjectId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  type DraftId,
  composerDraftHasUserContent,
  useComposerDraftStore,
} from "../../composerDraftStore";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";

type Status = "loading" | "empty" | "occupied" | "changed" | "failed" | "ok";
interface Destination {
  draftId: DraftId;
  threadId: ThreadId;
  environmentId: EnvironmentId;
  projectId: ProjectId;
  valid: () => boolean;
}
interface PocketEditor {
  draftId: DraftId;
  editor: { current: ComposerPromptEditorHandle | null };
  prompt: { current: string };
  busy: () => boolean;
}
interface Request {
  id: string;
  destination?: Destination;
  editor?: PocketEditor;
  terminal?: "failed" | "changed" | "occupied";
  accepted?: boolean;
}

const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value);

// One private handoff per loopback WebView. No target, prompt or credential in the URL.
let pending: Request | null = null;

export function bindPocketDraft(id: string | null, destination: Destination) {
  if (pending && pending.id === id && !pending.destination && !pending.terminal)
    pending.destination = destination;
}

export function attachPocketEditor(editor: PocketEditor) {
  const request = pending;
  if (!request || request.destination?.draftId !== editor.draftId) return;
  request.editor = editor;
  return () => {
    if (request.editor === editor) delete request.editor;
  };
}

export function createPocketDraftApi(router: AnyRouter, initialSearch: string) {
  const query = new URLSearchParams(initialSearch);
  const initial = query.get("pocketRequest");
  pending = query.get("pocketStart") === "1" && validId(initial) ? { id: initial } : null;

  function inspect(id: string): Status {
    const request = pending;
    if (!request || !validId(id) || request.id !== id) return "changed";
    if (request.terminal) return request.terminal;
    if (router.state.status === "pending") return "loading";
    const target = request.destination;
    if (!target) return "loading";
    const { draftId } = target;
    const { pathname, state } = router.state.location;
    const store = useComposerDraftStore.getState();
    const session = store.getDraftSession(draftId);
    if (
      pathname !== "/draft/" + encodeURIComponent(draftId) ||
      state.pocketDraftId !== draftId ||
      !session ||
      session.promotedTo ||
      session.environmentId !== target.environmentId ||
      session.projectId !== target.projectId ||
      session.threadId !== target.threadId ||
      session.environmentSelection !== "manual" ||
      session.loadBalancedEnvironmentId ||
      !target.valid()
    )
      return (request.terminal = "changed");

    const receiver = request.editor;
    const editor = receiver?.editor.current;
    if (!receiver || !editor) return "loading";
    const status = editor.draftInputStatus?.() ?? "loading";
    if (status !== "ready") return status;
    const draft = store.getComposerDraft(draftId);
    const value = editor.readSnapshot().value;
    if (request.accepted) {
      return draft?.memoryOnlyPrompt && value && draft.prompt === value ? "ok" : "changed";
    }
    if (
      value ||
      receiver.prompt.current ||
      draft?.prompt ||
      composerDraftHasUserContent(draft) ||
      receiver.busy()
    )
      return (request.terminal = "occupied");
    return "empty";
  }

  return {
    __pocketStartDraft(id: string, suffix = "") {
      if (
        typeof suffix !== "string" ||
        (suffix &&
          !/^&pocketEnv=[a-zA-Z0-9_~.:%-]{1,1536}&(?:pocketKind=(?:temp|create)|pocketProject=[a-zA-Z0-9_~.:%-]{1,1536})$/.test(
            suffix,
          ))
      )
        return false;
      if (!validId(id)) return false;
      if (pending?.id === id) return true;
      if (!router.state.matches.length || router.state.status === "pending") return false;
      const request: Request = { id };
      pending = request;
      void router
        .navigate({ href: "/?pocketStart=1&pocketRequest=" + id + suffix, replace: true })
        .catch(() => {
          request.terminal = "failed";
        });
      return true;
    },
    __pocketDraftState(id: string): Status {
      try {
        return inspect(id);
      } catch {
        return "failed";
      }
    },
    __pocketAdoptDraft(id: string, text: string): Status {
      if (!validId(id) || pending?.id !== id) return "changed";
      if (typeof text !== "string" || text.length === 0 || text.length > 32000) return "failed";
      const request = pending;
      try {
        const status = inspect(id);
        if (status !== "empty") return status;
        const target = request.destination!;
        // The editor is controlled by the SDK store. Recheck synchronously before writing and
        // acknowledge only after the actual Tiptap document contains the exact native input.
        flushSync(() => {
          if (inspect(id) !== "empty" || pending !== request) return;
          request.accepted = true;
          useComposerDraftStore.getState().setPrompt(target.draftId, text, { memoryOnly: true });
        });
        const editor = request.editor?.editor.current;
        if (
          !request.accepted ||
          !editor ||
          inspect(id) !== "ok" ||
          editor.readSnapshot().value !== text
        )
          return (request.terminal = "failed");
        request.editor!.prompt.current = text;
        editor.focusAtEnd();
        return inspect(id);
      } catch {
        return (request.terminal = "failed");
      }
    },
  };
}
