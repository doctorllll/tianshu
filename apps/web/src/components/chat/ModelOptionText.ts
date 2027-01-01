import { msg } from "gt-react";
import { uiText } from "~/i18n";
import { m, type MessageResolver } from "~/i18n/messages";

// Providers send display strings alongside stable ids. Localize only the display copy.
const MODEL_OPTION_COPY = new Map([
  ["Reasoning Effort", msg("Reasoning Effort", { $context: "model picker option" })],
  ["Thinking", msg("Thinking", { $context: "model picker option" })],
  ["Service Tier", msg("Service Tier", { $context: "model picker option" })],
  ["Cyber Access", msg("Cyber Access", { $context: "model picker option" })],
  ["Extra high", msg("Extra high", { $context: "model picker option" })],
  ["Xhigh", msg("Xhigh", { $context: "model picker option" })],
  ["Max", msg("Max", { $context: "model picker option" })],
  ["Ultra", msg("Ultra", { $context: "model picker option" })],
  ["Adaptive", msg("Adaptive", { $context: "model picker option" })],
  ["Ultrathink", msg("Ultrathink", { $context: "model picker option" })],
  ["Ultracode", msg("Ultracode", { $context: "model picker option" })],
  ["Session Mode", msg("Session Mode", { $context: "model picker option" })],
  ["Session mode", msg("Session mode", { $context: "model picker option" })],
  ["Code", msg("Code", { $context: "model picker option" })],
  ["Bypass Permissions", msg("Bypass Permissions", { $context: "model picker option" })],
  ["Auto-approve tools", msg("Auto-approve tools", { $context: "model picker option" })],
  ["Auto-accept edits", msg("Auto-accept edits", { $context: "model picker option" })],
  ["Read Only", msg("Read Only", { $context: "model picker option" })],
  ["Read-only", msg("Read-only", { $context: "model picker option" })],
  ["Accept Edits", msg("Accept Edits", { $context: "model picker option" })],
  ["Plan Mode", msg("Plan Mode", { $context: "model picker option" })],
  [
    "Even faster, more expensive",
    msg("Even faster, more expensive", { $context: "model picker option" }),
  ],
  ["Faster, more expensive", msg("Faster, more expensive", { $context: "model picker option" })],
  [
    "xhigh effort plus multi-agent workflow orchestration",
    msg("xhigh effort plus multi-agent workflow orchestration", {
      $context: "model picker option",
    }),
  ],
  [
    "Set the service tier T3 Code sends with provider requests",
    msg("Set the service tier T3 Code sends with provider requests", {
      $context: "model picker option",
    }),
  ],
  [
    "Session mode advertised by the ACP agent.",
    msg("Session mode advertised by the ACP agent.", { $context: "model picker option" }),
  ],
]);

export function modelOptionText(value: string, resolve: MessageResolver = m): string {
  const entry = MODEL_OPTION_COPY.get(value);
  return entry === undefined ? uiText(value) : resolve(entry);
}

// The runtime joins selected labels with " · " and appends speed or switch states.
export function modelTraitsLabel(value: string, resolve: MessageResolver = m): string {
  return value
    .split(" · ")
    .map((part) => {
      const tail = / (On|Off|Fast|Ultrafast)$/.exec(part);
      if (!tail) return modelOptionText(part, resolve);
      return `${modelOptionText(part.slice(0, tail.index), resolve)} ${modelOptionText(tail[1]!, resolve)}`;
    })
    .join(" · ");
}
