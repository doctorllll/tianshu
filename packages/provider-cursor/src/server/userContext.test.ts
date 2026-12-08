import * as NodeOS from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { loadCursorUserContext } from "./userContext.ts";

const runNode = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >,
) => effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);

const tempDirectory = (prefix: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const directory = yield* fileSystem.makeTempDirectoryScoped({
      directory: NodeOS.tmpdir(),
      prefix,
    });
    return yield* fileSystem.realPath(directory);
  });

const writeFile = Effect.fn("writeUserContextFile")(function* (file: string, contents: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
  yield* fileSystem.writeFileString(file, contents);
});

describe("Cursor user context", () => {
  it("passes always-applied user rules and sessionStart context, and nothing else", async () =>
    await runNode(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempDirectory("cursor-user-context-home-");
        const workspace = yield* tempDirectory("cursor-user-context-workspace-");
        const rules = path.join(home, ".cursor", "rules");
        yield* writeFile(
          path.join(rules, "identity.mdc"),
          "---\ndescription: who\nalwaysApply: true\n---\n\nYour host id is cursor.\n",
        );
        yield* writeFile(
          path.join(rules, "nested", "style.mdc"),
          '---\nalwaysApply: "true"\n---\nAnswer in Chinese.',
        );
        yield* writeFile(
          path.join(rules, "optional.mdc"),
          "---\nalwaysApply: false\n---\nOnly when asked.",
        );
        yield* writeFile(path.join(rules, "plain.mdc"), "No frontmatter.");
        yield* writeFile(path.join(rules, "notes.md"), "---\nalwaysApply: true\n---\nNot a rule.");
        yield* writeFile(
          path.join(home, ".cursor", "hooks.json"),
          JSON.stringify({
            version: 1,
            hooks: {
              sessionStart: [
                {
                  command: `cat > stdin.json; printf '%s' '{"additional_context":"hot index"}'`,
                },
                {
                  command: `printf '%s' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"claude shape"}}'`,
                },
                { command: `printf '%s' '{"additional_context":"failed"}'; exit 3` },
                { command: "printf 'not json'" },
                { command: "sleep 5", timeout: 1 },
                { type: "prompt", prompt: "Not a command." },
              ],
              stop: [{ command: `printf '%s' '{"additional_context":"other event"}'` }],
            },
          }),
        );

        const context = yield* loadCursorUserContext({
          environment: { HOME: home },
          workspaceRoots: [workspace],
          conversationId: "agent-1",
          model: "composer-2.5",
        });

        expect(context).toBeDefined();
        expect(context).toContain("<cursor_user_context>");
        expect(context).toContain(
          `<user_rule file="${path.join(rules, "identity.mdc")}">\nYour host id is cursor.\n</user_rule>`,
        );
        expect(context).toContain("Answer in Chinese.");
        expect(context).not.toContain("alwaysApply");
        expect(context).not.toContain("Only when asked.");
        expect(context).not.toContain("No frontmatter.");
        expect(context).not.toContain("Not a rule.");
        expect(context).toContain("hot index\n</session_start_context>");
        expect(context).toContain("claude shape");
        expect(context).not.toContain("failed");
        expect(context).not.toContain("not json");
        expect(context).not.toContain("other event");
        expect(context!.indexOf("Answer in Chinese.")).toBeLessThan(context!.indexOf("hot index"));

        // User hooks run from ~/.cursor and get Cursor's sessionStart input on stdin.
        const stdin = JSON.parse(
          yield* fileSystem.readFileString(path.join(home, ".cursor", "stdin.json")),
        );
        expect(stdin).toMatchObject({
          hook_event_name: "sessionStart",
          conversation_id: "agent-1",
          model: "composer-2.5",
          workspace_roots: [workspace],
        });
      }),
    ));

  it("leaves out rules the SDK already loads from a workspace root", async () =>
    await runNode(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const home = yield* tempDirectory("cursor-user-context-home-workspace-");
        yield* writeFile(
          path.join(home, ".cursor", "rules", "identity.mdc"),
          "---\nalwaysApply: true\n---\nAlready loaded.",
        );

        const context = yield* loadCursorUserContext({
          environment: { HOME: home },
          workspaceRoots: [home],
          conversationId: "agent-2",
          model: "composer-2.5",
        });

        expect(context).toBeUndefined();
      }),
    ));

  it("returns nothing for a home without Cursor settings", async () =>
    await runNode(
      Effect.gen(function* () {
        const home = yield* tempDirectory("cursor-user-context-empty-");
        const workspace = yield* tempDirectory("cursor-user-context-empty-workspace-");

        const context = yield* loadCursorUserContext({
          environment: { HOME: home },
          workspaceRoots: [workspace],
          conversationId: "agent-3",
          model: "composer-2.5",
        });

        expect(context).toBeUndefined();
      }),
    ));
});
