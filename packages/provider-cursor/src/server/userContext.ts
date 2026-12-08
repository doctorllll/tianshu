// Cursor applies user rules (`~/.cursor/rules`) and the `additional_context` of user sessionStart
// hooks (`~/.cursor/hooks.json`) to every conversation. The Cursor SDK does neither: it keeps only
// the rules under a workspace root, and its session runner discards what a sessionStart hook
// returns. Tianshu gathers both here and passes them in the conversation's first message instead.

import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { parse as parseYamlDocument } from "yaml";

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const MAX_RULE_DEPTH = 5;
const MAX_RULE_FILES = 100;
const MAX_RULE_BYTES = ByteSize.bytes(256 * 1024);
const MAX_HOOK_OUTPUT_BYTES = 1024 * 1024;
const MAX_PART_CHARS = 50_000;
const DEFAULT_HOOK_TIMEOUT_SECONDS = 10;
const MAX_HOOK_TIMEOUT_SECONDS = 60;

const decodeHooksFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      hooks: Schema.optional(
        Schema.Struct({ sessionStart: Schema.optional(Schema.Array(Schema.Unknown)) }),
      ),
    }),
  ),
);
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeSessionStartInput = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      hook_event_name: Schema.Literal("sessionStart"),
      conversation_id: Schema.String,
      session_id: Schema.String,
      model: Schema.String,
      workspace_roots: Schema.Array(Schema.String),
      is_background_agent: Schema.Boolean,
    }),
  ),
);

export interface CursorUserContextInput {
  readonly environment: NodeJS.ProcessEnv;
  /** The agent's cwd and extra roots; the SDK already loads the rules under them. */
  readonly workspaceRoots: ReadonlyArray<string>;
  readonly conversationId: string;
  readonly model: string;
}

interface CursorUserRule {
  readonly path: string;
  readonly body: string;
}

interface CursorSessionStartContext {
  readonly command: string;
  readonly content: string;
}

function isAlwaysApplied(contents: string): boolean {
  const match = FRONTMATTER_PATTERN.exec(contents);
  if (!match) return false;
  let parsed: unknown;
  try {
    parsed = parseYamlDocument(match[1] ?? "");
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null) return false;
  const value = (parsed as Record<string, unknown>).alwaysApply;
  return value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
}

function isInside(root: string, target: string, separator: string): boolean {
  return target === root || target.startsWith(root.endsWith(separator) ? root : root + separator);
}

const loadUserRules = Effect.fn("loadCursorUserRules")(function* (
  home: string,
  workspaceRoots: ReadonlyArray<string>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const resolvedRoots = yield* Effect.forEach(workspaceRoots, (root) =>
    fileSystem.realPath(root).pipe(Effect.orElseSucceed(() => root)),
  );
  const files: Array<string> = [];
  const visit = Effect.fnUntraced(function* (
    directory: string,
    depth: number,
  ): Effect.fn.Return<void, never> {
    const entries = yield* fileSystem
      .readDirectory(directory)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const entry of [...entries].sort()) {
      if (files.length >= MAX_RULE_FILES) return;
      const child = path.join(directory, entry);
      const info = yield* fileSystem.stat(child).pipe(Effect.orElseSucceed(() => undefined));
      if (info?.type === "Directory" && depth < MAX_RULE_DEPTH) {
        yield* visit(child, depth + 1);
      } else if (info?.type === "File" && entry.endsWith(".mdc") && info.size <= MAX_RULE_BYTES) {
        files.push(child);
      }
    }
  });
  yield* visit(path.join(home, ".cursor", "rules"), 0);

  const rules: Array<CursorUserRule> = [];
  for (const file of files) {
    const resolved = yield* fileSystem.realPath(file).pipe(Effect.orElseSucceed(() => file));
    if (resolvedRoots.some((root) => isInside(root, resolved, path.sep))) continue;
    const contents = yield* fileSystem
      .readFileString(file)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (contents === undefined || !isAlwaysApplied(contents)) continue;
    const body = contents.replace(FRONTMATTER_PATTERN, "").trim();
    if (body.length > 0) rules.push({ path: file, body });
  }
  return rules;
});

