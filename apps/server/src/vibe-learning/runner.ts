import {
  MessageId,
  type ModelSelection,
  NodeId,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  VibeLearningError,
} from "@t3tools/contracts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProviderAdapterRegistryV2 from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as TextGenerators from "../textGeneration/TextGenerators.ts";

export type VibeLearningRunResult =
  | { readonly status: "completed"; readonly text: string }
  | { readonly status: "stopped"; readonly text: string };

export type VibeLearningRunner = (input: {
  readonly sessionId: string;
  readonly qaId: string;
  readonly selection: ModelSelection;
  readonly prompt: string;
  readonly cwd: string | null | undefined;
  readonly onText: (accumulatedText: string) => Effect.Effect<void>;
}) => Effect.Effect<VibeLearningRunResult, VibeLearningError>;

const formatRunnerError = (cause: unknown): string => {
  if (cause instanceof Error && cause.message.trim().length > 0) return cause.message;
  if (typeof cause === "object" && cause !== null && "detail" in cause) {
    const detail = (cause as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim().length > 0) return detail;
  }
  return String(cause);
};

/**
 * Creates a streaming runner capable of routing Vibe Learning prompts to either any custom
 * TextGenerator API (OpenAI-compatible / Anthropic SSE) or any imported Agent provider adapter.
 */
