/**
 * Vibe Learning persistence & execution service.
 * Persists sessions and saved mental-model bookmarks to `<stateDir>/vibe-learning.json`,
 * streams incremental JSONL view blocks over WebSocket, and cleans up interrupted runs.
 */
// @effect-diagnostics nodeBuiltinImport:off -- unique temp name for atomic writes.
import * as NodeCrypto from "node:crypto";

import {
  type AskVibeLearningInput,
  type AskVibeLearningResult,
  DEFAULT_MODEL_BY_PROVIDER,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type StartVibeLearningInput,
  type StartVibeLearningResult,
  type ToggleVibeLearningKeptInput,
  VibeLearningError,
  type VibeLearningQa,
  type VibeLearningSession,
  VibeLearningSnapshot,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { parseVibeLearningOutput } from "./jsonlParser.ts";
import { buildVibeLearningPrompt } from "./promptBuilder.ts";
import type { VibeLearningRunner } from "./runner.ts";

const STREAM_EMIT_INTERVAL_MS = 120;

const decodeSnapshot = Schema.decodeEffect(Schema.fromJsonString(VibeLearningSnapshot));
const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(VibeLearningSnapshot));

interface VibeLearningStore {
  readonly load: Effect.Effect<VibeLearningSnapshot>;
  readonly save: (snapshot: VibeLearningSnapshot) => Effect.Effect<void>;
}

const EMPTY_SNAPSHOT: VibeLearningSnapshot = { sessions: [] };

const newId = () => Effect.sync(() => NodeCrypto.randomUUID());
const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

const makeSessionTitle = (selectedText: string, sourceTitle: string): string => {
  const firstLine = selectedText.replace(/\s+/g, " ").trim().slice(0, 42);
  if (firstLine.length > 0) {
    return firstLine.length === 42 ? `${firstLine}…` : firstLine;
  }
  return sourceTitle.trim() || "Vibe Learning";
};

/** Finalize any QAs left `"streaming"` when the previous server exited unexpectedly. */
function recoverStaleStreaming(snapshot: VibeLearningSnapshot): VibeLearningSnapshot {
  let changed = false;
  const sessions = snapshot.sessions.map((session) => {
    let sessionChanged = false;
    const qas = session.qas.map((qa) => {
      if (qa.status !== "streaming") return qa;
      sessionChanged = true;
      changed = true;
      const parsed = parseVibeLearningOutput(qa.rawText ?? "", { finalized: true });
      return {
        ...qa,
        status: "stopped" as const,
        blocks: [...parsed.blocks],
      };
    });
    return sessionChanged ? { ...session, qas } : session;
  });
  return changed ? { sessions } : snapshot;
}

export class VibeLearning extends Context.Service<
  VibeLearning,
  {
    readonly changes: Stream.Stream<VibeLearningSnapshot>;
    readonly current: Effect.Effect<VibeLearningSnapshot>;
    readonly start: (
      input: StartVibeLearningInput,
    ) => Effect.Effect<StartVibeLearningResult, VibeLearningError>;
    readonly ask: (
      input: AskVibeLearningInput,
    ) => Effect.Effect<AskVibeLearningResult, VibeLearningError>;
    readonly stop: (sessionId: string) => Effect.Effect<void, VibeLearningError>;
    readonly toggleKept: (
      input: ToggleVibeLearningKeptInput,
    ) => Effect.Effect<void, VibeLearningError>;
    readonly remove: (sessionId: string) => Effect.Effect<void, VibeLearningError>;
    readonly setRunner: (runner: VibeLearningRunner) => Effect.Effect<void>;
  }
>()("t3/vibe-learning/VibeLearning") {}

