import {
  AuthAdministrativeClientScopes,
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ServerOperationTarget,
} from "@t3tools/contracts";
import { HerdrMessage } from "@t3tools/contracts";
import { operationPrompt, splitOperationTarget } from "@t3tools/shared/composerContextReferences";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AuthenticatedSession } from "./auth/EnvironmentAuth.ts";
import type { ServerConfig } from "./config.ts";
import { readThemeFileGuarded } from "./environmentTheme.ts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Resolves a sibling for the guarded local read.
import * as NodePath from "node:path";

const isHerdrMessage = Schema.is(HerdrMessage);
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(1),
      phoneSessionId: Schema.String.check(
        Schema.isPattern(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i),
      ),
      phoneSessionMethod: Schema.optionalKey(
        Schema.Literals(["browser-session-cookie", "bearer-access-token"]),
      ),
      targets: Schema.Array(ServerOperationTarget),
    }),
  ),
  { onExcessProperty: "error" },
);

/** Only server-verified claims identify the local desktop or the explicitly paired phone.
 * These labels are discovery hints. They never grant permission to execute anything. */
export function loadOperationTargets(
  config: Pick<ServerConfig["Service"], "mode" | "settingsPath">,
  session: AuthenticatedSession,
  read = readThemeFileGuarded,
): ReadonlyArray<ServerOperationTarget> | undefined {
  if (config.mode !== "desktop" || !session.scopes.includes(AuthOrchestrationOperateScope)) return;
  const desktop =
    session.subject === "desktop-bootstrap" &&
    session.method === "bearer-access-token" &&
    AuthAdministrativeClientScopes.every((scope) => session.scopes.includes(scope));
  // The legacy bridge used a browser cookie. The pinned id and explicit
  // method below are both necessary; the scopes alone identify no client.
  const pocket =
    session.scopes.length === 3 &&
    session.scopes.includes(AuthOrchestrationReadScope) &&
    session.scopes.includes(AuthFilesystemReadScope) &&
    ((session.method === "bearer-access-token" && session.subject === "tianshu-pocket") ||
      (session.method === "browser-session-cookie" && session.subject !== "mcp-client"));
  if (!desktop && !pocket) return;

  const parsed = localOperationPolicy(config, read);
  if (!parsed) return;
  if (
    !desktop &&
    (session.sessionId !== parsed.phoneSessionId ||
      session.method !== (parsed.phoneSessionMethod ?? "bearer-access-token"))
  )
    return;
  return parsed.targets.map(({ id, label }) => ({ id, label }));
}

function localOperationPolicy(
  config: Pick<ServerConfig["Service"], "mode" | "settingsPath">,
  read = readThemeFileGuarded,
) {
  if (config.mode !== "desktop") return;
  const file = NodePath.join(NodePath.dirname(config.settingsPath), "operation-targets.json");
  const raw = read(file, 64 * 1024);
  if (raw === null) return;
  const parsed = decode(raw);
  if (Option.isNone(parsed)) return;
  const { targets } = parsed.value;
  // No allowed key or value contains a colon. Detect duplicate JSON keys that
  // would otherwise be silently overwritten when parsing the private file.
  const properties = Object.keys(parsed.value).length + 2 * targets.length;
  if (targets.length === 0 || raw.split(":").length !== properties + 1) return;
  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const { id, label } of targets) {
    const name = label.normalize("NFKC").toLowerCase().replace(/ +/g, " ");
    if (ids.has(id) || labels.has(name)) return;
    ids.add(id);
    labels.add(name);
  }
  return parsed.value;
}

export function permitsOperation(
  text: string | undefined,
  config: Pick<ServerConfig["Service"], "mode" | "settingsPath">,
  session: AuthenticatedSession,
  read = readThemeFileGuarded,
) {
  const { id } = splitOperationTarget(text?.trimEnd() ?? "");
  return !id || !!loadOperationTargets(config, session, read)?.some((target) => target.id === id);
}

// A webhook body must not add, replace or erase a task's saved SSH target.
export function permitsScheduledOperation(
  saved: string,
  rendered: string,
  config: Pick<ServerConfig["Service"], "mode" | "settingsPath"> | undefined,
  read = readThemeFileGuarded,
) {
  const id = splitOperationTarget(saved.trimEnd()).id;
  return (
    id === splitOperationTarget(rendered.trimEnd()).id &&
    (!id || !!(config && localOperationPolicy(config, read)?.targets.some((t) => t.id === id)))
  );
}

// Only text sent directly to a native agent can carry a target. The server
// projects the same instruction as an SDK turn. It never executes the text.
export function projectNativeOperation(
  text: string,
  direct: boolean,
  allowed: (text: string) => boolean,
) {
  const trimmed = text.trimEnd();
  const marked = splitOperationTarget(trimmed);
  if (!marked.id) return { text } as const;
  if (
    !direct ||
    !allowed(trimmed) ||
    !marked.text.trim() ||
    marked.text.trimStart().startsWith("/") ||
    splitOperationTarget(marked.text.trimEnd()).id
  )
    return { reason: "blocked" } as const;
  const projected = operationPrompt(trimmed);
  return isHerdrMessage(projected)
    ? ({ text: projected } as const)
    : ({ reason: "tooLarge" } as const);
}