export const makeVibeLearningRunner = Effect.fn("VibeLearning.makeRunner")(function* () {
  const textGenerators = yield* TextGenerators.TextGenerators;
  const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const adapterRegistry = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderAdapterRegistryV2.ProviderAdapterRegistryV2),
  );
  const serverConfig = yield* ServerConfig.ServerConfig;

  const runner: VibeLearningRunner = Effect.fn("VibeLearning.run")(function* (input) {
    // 1. Custom Text Generator APIs (OpenAI-compatible / Anthropic endpoints)
    let generatorBuffer = "";
    const generatorStream = yield* textGenerators.streamGenerate({
      id: input.selection.instanceId,
      model: input.selection.model,
      prompt: input.prompt,
      onDelta: (chunk) =>
        Effect.suspend(() => {
          generatorBuffer += chunk;
          return input.onText(generatorBuffer);
        }),
    });
    if (generatorStream !== undefined) {
      const finalText = yield* generatorStream.pipe(
        Effect.mapError((error) => new VibeLearningError({ detail: error.detail })),
      );
      return { status: "completed" as const, text: finalText } satisfies VibeLearningRunResult;
    }

    // 2. Any enabled imported Agent provider instance (Claude, Codex, Antigravity, Cursor, etc.)
    const instance = yield* providerInstances.getInstance(input.selection.instanceId);
    if (instance === undefined) {
      return yield* new VibeLearningError({
        detail: `No provider or text generator is configured for "${input.selection.instanceId}". Choose another model in Vibe Learning settings.`,
      });
    }

    const snapshot = yield* instance.snapshot.getSnapshot;
    if (!snapshot.enabled) {
      return yield* new VibeLearningError({
        detail: `${snapshot.displayName ?? instance.displayName ?? instance.driverKind} is disabled. Enable it in Settings → Providers or choose another model.`,
      });
    }
    if (
      snapshot.status === "error" &&
      (!snapshot.installed || snapshot.auth.status === "unauthenticated")
    ) {
      return yield* new VibeLearningError({
        detail:
          snapshot.message ??
          `${snapshot.displayName ?? instance.displayName ?? instance.driverKind} is unavailable right now.`,
      });
    }

    const adapter =
      adapterRegistry !== undefined
        ? yield* adapterRegistry
            .get(input.selection.instanceId)
            .pipe(Effect.orElseSucceed(() => instance.orchestrationAdapter))
        : instance.orchestrationAdapter;

    const resolvedCwd =
      input.cwd && input.cwd.trim().length > 0 ? input.cwd : serverConfig.stateDir;
    const threadId = ThreadId.make(`vibe-learn:${input.sessionId}:${input.qaId}`);
    const providerSessionId = ProviderSessionId.make(`vibe-learn-session:${input.qaId}`);
    const runId = RunId.make(`vibe-learn-run:${input.qaId}`);
    const attemptId = RunAttemptId.make(`vibe-learn-attempt:${input.qaId}`);
    const rootNodeId = NodeId.make(`vibe-learn-node:${input.qaId}`);
    const messageId = MessageId.make(`vibe-learn-msg:${input.qaId}`);
    const createdAt = yield* DateTime.now;

    const runtimePolicy: ProviderAdapter.ProviderAdapterV2RuntimePolicy = {
      runtimeMode: "approval-required",
      interactionMode: "default",
      cwd: resolvedCwd,
    };

    const appThread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: "server",
      id: threadId,
      projectId: ProjectId.make("vibe-learning"),
      title: "Vibe Learning",
      providerInstanceId: input.selection.instanceId,
      modelSelection: input.selection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
        sideChat: true,
      },
      forkedFrom: null,
      createdAt,
      updatedAt: createdAt,
      lastVisitedAt: null,
      archivedAt: null,
      deletedAt: null,
      settledOverride: null,
      settledAt: null,
    };

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const session = yield* adapter
          .openSession({
            threadId,
            providerSessionId,
            modelSelection: input.selection,
            runtimePolicy,
          })
          .pipe(
            Effect.mapError((cause) => new VibeLearningError({ detail: formatRunnerError(cause) })),
          );

        const providerThread = yield* session
          .ensureThread({
            threadId,
            title: "Vibe Learning",
            modelSelection: input.selection,
            runtimePolicy,
            providerSessionId,
            forceNewNativeThread: true,
          })
          .pipe(
            Effect.mapError((cause) => new VibeLearningError({ detail: formatRunnerError(cause) })),
          );

        yield* Effect.addFinalizer(() =>
          (session.unloadThread
            ? session.unloadThread({ providerThread, archive: true })
            : Effect.void
          ).pipe(Effect.timeout("5 seconds"), Effect.ignore),
        );

        const subscription = session.subscribeEvents ? yield* session.subscribeEvents : undefined;
        if (subscription !== undefined) {
          yield* Effect.addFinalizer(() => subscription.close.pipe(Effect.ignore));
        }
        const events = subscription !== undefined ? subscription.events : session.events;

        const messageTexts = yield* Ref.make(new Map<string, string>());
        const terminalRef = yield* Ref.make<VibeLearningRunResult | null>(null);

        const consumerFiber = yield* events.pipe(
          Stream.takeUntil((event) => event.type === "turn.terminal"),
          Stream.mapError((cause) => new VibeLearningError({ detail: formatRunnerError(cause) })),
          Stream.runForEach(
            Effect.fnUntraced(function* (event) {
              if (event.type === "message.updated" && event.message.role === "assistant") {
                const nextMap = yield* Ref.modify(messageTexts, (current) => {
                  const updated = new Map(current);
                  updated.set(event.message.id, event.message.text);
                  return [updated, updated] as const;
                });
                const combined = Array.from(nextMap.values())
                  .filter((text) => text.trim().length > 0)
                  .join("\n");
                if (combined.length > 0) {
                  yield* input.onText(combined);
                }
              } else if (event.type === "runtime_request.updated") {
                yield* session
                  .respondToRuntimeRequest({
                    requestId: event.runtimeRequest.id,
                    decision: "decline",
                  })
                  .pipe(Effect.ignore, Effect.forkChild, Effect.asVoid);
              } else if (event.type === "turn.terminal") {
                const finalText = Array.from((yield* Ref.get(messageTexts)).values())
                  .filter((text) => text.trim().length > 0)
                  .join("\n");
                if (event.status === "failed") {
                  return yield* new VibeLearningError({ detail: event.failure.message });
                }
                const terminalResult: VibeLearningRunResult = {
                  status: event.status === "completed" ? "completed" : "stopped",
                  text: finalText,
                };
                yield* Ref.set(terminalRef, terminalResult);
              }
            }),
          ),
          Effect.forkScoped,
        );

        yield* Effect.yieldNow;

        yield* session
          .startTurn({
            appThread,
            threadId,
            runId,
            runOrdinal: 1,
            providerTurnOrdinal: 1,
            attemptId,
            rootNodeId,
            providerThread,
            message: {
              messageId,
              text: input.prompt,
              attachments: [],
              createdBy: "user",
              creationSource: "server",
            },
            modelSelection: input.selection,
            runtimePolicy,
          })
          .pipe(
            Effect.mapError((cause) => new VibeLearningError({ detail: formatRunnerError(cause) })),
          );

        yield* Fiber.join(consumerFiber);
        const terminal = yield* Ref.get(terminalRef);
        if (terminal !== null) return terminal;
        const fallbackText = Array.from((yield* Ref.get(messageTexts)).values())
          .filter((text) => text.trim().length > 0)
          .join("\n");
        return {
          status: "completed" as const,
          text: fallbackText,
        } satisfies VibeLearningRunResult;
      }),
    );
  });

  return runner;
});