const makeWith = Effect.fn("VibeLearning.make")(function* (options: {
  readonly store?: VibeLearningStore | undefined;
  readonly runner?: VibeLearningRunner | undefined;
  readonly resolveDefaultModelSelection?: Effect.Effect<ModelSelection> | undefined;
}) {
  const perSession = yield* KeyedLock.make<string>();
  const saveLock = yield* Semaphore.make(1);
  const initialRaw = options.store ? yield* options.store.load : EMPTY_SNAPSHOT;
  const initial = recoverStaleStreaming(initialRaw);
  const state = yield* SubscriptionRef.make<VibeLearningSnapshot>(initial);
  const runnerRef = yield* Ref.make<VibeLearningRunner | undefined>(options.runner);
  const activeFibers = yield* Ref.make(new Map<string, Fiber.Fiber<void, never>>());

  const persist = (snapshot: VibeLearningSnapshot) =>
    options.store ? saveLock.withPermits(1)(options.store.save(snapshot)) : Effect.void;

  const mutateSession = Effect.fn("VibeLearning.mutateSession")(function* (
    sessionId: string,
    fn: (session: VibeLearningSession) => VibeLearningSession | null,
    shouldPersist: boolean,
  ) {
    let found = false;
    const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
      const idx = current.sessions.findIndex((s) => s.id === sessionId);
      if (idx === -1) return [current, current] as const;
      found = true;
      const updated = fn(current.sessions[idx]!);
      const nextSessions =
        updated === null
          ? current.sessions.filter((s) => s.id !== sessionId)
          : current.sessions.map((s, i) => (i === idx ? updated : s));
      const next: VibeLearningSnapshot = { sessions: nextSessions };
      return [next, next] as const;
    });
    if (found && shouldPersist) {
      yield* persist(nextSnapshot);
    }
    return found;
  });

  const interruptActive = Effect.fn("VibeLearning.interruptActive")(function* (sessionId: string) {
    const existing = yield* Ref.modify(activeFibers, (current) => {
      const fiber = current.get(sessionId);
      if (fiber === undefined) return [undefined, current] as const;
      const next = new Map(current);
      next.delete(sessionId);
      return [fiber, next] as const;
    });
    if (existing !== undefined) {
      yield* Fiber.interrupt(existing).pipe(Effect.ignore);
    }
  });

  const launchQaRun = Effect.fn("VibeLearning.launchQaRun")(function* (input: {
    readonly sessionId: string;
    readonly qaId: string;
    readonly selection: ModelSelection;
    readonly prompt: string;
    readonly cwd: string | null | undefined;
  }) {
    const runner = yield* Ref.get(runnerRef);
    if (runner === undefined) {
      const at = yield* nowIso;
      yield* mutateSession(
        input.sessionId,
        (session) => ({
          ...session,
          updatedAt: at,
          qas: session.qas.map((qa) =>
            qa.id === input.qaId
              ? {
                  ...qa,
                  status: "error" as const,
                  error: "Vibe Learning runner is not ready yet.",
                }
              : qa,
          ),
        }),
        true,
      );
      return;
    }

    let lastEmitAt = 0;
    const fiber = yield* Effect.gen(function* () {
      const result = yield* runner({
        sessionId: input.sessionId,
        qaId: input.qaId,
        selection: input.selection,
        prompt: input.prompt,
        cwd: input.cwd,
        onText: Effect.fnUntraced(function* (accumulatedText: string) {
          const nowMs = yield* Clock.currentTimeMillis;
          if (nowMs - lastEmitAt < STREAM_EMIT_INTERVAL_MS) return;
          lastEmitAt = nowMs;
          const parsed = parseVibeLearningOutput(accumulatedText, { finalized: false });
          yield* mutateSession(
            input.sessionId,
            (session) => ({
              ...session,
              qas: session.qas.map((qa) =>
                qa.id === input.qaId && qa.status === "streaming"
                  ? {
                      ...qa,
                      rawText: accumulatedText,
                      blocks: [...parsed.blocks],
                    }
                  : qa,
              ),
            }),
            false,
          );
        }),
      });

      const finalParsed = parseVibeLearningOutput(result.text, { finalized: true });
      const at = yield* nowIso;
      yield* mutateSession(
        input.sessionId,
        (session) => ({
          ...session,
          updatedAt: at,
          qas: session.qas.map((qa) =>
            qa.id === input.qaId
              ? {
                  ...qa,
                  rawText: result.text,
                  blocks: [...finalParsed.blocks],
                  status: result.status,
                }
              : qa,
          ),
        }),
        true,
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const at = yield* nowIso;
          yield* mutateSession(
            input.sessionId,
            (session) => ({
              ...session,
              updatedAt: at,
              qas: session.qas.map((qa) => {
                if (qa.id !== input.qaId || qa.status !== "streaming") return qa;
                const partial = parseVibeLearningOutput(qa.rawText ?? "", { finalized: true });
                return {
                  ...qa,
                  blocks: [...partial.blocks],
                  status: "error" as const,
                  error: error.message,
                };
              }),
            }),
            true,
          );
        }),
      ),
      Effect.ensuring(
        Ref.update(activeFibers, (current) => {
          if (!current.has(input.sessionId)) return current;
          const next = new Map(current);
          next.delete(input.sessionId);
          return next;
        }),
      ),
      Effect.forkDetach,
    );

    yield* Ref.update(activeFibers, (current) => {
      const next = new Map(current);
      next.set(input.sessionId, fiber);
      return next;
    });
  });

  const resolveFallbackSelection = Effect.fn("VibeLearning.resolveFallbackSelection")(function* () {
    if (options.resolveDefaultModelSelection !== undefined) {
      return yield* options.resolveDefaultModelSelection;
    }
    return {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model:
        DEFAULT_MODEL_BY_PROVIDER[ProviderDriverKind.make("claudeAgent")] ?? "claude-sonnet-4-6",
    };
  });

  const start: VibeLearning["Service"]["start"] = Effect.fn("VibeLearning.start")(
    function* (input) {
      const sessionId = yield* newId();
      const qaId = yield* newId();
      const at = yield* nowIso;
      const selection = input.modelSelection ?? (yield* resolveFallbackSelection());
      const question =
        input.question?.trim() || "系统化拆解并画图讲清选中的这部分内容，帮我建立完整心智模型。";

      const qa: VibeLearningQa = {
        id: qaId,
        at,
        question,
        mode: "explain",
        modelSelection: selection,
        blocks: [],
        rawText: "",
        status: "streaming",
      };
      const session: VibeLearningSession = {
        id: sessionId,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        ...(input.sourceMessageId !== undefined ? { sourceMessageId: input.sourceMessageId } : {}),
        sourceTitle: input.sourceTitle,
        selectedText: input.selectedText,
        surroundingContext: input.surroundingContext,
        title: makeSessionTitle(input.selectedText, input.sourceTitle),
        qas: [qa],
        createdAt: at,
        updatedAt: at,
      };
      const prompt = buildVibeLearningPrompt({
        session,
        mode: "explain",
        question,
      });

      const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
        const next: VibeLearningSnapshot = {
          sessions: [session, ...current.sessions],
        };
        return [next, next] as const;
      });
      yield* persist(nextSnapshot);

      yield* launchQaRun({
        sessionId,
        qaId,
        selection,
        prompt,
        cwd: input.cwd,
      });

      return { sessionId, qaId };
    },
  );

  const ask: VibeLearning["Service"]["ask"] = Effect.fn("VibeLearning.ask")(function* (input) {
    return yield* perSession.withLock(
      input.sessionId,
      Effect.gen(function* () {
        yield* interruptActive(input.sessionId);
        const current = yield* SubscriptionRef.get(state);
        const session = current.sessions.find((s) => s.id === input.sessionId);
        if (session === undefined) {
          return yield* new VibeLearningError({ detail: "Vibe Learning session was not found." });
        }
        const qaId = yield* newId();
        const at = yield* nowIso;
        const selection = input.modelSelection ?? (yield* resolveFallbackSelection());
        const retellTarget =
          input.mode === "retell" && input.retellOfQaId
            ? session.qas.find((qa) => qa.id === input.retellOfQaId)
            : session.qas.findLast((qa) => qa.mode !== "retell" && qa.status === "completed");

        const prompt = buildVibeLearningPrompt({
          session,
          mode: input.mode,
          question: input.question,
          anchorText: input.anchorText,
          retellTarget,
        });

        const nextQa: VibeLearningQa = {
          id: qaId,
          at,
          question: input.question,
          mode: input.mode,
          ...(input.anchorText !== undefined ? { anchorText: input.anchorText } : {}),
          ...(input.retellOfQaId !== undefined ? { retellOfQaId: input.retellOfQaId } : {}),
          modelSelection: selection,
          blocks: [],
          rawText: "",
          status: "streaming",
        };

        yield* mutateSession(
          input.sessionId,
          (existing) => ({
            ...existing,
            updatedAt: at,
            qas: [
              ...existing.qas.map((qa) => {
                if (qa.status !== "streaming") return qa;
                const partial = parseVibeLearningOutput(qa.rawText ?? "", { finalized: true });
                return { ...qa, status: "stopped" as const, blocks: [...partial.blocks] };
              }),
              nextQa,
            ],
          }),
          true,
        );

        yield* launchQaRun({
          sessionId: input.sessionId,
          qaId,
          selection,
          prompt,
          cwd: input.cwd,
        });

        return { qaId };
      }),
    );
  });

  const stop: VibeLearning["Service"]["stop"] = Effect.fn("VibeLearning.stop")(
    function* (sessionId) {
      yield* perSession.withLock(
        sessionId,
        Effect.gen(function* () {
          yield* interruptActive(sessionId);
          const at = yield* nowIso;
          const found = yield* mutateSession(
            sessionId,
            (session) => ({
              ...session,
              updatedAt: at,
              qas: session.qas.map((qa) => {
                if (qa.status !== "streaming") return qa;
                const partial = parseVibeLearningOutput(qa.rawText ?? "", { finalized: true });
                return {
                  ...qa,
                  blocks: [...partial.blocks],
                  status: "stopped" as const,
                };
              }),
            }),
            true,
          );
          if (!found) {
            return yield* new VibeLearningError({ detail: "Vibe Learning session was not found." });
          }
        }),
      );
    },
  );

  const toggleKept: VibeLearning["Service"]["toggleKept"] = Effect.fn("VibeLearning.toggleKept")(
    function* (input) {
      const at = yield* nowIso;
      const found = yield* mutateSession(
        input.sessionId,
        (session) => ({
          ...session,
          updatedAt: at,
          qas: session.qas.map((qa) => {
            if (qa.id !== input.qaId) return qa;
            const blocks = qa.blocks.map((block, index) => {
              if (index !== input.blockIndex) return block;
              if (block.t !== "view" || (block.kind !== "draw" && block.kind !== "steps")) {
                return block;
              }
              return { ...block, keptAt: input.kept ? at : null };
            });
            return { ...qa, blocks };
          }),
        }),
        true,
      );
      if (!found) {
        return yield* new VibeLearningError({ detail: "Vibe Learning session was not found." });
      }
    },
  );

  const remove: VibeLearning["Service"]["remove"] = Effect.fn("VibeLearning.remove")(
    function* (sessionId) {
      yield* perSession.withLock(
        sessionId,
        Effect.gen(function* () {
          yield* interruptActive(sessionId);
          const found = yield* mutateSession(sessionId, () => null, true);
          if (!found) {
            return yield* new VibeLearningError({ detail: "Vibe Learning session was not found." });
          }
        }),
      );
    },
  );

  return VibeLearning.of({
    changes: SubscriptionRef.changes(state),
    current: SubscriptionRef.get(state),
    start,
    ask,
    stop,
    toggleKept,
    remove,
    setRunner: Effect.fn("VibeLearning.setRunner")(function* (run: VibeLearningRunner) {
      yield* Ref.set(runnerRef, run);
    }),
  });
});

