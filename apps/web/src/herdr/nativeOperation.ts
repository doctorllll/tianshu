import {
  chatOperationError,
  readChatOperationTarget,
  setChatOperationTarget,
} from "../components/chat/chatOperationTarget";
import {
  withOperationTarget,
  splitOperationTarget,
  operationPrompt,
} from "@t3tools/shared/composerContextReferences";
import { toastManager } from "../components/ui/toast";
import { uiText } from "~/i18n";

export function chooseNativeOperation(key: string, id: string) {
  if (readChatOperationTarget(key) === id || setChatOperationTarget(key, id)) return true;
  toastManager.add({ type: "error", title: chatOperationError("storage") });
  return false;
}

export function prepareNativeOperation(
  text: string,
  key: string,
  selected: string,
  targets: ReadonlyArray<{ readonly id: string }> | undefined,
) {
  const marked = splitOperationTarget(text).id;
  if (
    selected !== readChatOperationTarget(key) ||
    (selected && !targets?.some((target) => target.id === selected)) ||
    (marked && marked !== selected)
  ) {
    toastManager.add({ type: "warning", title: chatOperationError("unavailable") });
    return null;
  }
  if (!selected) return text;
  if (/^\/[^\s/]*(?:\s|$)/.test(text.trimStart())) {
    toastManager.add({ type: "warning", title: chatOperationError("unsupported") });
    return null;
  }
  const wrapped = withOperationTarget(text, selected);
  if (operationPrompt(wrapped).length > 16384) {
    toastManager.add({
      type: "warning",
      title: uiText("Shorten the message before sending it to an operation computer."),
    });
    return null;
  }
  return wrapped;
}

// The editable text survives a reload. The one-shot intent (including its
// original target) lives in memory only, and is consumed once the CLI is ready.
export function stageNativeOpening(input: {
  drafts: Map<string, string>;
  direct: string;
  intent: string;
  source: string | undefined;
  opening: string;
  arm: boolean;
}) {
  const { drafts, direct, intent, source, opening, arm } = input;
  const { text, id } = splitOperationTarget(opening);
  const unchanged = !source || readChatOperationTarget(source) === id;
  const saved = chooseNativeOperation(direct, id);
  drafts.set(direct, saved ? text : opening);
  if (arm && saved && unchanged) drafts.set(intent, opening);
  if (source && id && saved && unchanged) chooseNativeOperation(source, "");
}
