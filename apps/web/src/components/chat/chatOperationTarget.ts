import { uiText } from "~/i18n";
import { localStore, parseCategoryOverrides } from "../../threadCategories";

// A draft reserves its thread id before launch. Only keep the target id under
// that scoped thread key, never a machine label, address or connection data.
const choices = localStore("tianshu:chat-operation-targets:v1", parseCategoryOverrides, {});

export function useChatOperationTarget(threadKey: string) {
  return choices.use()[threadKey] ?? "";
}

export function readChatOperationTarget(threadKey: string) {
  return choices.read()[threadKey] ?? "";
}

export function setChatOperationTarget(threadKey: string, target: string) {
  const next = { ...choices.read() };
  if (target) next[threadKey] = target;
  else delete next[threadKey];
  return choices.write(next);
}

export function chatOperationError(kind: "unavailable" | "unsupported" | "storage" | "automatic") {
  switch (kind) {
    case "unavailable":
      return uiText("The operation computer is unavailable. Choose another before sending.");
    case "unsupported":
      return uiText("Use a standard single-model message for remote operations.");
    case "storage":
      return uiText("Could not save the operation computer on this device.");
    case "automatic":
      return uiText("Choose a fixed agent computer before selecting an operation computer.");
  }
}
