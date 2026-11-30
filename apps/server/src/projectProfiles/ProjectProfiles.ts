/**
 * A profile for a project folder, so an agent can set its own project up. Nothing here may hold a
 * session back: a slow or failing model leaves the names empty, and a late answer is kept.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  folderNameOf,
  isShortName,
  MAX_SHORT_NAMES,
  namingPrompt,
  parseShortNames,
  projectDocs,
  type ProjectProfile,
} from "./projectProfile.ts";

export type { ProjectProfile } from "./projectProfile.ts";
export { profileMeta } from "./projectProfile.ts";

export class ProjectProfiles extends Context.Service<
  ProjectProfiles,
  {
    /** Never fails: what could not be found out is left empty. */
    readonly forFolder: (cwd: string) => Effect.Effect<ProjectProfile>;
  }
>()("t3/projectProfiles/ProjectProfiles") {}

const CACHE_FILE = "project-profiles.json";
const SCRATCH_DIR = "project-profiles";
/** How long a session waits for names before it goes on without them. */
const WAIT_FOR_NAMES = "12 seconds";
/** How long the model may take in the background after that. */
const GENERATION_LIMIT = "90 seconds";
/** After a failed attempt, leave the folder alone this long. */
const RETRY_AFTER_MS = 10 * 60_000;

const CacheJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Schema.String)));
const decodeCache = Schema.decodeUnknownEffect(CacheJson);
const encodeCache = Schema.encodeEffect(CacheJson);

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const scope = yield* Effect.scope;

  const cachePath = path.join(stateDir, CACHE_FILE);
  const scratch = path.join(stateDir, SCRATCH_DIR);

  // The cache is keyed by the folder's name, which is all the model ever sees, so it holds no paths.
  const saved = yield* fileSystem.readFileString(cachePath).pipe(
    Effect.flatMap(decodeCache),
    Effect.orElseSucceed(() => ({}) as Record<string, ReadonlyArray<string>>),
  );
  const cache = yield* Ref.make<Record<string, ReadonlyArray<string>>>(
    Object.fromEntries(
      Object.entries(saved)
        .map(([folder, names]) => [folder, names.filter(isShortName).slice(0, MAX_SHORT_NAMES)])
        .filter(([, names]) => (names as ReadonlyArray<string>).length > 0),
    ),
  );
  const running = yield* Ref.make(new Map<string, Fiber.Fiber<ReadonlyArray<string>>>());
  const failedAt = yield* Ref.make(new Map<string, number>());
  const gate = yield* Semaphore.make(1);

  const persist = Effect.fn("ProjectProfiles.persist")(function* () {
    const text = yield* encodeCache(yield* Ref.get(cache));
    yield* fileSystem.makeDirectory(stateDir, { recursive: true });
    yield* fileSystem.writeFileString(cachePath, text);
  });

  const ask = Effect.fn("ProjectProfiles.ask")(function* (folder: string) {
    yield* fileSystem.makeDirectory(scratch, { recursive: true });
    const { textGenerationModelSelection } = yield* settings.getSettings;
    const reply = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd: scratch,
      modelSelection: textGenerationModelSelection,
      prompt: namingPrompt(folder),
    });
    return yield* parseShortNames(reply.transcription);
  });

  /** Runs on the service's own scope, so a session that stopped waiting does not cancel it. */
  const generate = Effect.fn("ProjectProfiles.generate")(function* (folder: string) {
    const names = yield* ask(folder).pipe(
      Effect.timeout(GENERATION_LIMIT),
      Effect.catchCause((cause) =>
        (Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("Project name generation failed", { cause })
        ).pipe(Effect.as([] as ReadonlyArray<string>)),
      ),
    );
    if (names.length === 0) {
      const now = yield* Clock.currentTimeMillis;
      yield* Ref.update(failedAt, (map) => new Map(map).set(folder, now));
    } else {
      yield* Ref.update(cache, (current) => ({ ...current, [folder]: names }));
      yield* persist().pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Project name cache could not be saved", { cause }),
        ),
      );
    }
    yield* Ref.update(running, (map) => {
      const next = new Map(map);
      next.delete(folder);
      return next;
    });
    return names;
  });

  const namesFor = Effect.fn("ProjectProfiles.namesFor")(function* (folder: string) {
    const known = (yield* Ref.get(cache))[folder];
    if (known !== undefined) return known;
    const fiber = yield* gate.withPermits(1)(
      Effect.gen(function* () {
        const inFlight = (yield* Ref.get(running)).get(folder);
        if (inFlight !== undefined) return inFlight;
        const failed = (yield* Ref.get(failedAt)).get(folder);
        if (failed !== undefined && (yield* Clock.currentTimeMillis) - failed < RETRY_AFTER_MS) {
          return undefined;
        }
        const started = yield* Effect.forkIn(generate(folder), scope);
        yield* Ref.update(running, (map) => new Map(map).set(folder, started));
        return started;
      }),
    );
    if (fiber === undefined) return [];
    const waited = yield* Fiber.join(fiber).pipe(Effect.timeoutOption(WAIT_FOR_NAMES));
    return Option.getOrElse(waited, (): ReadonlyArray<string> => []);
  });

  const forFolder = Effect.fn("ProjectProfiles.forFolder")(function* (cwd: string) {
    const displayName = folderNameOf(cwd);
    const entries = yield* fileSystem.readDirectory(cwd).pipe(Effect.orElseSucceed(() => []));
    const shortNames = displayName === "" ? [] : yield* namesFor(displayName);
    return { displayName, shortNames, docs: projectDocs(entries) } satisfies ProjectProfile;
  });

  return ProjectProfiles.of({ forFolder });
});

export const layer = Layer.effect(ProjectProfiles, make);

/**
 * Starts working out a project's names the moment it is added, so the first session opened there
 * finds them ready instead of waiting on the model. Projects added before this ran are not
 * revisited; their first session asks as it always did.
 */
export const warmNewProjects = Effect.fn("ProjectProfiles.warmNewProjects")(function* () {
  const profiles = yield* ProjectProfiles;
  const events = yield* OrchestrationEventStore.OrchestrationEventStore;
  const watch = Effect.gen(function* () {
    // Read the cursor first so a project added while resubscribing is not missed.
    const afterSequence = yield* events.latestApplicationSequence;
    yield* events.streamApplicationEvents({ afterSequence }).pipe(
      Stream.runForEach((stored) =>
        // Project events are stored as themselves; thread and run events sit inside `event`.
        !("event" in stored) && stored.type === "project.created"
          ? profiles.forFolder(stored.payload.workspaceRoot).pipe(Effect.asVoid)
          : Effect.void,
      ),
    );
  });
  yield* forkParked(
    watch.pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning("project profile warm-up stopped; trying again", { cause }),
      ),
      Effect.retry(Schedule.spaced("10 seconds")),
    ),
  );
});
