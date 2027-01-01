import { uiText } from "~/i18n";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { getLocalStorageItem, useLocalStorage } from "./hooks/useLocalStorage";

const KEY = "tianshu:file-open:v1";
const FileOpen = Schema.Literals(["panel", "system", "finder"]);
export type FileOpenPreference = typeof FileOpen.Type;
export const fileOpenLabels = {
  get panel() {
    return uiText("Prefer sidebar preview");
  },
  get system() {
    return uiText("Use the system default app");
  },
  get finder() {
    return uiText("Reveal in Finder");
  },
} as const;

export function isPhoneClient(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /android|iphone|ipad|ipod|tianshupocket/i.test(navigator.userAgent)
  );
}

export function useFileOpenPreference() {
  return useLocalStorage(KEY, "panel", FileOpen);
}

export function readFileOpenPreference(): FileOpenPreference {
  try {
    return getLocalStorageItem(KEY, FileOpen) ?? "panel";
  } catch {
    return "panel";
  }
}

// Never launch executable files, bundles or scripts from an agent-generated link.
export function canOpenWithSystem(path: string) {
  return /\.(?:docx?|xlsx?|pptx?|od[pts]|rtf|epub|pdf|pages|numbers|key|wps|et|dps|md|mdx|markdown|txt|log|html?|csv|tsv|png|jpe?g|gif|webp|heic|tiff?|bmp|mp[34]|m4[av]|mov|wav|avi|mkv|webm)$/i.test(
    path,
  );
}

export function fileOpenAction(
  path: string,
  preference: FileOpenPreference,
  canPreview: boolean,
): FileOpenPreference {
  if (isPhoneClient()) return "panel";
  if (preference === "finder") return "finder";
  const needsExternalViewer = /\.(?:doc|xls|ppt|pages|numbers|key|wps|et|dps)$/i.test(path);
  if (preference === "panel" && canPreview && !needsExternalViewer) return "panel";
  return canOpenWithSystem(path) ? "system" : "finder";
}

// Only a recent, explicit click may fall back to the local Office app. Restored
// tabs, background refreshes, attachments and phone sessions must never launch it.
let lastOfficeClick: { ref: ScopedThreadRef; path: string; expires: number } | null = null;

export function recordPanelClick(ref: ScopedThreadRef, path: string) {
  lastOfficeClick =
    !isPhoneClient() && /\.(docx|xlsx|pptx)$/i.test(path) && readFileOpenPreference() === "panel"
      ? { ref, path, expires: Date.now() + 45000 }
      : null;
}

export function takeOfficeFallback(ref: ScopedThreadRef, path: string) {
  const click = lastOfficeClick;
  if (
    !click ||
    path !== click.path ||
    ref.environmentId !== click.ref.environmentId ||
    ref.threadId !== click.ref.threadId
  )
    return false;
  lastOfficeClick = null;
  return !isPhoneClient() && click.expires >= Date.now() && readFileOpenPreference() === "panel";
}
