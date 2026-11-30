import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ProjectProfiles from "./ProjectProfiles.ts";

const selection = { instanceId: "writer", model: "small" } as never;

/** A service wired to a model that answers as `reply` says; `calls` records what it was asked. */
const fixture = (reply: (prompt: string) => Effect.Effect<string, { message: string }>) => {
  const calls: { prompt: string; cwd: string }[] = [];
  const model = Layer.succeed(TextGeneration.TextGeneration, {
    generateTranscriptionPostProcessing: (input: { prompt: string; cwd: string }) => {
      calls.push({ prompt: input.prompt, cwd: input.cwd });
      return reply(input.prompt).pipe(Effect.map((transcription) => ({ transcription })));
    },
  } as never);
  const settings = Layer.succeed(ServerSettings.ServerSettingsService, {
    getSettings: Effect.succeed({ textGenerationModelSelection: selection }),
  } as never);
  const layer = ProjectProfiles.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(model, settings)),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-project-profiles-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  return { calls, layer };
};

const settle = TestClock.withLive(Effect.sleep("150 millis"));

const folderWithDocs = Effect.fn("folderWithDocs")(function* (name: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.makeTempDirectory({ prefix: "t3-profile-folder-" });
  const dir = path.join(root, name);
  yield* fileSystem.makeDirectory(dir, { recursive: true });
  yield* fileSystem.writeFileString(path.join(dir, "BRIEF.md"), "secret brief text");
  yield* fileSystem.writeFileString(path.join(dir, "CLAUDE.md"), "rules");
  yield* fileSystem.writeFileString(path.join(dir, "data.csv"), "x");
  return dir;
});

it.effect("proposes names from the folder name alone and lists documents by name", () => {
  const { calls, layer } = fixture(() => Effect.succeed('{"names":["book-club","Bad Name"]}'));
  return Effect.gen(function* () {
    const dir = yield* folderWithDocs("240315-读书会");
    const profiles = yield* ProjectProfiles.ProjectProfiles;
    const profile = yield* profiles.forFolder(dir);
    assert.deepStrictEqual(profile, {
      displayName: "240315-读书会",
      shortNames: ["book-club"],
      docs: ["CLAUDE.md", "BRIEF.md"],
    });
    assert.strictEqual(calls.length, 1);
    assert.include(calls[0]!.prompt, "240315-读书会");
    assert.notInclude(calls[0]!.prompt, "secret brief text");
    assert.notInclude(calls[0]!.prompt, dir);
    assert.notInclude(calls[0]!.cwd, "t3-profile-folder-");
  }).pipe(Effect.provide(layer));
});

it.effect("asks once per folder name, and a new service reads the saved answer", () => {
  const { calls, layer } = fixture(() => Effect.succeed('{"names":["travel-log"]}'));
  return Effect.gen(function* () {
    const dir = yield* folderWithDocs("240601-旅行手账");
    const first = yield* ProjectProfiles.ProjectProfiles;
    yield* first.forFolder(dir);
    yield* first.forFolder(dir);
    assert.strictEqual(calls.length, 1);
    // A second service on the same state directory starts from the saved file.
    const second = yield* ProjectProfiles.make;
    assert.deepStrictEqual((yield* second.forFolder(dir)).shortNames, ["travel-log"]);
    assert.strictEqual(calls.length, 1);
  }).pipe(Effect.provide(layer));
});

it.effect("goes on without names when the model fails, and does not hammer it", () => {
  const { calls, layer } = fixture(() => Effect.fail({ message: "no model" }));
  return Effect.gen(function* () {
    const dir = yield* folderWithDocs("proj");
    const profiles = yield* ProjectProfiles.ProjectProfiles;
    assert.deepStrictEqual((yield* profiles.forFolder(dir)).shortNames, []);
    assert.deepStrictEqual((yield* profiles.forFolder(dir)).shortNames, []);
    assert.strictEqual(calls.length, 1);
    yield* TestClock.adjust("11 minutes");
    yield* profiles.forFolder(dir);
    assert.strictEqual(calls.length, 2);
  }).pipe(Effect.provide(layer));
});

it.effect("does not hold a session back for a slow model, and keeps the late answer", () => {
  const { calls, layer } = fixture(() =>
    Effect.sleep("30 seconds").pipe(Effect.as('{"names":["slow-one"]}')),
  );
  return Effect.gen(function* () {
    const dir = yield* folderWithDocs("slow");
    const profiles = yield* ProjectProfiles.ProjectProfiles;
    const waiting = yield* Effect.forkChild(profiles.forFolder(dir));
    // The fibers read the folder first; give them the real moments they need to reach their timers.
    yield* settle;
    yield* TestClock.adjust("13 seconds");
    assert.deepStrictEqual((yield* Fiber.join(waiting)).shortNames, []);
    yield* TestClock.adjust("20 seconds");
    yield* settle;
    assert.deepStrictEqual((yield* profiles.forFolder(dir)).shortNames, ["slow-one"]);
    assert.strictEqual(calls.length, 1);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "starts on a project's names when it is added, so the first session finds them ready",
  () => {
    const { calls, layer } = fixture(() => Effect.succeed('{"names":["warm-name"]}'));
    const created = (workspaceRoot: string) => ({
      type: "project.created",
      payload: { workspaceRoot },
    });
    return Effect.gen(function* () {
      const dir = yield* folderWithDocs("fresh-project");
      const events = Layer.succeed(OrchestrationEventStore.OrchestrationEventStore, {
        latestApplicationSequence: Effect.succeed(0),
        streamApplicationEvents: () =>
          Stream.make({ event: { type: "thread.created", payload: {} } }, created(dir)),
      } as never);
      yield* ProjectProfiles.warmNewProjects().pipe(Effect.provide(events));
      yield* settle;
      // Only the project event started the model; the other event did not.
      assert.strictEqual(calls.length, 1);
      assert.include(calls[0]!.prompt, "fresh-project");
      const profiles = yield* ProjectProfiles.ProjectProfiles;
      assert.deepStrictEqual((yield* profiles.forFolder(dir)).shortNames, ["warm-name"]);
      assert.strictEqual(calls.length, 1);
    }).pipe(Effect.provide(layer));
  },
);