export const make = makeWith({});

const fileStore = Effect.fn("VibeLearning.fileStore")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const load = fs.readFileString(file).pipe(
    Effect.flatMap((text) => decodeSnapshot(text)),
    Effect.catch((error) =>
      PlatformError.isPlatformError(error) && error.reason._tag === "NotFound"
        ? Effect.succeed(EMPTY_SNAPSHOT)
        : Effect.gen(function* () {
            yield* Effect.logWarning(
              "Could not read Vibe Learning history; moving corrupt file aside",
              error,
            );
            const at = yield* Clock.currentTimeMillis;
            yield* fs.rename(file, `${file}.unreadable-${at}`).pipe(Effect.ignore);
            return EMPTY_SNAPSHOT;
          }),
    ),
  );
  const save = Effect.fn("VibeLearning.save")(
    function* (snapshot: VibeLearningSnapshot) {
      const text = yield* encodeSnapshot(snapshot);
      const temporary = `${file}.tmp-${NodeCrypto.randomUUID()}`;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(temporary, text);
      yield* fs.rename(temporary, file);
    },
    Effect.catch((error) => Effect.logWarning("Could not save Vibe Learning history", error)),
  );
  return { load, save } satisfies VibeLearningStore;
});

export const layer = Layer.effect(
  VibeLearning,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const serverSettings = Option.getOrUndefined(
      yield* Effect.serviceOption(ServerSettings.ServerSettingsService),
    );
    const store = yield* fileStore(path.join(config.stateDir, "vibe-learning.json"));
    const resolveDefaultModelSelection =
      serverSettings === undefined
        ? undefined
        : serverSettings.getSettings.pipe(
            Effect.map(
              (settings) =>
                settings.vibeLearningModelSelection ??
                settings.defaultModelSelection ??
                settings.textGenerationModelSelection,
            ),
            Effect.orDie,
          );
    return yield* makeWith({
      store,
      resolveDefaultModelSelection,
    });
  }),
);