function additionalContextOf(stdout: string): string | undefined {
  const parsed = Option.getOrUndefined(decodeJson(stdout));
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  // Cursor's own field, then the Claude Code shape that Cursor also accepts.
  const specific = record.hookSpecificOutput;
  const value =
    record.additional_context ??
    (typeof specific === "object" && specific !== null
      ? (specific as Record<string, unknown>).additionalContext
      : undefined);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

const runSessionStartHooks = Effect.fn("runCursorSessionStartHooks")(function* (
  home: string,
  input: CursorUserContextInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const platform = yield* HostProcess.Platform;
  const cursorDirectory = path.join(home, ".cursor");
  const config = yield* fileSystem
    .readFileString(path.join(cursorDirectory, "hooks.json"))
    .pipe(Effect.orElseSucceed(() => undefined));
  if (config === undefined) return [];
  const entries = Option.getOrUndefined(decodeHooksFile(config))?.hooks?.sessionStart ?? [];
  if (entries.length === 0) return [];

  const stdinText = yield* encodeSessionStartInput({
    hook_event_name: "sessionStart",
    conversation_id: input.conversationId,
    session_id: input.conversationId,
    model: input.model,
    workspace_roots: input.workspaceRoots,
    is_background_agent: false,
  }).pipe(Effect.orElseSucceed(() => undefined));
  if (stdinText === undefined) return [];
  const stdin = new TextEncoder().encode(stdinText);
  const contexts: Array<CursorSessionStartContext> = [];
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const { command, type, timeout } = entry as Record<string, unknown>;
    if (typeof command !== "string" || command.trim().length === 0) continue;
    if (type !== undefined && type !== "command") continue;
    const seconds =
      typeof timeout === "number" && timeout > 0
        ? Math.min(timeout, MAX_HOOK_TIMEOUT_SECONDS)
        : DEFAULT_HOOK_TIMEOUT_SECONDS;
    const stdout = yield* Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(command, {
          // User hooks run from ~/.cursor, as in Cursor, so relative script paths resolve there.
          shell: platform === "win32" ? true : "/bin/sh",
          cwd: cursorDirectory,
          env: { ...input.environment },
          extendEnv: true,
          stdin: Stream.make(stdin),
          stdout: "pipe",
          stderr: "ignore",
          forceKillAfter: "1 second",
        }),
      );
      const [output, code] = yield* Effect.all(
        [
          collectUint8StreamText({ stream: child.stdout, maxBytes: MAX_HOOK_OUTPUT_BYTES }),
          child.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return Number(code) === 0 && !output.truncated ? output.text : undefined;
    }).pipe(
      Effect.scoped,
      Effect.timeout(Duration.seconds(seconds)),
      Effect.catch((cause) =>
        Effect.logWarning("cursor-user-context.session-start-hook-failed", {
          command,
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );
    const content = stdout === undefined ? undefined : additionalContextOf(stdout);
    if (content !== undefined) contexts.push({ command, content });
  }
  return contexts;
});

function attribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function capped(text: string): string {
  return text.length <= MAX_PART_CHARS
    ? text
    : `${text.slice(0, MAX_PART_CHARS)}\n[Tianshu cut this at ${MAX_PART_CHARS} characters.]`;
}

function formatCursorUserContext(
  rules: ReadonlyArray<CursorUserRule>,
  contexts: ReadonlyArray<CursorSessionStartContext>,
): string | undefined {
  if (rules.length === 0 && contexts.length === 0) return undefined;
  const blocks = [
    ...rules.map(
      (rule) => `<user_rule file="${attribute(rule.path)}">\n${capped(rule.body)}\n</user_rule>`,
    ),
    ...contexts.map(
      (context) =>
        `<session_start_context hook="${attribute(context.command)}">\n${capped(context.content)}\n</session_start_context>`,
    ),
  ];
  return [
    "<cursor_user_context>",
    "Cursor applies these to every conversation from the user's home folder, but this Cursor SDK session does not load them, so Tianshu passes them here once. Follow the rules as user rules that always apply.",
    "",
    blocks.join("\n\n"),
    "</cursor_user_context>",
  ].join("\n");
}

/** The user rules and sessionStart context Cursor would apply; undefined when there are none. */
export const loadCursorUserContext = Effect.fn("loadCursorUserContext")(function* (
  input: CursorUserContextInput,
) {
  const home =
    input.environment.HOME?.trim() ||
    input.environment.USERPROFILE?.trim() ||
    (yield* HostProcess.HomeDirectory);
  const [rules, contexts] = yield* Effect.all(
    [loadUserRules(home, input.workspaceRoots), runSessionStartHooks(home, input)],
    { concurrency: 2 },
  );
  return formatCursorUserContext(rules, contexts);
});
