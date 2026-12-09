/**
 * Vibe Learning persistence, knowledge graph & execution service.
 * Persists sessions, concepts, semantic edges, and domain syntheses to `<stateDir>/vibe-learning.json`,
 * retrieves known concepts via zero-embedding graph PPR to inject into prompts,
 * streams incremental JSONL view blocks over WebSocket, and mirrors to Markdown [[wikilinks]].
 */
// @effect-diagnostics nodeBuiltinImport:off -- unique temp name for atomic writes.
import * as NodeCrypto from "node:crypto";

import {
  type AskVibeLearningInput,
  type AskVibeLearningResult,
  type CommitWikiMemoryInput,
  type CommitWikiMemoryResult,
  DEFAULT_MODEL_BY_PROVIDER,
  type ExtractVibeLearningHistoryResult,
  type GetWikiMemoryOverviewInput,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ReadWikiMemoryNoteInput,
  type ReadWikiMemoryNoteResult,
  type SaveVibeLearningConceptInput,
  type SaveVibeLearningConceptResult,
  type StartVibeLearningInput,
  type StartVibeLearningResult,
  type SyncVibeLearningMarkdownInput,
  type SyncVibeLearningMarkdownResult,
  type SynthesizeVibeLearningDomainInput,
  type SynthesizeVibeLearningDomainResult,
  type ToggleVibeLearningKeptInput,
  type UpdateVibeLearningConceptInput,
  type UpsertVibeLearningEdgeInput,
  type UpsertVibeLearningEdgeResult,
  type VibeLearningBlock,
  type VibeLearningDomainSynthesis,
  VibeLearningError,
  type VibeLearningKnowledgeDraft,
  type VibeLearningKnowledgeLinkHint,
  type VibeLearningKnowledgeNode,
  type VibeLearningKnowledgeSource,
  type VibeLearningMastery,
  type VibeLearningQa,
  type VibeLearningSession,
  VibeLearningSnapshot,
  type WikiMemoryOverviewResult,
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
import {
  buildDeterministicDraftFromQa,
  findMatchingConcept,
  normalizeConceptKey,
  retrieveRelevantConcepts,
} from "./knowledgeRetrieval.ts";
import { syncVibeLearningMarkdownDirectory } from "./markdownSync.ts";
import { buildDomainSynthesisPrompt, buildVibeLearningPrompt } from "./promptBuilder.ts";
import type { VibeLearningRunner } from "./runner.ts";
import { commitWikiMemory, getWikiMemoryOverview, readWikiMemoryNote } from "./wikiBridge.ts";

const STREAM_EMIT_INTERVAL_MS = 120;

const decodeSnapshot = Schema.decodeEffect(Schema.fromJsonString(VibeLearningSnapshot));
const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(VibeLearningSnapshot));

interface VibeLearningStore {
  readonly load: Effect.Effect<VibeLearningSnapshot>;
  readonly save: (snapshot: VibeLearningSnapshot) => Effect.Effect<void>;
}

const EMPTY_SNAPSHOT: VibeLearningSnapshot = {
  sessions: [],
  nodes: [],
  edges: [],
  syntheses: [],
};

const newId = () => Effect.sync(() => NodeCrypto.randomUUID());
const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

const makeSessionTitle = (selectedText: string, sourceTitle: string): string => {
  const firstLine = selectedText.replace(/\s+/g, " ").trim().slice(0, 42);
  if (firstLine.length > 0) {
    return firstLine.length === 42 ? `${firstLine}…` : firstLine;
  }
  return sourceTitle.trim() || "Vibe Learning";
};

function mergeUniqueStrings(
  existing: ReadonlyArray<string>,
  incoming: ReadonlyArray<string>,
  limit = 16,
): ReadonlyArray<string> {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...existing, ...incoming]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
    if (merged.length >= limit) break;
  }
  return merged;
}

function mergeSources(
  existing: ReadonlyArray<VibeLearningKnowledgeSource>,
  incoming: VibeLearningKnowledgeSource,
): ReadonlyArray<VibeLearningKnowledgeSource> {
  const filtered = existing.filter(
    (entry) => !(entry.sessionId === incoming.sessionId && entry.qaId === incoming.qaId),
  );
  return [incoming, ...filtered].slice(0, 24);
}

function pickFeaturedBlock(
  qa: VibeLearningQa,
  blockIndex?: number | null,
): VibeLearningBlock | null {
  if (
    blockIndex !== undefined &&
    blockIndex !== null &&
    blockIndex >= 0 &&
    blockIndex < qa.blocks.length
  ) {
    return qa.blocks[blockIndex] ?? null;
  }
  const preferredView = qa.blocks.find(
    (block) => block.t === "view" && (block.kind === "draw" || block.kind === "steps"),
  );
  if (preferredView) return preferredView;
  const anyView = qa.blocks.find((block) => block.t === "view");
  return anyView ?? qa.blocks[0] ?? null;
}

/** Finalize any QAs or domain syntheses left `"streaming"` when the server exited unexpectedly. */
function recoverStaleStreaming(snapshot: VibeLearningSnapshot): VibeLearningSnapshot {
  const nodes = snapshot.nodes ?? [];
  const edges = snapshot.edges ?? [];
  const syntheses = (snapshot.syntheses ?? []).map((syn) =>
    syn.status === "streaming" ? { ...syn, status: "stopped" as const } : syn,
  );
  const sessions = snapshot.sessions.map((session) => {
    let sessionChanged = false;
    const qas = session.qas.map((qa) => {
      if (qa.status !== "streaming") return qa;
      sessionChanged = true;
      const parsed = parseVibeLearningOutput(qa.rawText ?? "", { finalized: true });
      return {
        ...qa,
        status: "stopped" as const,
        blocks: [...parsed.blocks],
        ...(parsed.knowledgeDraft !== undefined ? { knowledgeDraft: parsed.knowledgeDraft } : {}),
      };
    });
    return sessionChanged ? { ...session, qas } : session;
  });
  return {
    sessions,
    nodes,
    edges,
    syntheses,
  };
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
    readonly saveConcept: (
      input: SaveVibeLearningConceptInput,
    ) => Effect.Effect<SaveVibeLearningConceptResult, VibeLearningError>;
    readonly updateConcept: (
      input: UpdateVibeLearningConceptInput,
    ) => Effect.Effect<void, VibeLearningError>;
    readonly removeConcept: (nodeId: string) => Effect.Effect<void, VibeLearningError>;
    readonly upsertEdge: (
      input: UpsertVibeLearningEdgeInput,
    ) => Effect.Effect<UpsertVibeLearningEdgeResult, VibeLearningError>;
    readonly removeEdge: (edgeId: string) => Effect.Effect<void, VibeLearningError>;
    readonly synthesizeDomain: (
      input: SynthesizeVibeLearningDomainInput,
    ) => Effect.Effect<SynthesizeVibeLearningDomainResult, VibeLearningError>;
    readonly extractHistory: Effect.Effect<ExtractVibeLearningHistoryResult, VibeLearningError>;
    readonly syncMarkdown: (
      input: SyncVibeLearningMarkdownInput,
    ) => Effect.Effect<SyncVibeLearningMarkdownResult, VibeLearningError>;
    readonly wikiOverview: (
      input: GetWikiMemoryOverviewInput,
    ) => Effect.Effect<WikiMemoryOverviewResult, VibeLearningError>;
    readonly wikiRead: (
      input: ReadWikiMemoryNoteInput,
    ) => Effect.Effect<ReadWikiMemoryNoteResult, VibeLearningError>;
    readonly wikiCommit: (
      input: CommitWikiMemoryInput,
    ) => Effect.Effect<CommitWikiMemoryResult, VibeLearningError>;
    readonly setRunner: (runner: VibeLearningRunner) => Effect.Effect<void>;
  }
>()("t3/vibe-learning/VibeLearning") {}

const makeWith = Effect.fn("VibeLearning.make")(function* (options: {
  readonly store?: VibeLearningStore | undefined;
  readonly runner?: VibeLearningRunner | undefined;
  readonly resolveDefaultModelSelection?: Effect.Effect<ModelSelection> | undefined;
  readonly resolveAutoSaveKnowledge?: Effect.Effect<boolean> | undefined;
  readonly resolveMarkdownSyncDir?: Effect.Effect<string | null> | undefined;
}) {
  const perSession = yield* KeyedLock.make<string>();
  const graphLock = yield* Semaphore.make(1);
  const saveLock = yield* Semaphore.make(1);
  const maybeFs = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
  const maybePath = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));

  const initialRaw = options.store ? yield* options.store.load : EMPTY_SNAPSHOT;
  const initial = recoverStaleStreaming(initialRaw);
  const state = yield* SubscriptionRef.make<VibeLearningSnapshot>(initial);
  const runnerRef = yield* Ref.make<VibeLearningRunner | undefined>(options.runner);
  const activeFibers = yield* Ref.make(new Map<string, Fiber.Fiber<void, never>>());
  const activeSynthesisFibers = yield* Ref.make(new Map<string, Fiber.Fiber<void, never>>());

  const persist = (snapshot: VibeLearningSnapshot) =>
    options.store ? saveLock.withPermits(1)(options.store.save(snapshot)) : Effect.void;

  const autoSyncMarkdown = Effect.fn("VibeLearning.autoSyncMarkdown")(function* (
    snapshot: VibeLearningSnapshot,
  ) {
    if (!options.resolveMarkdownSyncDir || !maybeFs || !maybePath) return;
    const configuredDir = (yield* options.resolveMarkdownSyncDir)?.trim();
    if (!configuredDir) return;
    yield* syncVibeLearningMarkdownDirectory({
      directory: configuredDir,
      nodes: snapshot.nodes ?? [],
      edges: snapshot.edges ?? [],
      syntheses: snapshot.syntheses ?? [],
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, maybeFs),
      Effect.provideService(Path.Path, maybePath),
      Effect.catch((error) =>
        Effect.logWarning("Could not auto-sync Vibe Learning Markdown", error),
      ),
    );
  });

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
      const next: VibeLearningSnapshot = {
        ...current,
        sessions: nextSessions,
      };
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

  const interruptSynthesis = Effect.fn("VibeLearning.interruptSynthesis")(function* (
    synthesisId: string,
  ) {
    const existing = yield* Ref.modify(activeSynthesisFibers, (current) => {
      const fiber = current.get(synthesisId);
      if (fiber === undefined) return [undefined, current] as const;
      const next = new Map(current);
      next.delete(synthesisId);
      return [fiber, next] as const;
    });
    if (existing !== undefined) {
      yield* Fiber.interrupt(existing).pipe(Effect.ignore);
    }
  });

  const applySaveConcept = Effect.fn("VibeLearning.applySaveConcept")(function* (
    input: SaveVibeLearningConceptInput,
  ) {
    const at = yield* nowIso;
    const outcome = yield* graphLock.withPermits(1)(
      Effect.gen(function* () {
        let missingError: string | null = null;
        let savedNodeId: string | null = null;
        let merged = false;
        const generatedId = yield* newId();

        const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
          const session = current.sessions.find((s) => s.id === input.sessionId);
          if (!session) {
            missingError = "Vibe Learning session was not found.";
            return [current, current] as const;
          }
          const qa = session.qas.find((q) => q.id === input.qaId);
          if (!qa) {
            missingError = "Vibe Learning round was not found.";
            return [current, current] as const;
          }

          const existingNodes = [...(current.nodes ?? [])];
          const existingEdges = [...(current.edges ?? [])];
          const fallbackDraft =
            qa.knowledgeDraft ?? buildDeterministicDraftFromQa(session, qa, existingNodes);

          const title = (input.title ?? fallbackDraft.title).trim() || session.title;
          const aliases = mergeUniqueStrings([], input.aliases ?? fallbackDraft.aliases, 10).filter(
            (alias) => normalizeConceptKey(alias) !== normalizeConceptKey(title),
          );
          const domain = (input.domain ?? fallbackDraft.domain).trim() || "通用知识";
          const summary = (input.summary ?? fallbackDraft.summary).trim() || title;
          const keyPoints = mergeUniqueStrings([], input.keyPoints ?? fallbackDraft.keyPoints, 10);
          const pitfalls = mergeUniqueStrings([], input.pitfalls ?? fallbackDraft.pitfalls, 10);
          const suggestedLinks = input.suggestedLinks ?? fallbackDraft.suggestedLinks;

          const explicitMergeId =
            input.mergeIntoNodeId ?? fallbackDraft.mergeIntoNodeId ?? fallbackDraft.savedNodeId;
          const matchedNode =
            (explicitMergeId
              ? existingNodes.find((node) => node.id === explicitMergeId)
              : undefined) ?? findMatchingConcept(title, aliases, existingNodes);

          const sourceRecord: VibeLearningKnowledgeSource = {
            sessionId: session.id,
            qaId: qa.id,
            sourceKind: session.sourceKind,
            sourceId: session.sourceId,
            sourceTitle: session.sourceTitle,
            addedAt: at,
          };

          const featured = pickFeaturedBlock(qa, input.featuredBlockIndex);
          const requestedMastery: VibeLearningMastery =
            input.mastery ??
            (qa.mode === "retell" && fallbackDraft.retellPassed === true
              ? "mastered"
              : "understood");

          let targetNode: VibeLearningKnowledgeNode;
          let nextNodes: VibeLearningKnowledgeNode[];
          if (matchedNode) {
            merged = true;
            savedNodeId = matchedNode.id;
            const nextMastery: VibeLearningMastery =
              matchedNode.mastery === "mastered" || requestedMastery === "mastered"
                ? "mastered"
                : matchedNode.mastery === "understood" || requestedMastery === "understood"
                  ? "understood"
                  : "introduced";
            targetNode = {
              ...matchedNode,
              aliases: mergeUniqueStrings(
                matchedNode.aliases,
                [
                  ...aliases,
                  ...(normalizeConceptKey(title) !== normalizeConceptKey(matchedNode.title)
                    ? [title]
                    : []),
                ],
                12,
              ),
              domain:
                matchedNode.domain === "通用知识" && domain !== "通用知识"
                  ? domain
                  : matchedNode.domain,
              summary: summary.length > matchedNode.summary.length ? summary : matchedNode.summary,
              keyPoints: mergeUniqueStrings(matchedNode.keyPoints, keyPoints, 12),
              pitfalls: mergeUniqueStrings(matchedNode.pitfalls, pitfalls, 12),
              mastery: nextMastery,
              featuredBlock: matchedNode.featuredBlock ?? featured,
              sources: mergeSources(matchedNode.sources, sourceRecord),
              updatedAt: at,
            };
            nextNodes = existingNodes.map((node) =>
              node.id === matchedNode.id ? targetNode : node,
            );
          } else {
            merged = false;
            savedNodeId = generatedId;
            targetNode = {
              id: generatedId,
              title,
              aliases,
              domain,
              summary,
              keyPoints,
              pitfalls,
              mastery: requestedMastery,
              ...(featured ? { featuredBlock: featured } : {}),
              sources: [sourceRecord],
              reviewCount: qa.mode === "retell" ? 1 : 0,
              ...(qa.mode === "retell" ? { lastReviewedAt: at } : {}),
              createdAt: at,
              updatedAt: at,
            };
            nextNodes = [targetNode, ...existingNodes];
          }

          // Materialize suggested links targeting known concepts.
          const nextEdges = [...existingEdges];
          for (const hint of suggestedLinks) {
            const target =
              (hint.targetNodeId
                ? nextNodes.find((node) => node.id === hint.targetNodeId)
                : undefined) ?? findMatchingConcept(hint.targetTitle, [], nextNodes);
            if (!target || target.id === targetNode.id) continue;
            const duplicate = nextEdges.some(
              (edge) =>
                ((edge.fromId === targetNode.id && edge.toId === target.id) ||
                  (edge.fromId === target.id && edge.toId === targetNode.id)) &&
                edge.kind === hint.kind,
            );
            if (duplicate) continue;
            nextEdges.unshift({
              id: NodeCrypto.randomUUID(),
              fromId: targetNode.id,
              toId: target.id,
              kind: hint.kind,
              reason: hint.reason,
              createdAt: at,
            });
          }

          const updatedDraft: VibeLearningKnowledgeDraft = {
            ...fallbackDraft,
            title,
            aliases,
            domain,
            summary,
            keyPoints: [...keyPoints],
            pitfalls: [...pitfalls],
            suggestedLinks: [...suggestedLinks],
            savedNodeId: targetNode.id,
          };

          const nextSessions = current.sessions.map((entry) =>
            entry.id !== session.id
              ? entry
              : {
                  ...entry,
                  updatedAt: at,
                  qas: entry.qas.map((round) =>
                    round.id === qa.id ? { ...round, knowledgeDraft: updatedDraft } : round,
                  ),
                },
          );

          const next: VibeLearningSnapshot = {
            ...current,
            sessions: nextSessions,
            nodes: nextNodes,
            edges: nextEdges,
          };
          return [next, next] as const;
        });

        if (missingError !== null) {
          return yield* new VibeLearningError({ detail: missingError });
        }
        yield* persist(nextSnapshot);
        yield* autoSyncMarkdown(nextSnapshot);
        return {
          nodeId: savedNodeId!,
          merged,
        } satisfies SaveVibeLearningConceptResult;
      }),
    );

    return outcome;
  });

  const recordRetellOutcome = Effect.fn("VibeLearning.recordRetellOutcome")(function* (input: {
    readonly sessionId: string;
    readonly qaId: string;
    readonly draft: VibeLearningKnowledgeDraft;
  }) {
    const at = yield* nowIso;
    yield* graphLock.withPermits(1)(
      Effect.gen(function* () {
        let updated = false;
        const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
          const session = current.sessions.find((s) => s.id === input.sessionId);
          const nodes = current.nodes ?? [];
          if (!session || nodes.length === 0) return [current, current] as const;

          const linkedNodeId =
            session.qas.find((q) => q.knowledgeDraft?.savedNodeId)?.knowledgeDraft?.savedNodeId ??
            nodes.find((node) => node.sources.some((src) => src.sessionId === session.id))?.id ??
            findMatchingConcept(input.draft.title, input.draft.aliases, nodes)?.id;

          if (!linkedNodeId) return [current, current] as const;
          updated = true;

          const nextNodes = nodes.map((node) => {
            if (node.id !== linkedNodeId) return node;
            const passed = input.draft.retellPassed === true;
            const nextMastery: VibeLearningMastery = passed
              ? "mastered"
              : node.mastery === "mastered"
                ? "mastered"
                : "understood";
            return {
              ...node,
              mastery: nextMastery,
              pitfalls: mergeUniqueStrings(node.pitfalls, input.draft.pitfalls, 12),
              reviewCount: node.reviewCount + 1,
              lastReviewedAt: at,
              updatedAt: at,
            };
          });

          const nextSessions = current.sessions.map((entry) =>
            entry.id !== session.id
              ? entry
              : {
                  ...entry,
                  qas: entry.qas.map((round) =>
                    round.id === input.qaId && round.knowledgeDraft
                      ? {
                          ...round,
                          knowledgeDraft: {
                            ...round.knowledgeDraft,
                            savedNodeId: linkedNodeId,
                          },
                        }
                      : round,
                  ),
                },
          );

          const next: VibeLearningSnapshot = {
            ...current,
            sessions: nextSessions,
            nodes: nextNodes,
          };
          return [next, next] as const;
        });

        if (updated) {
          yield* persist(nextSnapshot);
          yield* autoSyncMarkdown(nextSnapshot);
        }
      }),
    );
  });

  const launchQaRun = Effect.fn("VibeLearning.launchQaRun")(function* (input: {
    readonly sessionId: string;
    readonly qaId: string;
    readonly mode: VibeLearningQa["mode"];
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
      let resolvedDraft: VibeLearningKnowledgeDraft | undefined;

      const snapshotBefore = yield* SubscriptionRef.get(state);
      const sessionBefore = snapshotBefore.sessions.find((s) => s.id === input.sessionId);
      const qaBefore = sessionBefore?.qas.find((q) => q.id === input.qaId);
      if (sessionBefore && qaBefore) {
        const finalizedQa: VibeLearningQa = {
          ...qaBefore,
          rawText: result.text,
          blocks: [...finalParsed.blocks],
          status: result.status,
        };
        resolvedDraft =
          finalParsed.knowledgeDraft ??
          buildDeterministicDraftFromQa(sessionBefore, finalizedQa, snapshotBefore.nodes ?? []);
      }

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
                  ...(resolvedDraft !== undefined ? { knowledgeDraft: resolvedDraft } : {}),
                }
              : qa,
          ),
        }),
        true,
      );

      if (result.status === "completed" && resolvedDraft !== undefined) {
        if (input.mode === "retell") {
          yield* recordRetellOutcome({
            sessionId: input.sessionId,
            qaId: input.qaId,
            draft: resolvedDraft,
          });
        } else if (input.mode === "explain" && options.resolveAutoSaveKnowledge) {
          const autoSave = yield* options.resolveAutoSaveKnowledge.pipe(
            Effect.orElseSucceed(() => false),
          );
          if (autoSave) {
            yield* applySaveConcept({
              sessionId: input.sessionId,
              qaId: input.qaId,
            }).pipe(Effect.ignore);
          }
        }
      }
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

      const snapshotNow = yield* SubscriptionRef.get(state);
      const knownConcepts = retrieveRelevantConcepts(
        `${input.sourceTitle} ${input.selectedText} ${question}`,
        snapshotNow.nodes ?? [],
        snapshotNow.edges ?? [],
        8,
      );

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
        knownConcepts,
      });

      const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
        const next: VibeLearningSnapshot = {
          ...current,
          sessions: [session, ...current.sessions],
        };
        return [next, next] as const;
      });
      yield* persist(nextSnapshot);

      yield* launchQaRun({
        sessionId,
        qaId,
        mode: "explain",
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

        const knownConcepts = retrieveRelevantConcepts(
          `${session.title} ${input.anchorText ?? ""} ${input.question}`,
          current.nodes ?? [],
          current.edges ?? [],
          6,
        );

        const prompt = buildVibeLearningPrompt({
          session,
          mode: input.mode,
          question: input.question,
          anchorText: input.anchorText,
          retellTarget,
          knownConcepts,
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
          mode: input.mode,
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

  const saveConcept: VibeLearning["Service"]["saveConcept"] = Effect.fn("VibeLearning.saveConcept")(
    function* (input) {
      return yield* applySaveConcept(input);
    },
  );

  const updateConcept: VibeLearning["Service"]["updateConcept"] = Effect.fn(
    "VibeLearning.updateConcept",
  )(function* (input) {
    const at = yield* nowIso;
    yield* graphLock.withPermits(1)(
      Effect.gen(function* () {
        let found = false;
        const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
          const nodes = current.nodes ?? [];
          const target = nodes.find((node) => node.id === input.nodeId);
          if (!target) return [current, current] as const;
          found = true;
          const nextNodes = nodes.map((node) =>
            node.id !== input.nodeId
              ? node
              : {
                  ...node,
                  ...(input.title !== undefined ? { title: input.title } : {}),
                  ...(input.aliases !== undefined ? { aliases: [...input.aliases] } : {}),
                  ...(input.domain !== undefined
                    ? { domain: input.domain.trim() || "通用知识" }
                    : {}),
                  ...(input.summary !== undefined ? { summary: input.summary } : {}),
                  ...(input.keyPoints !== undefined ? { keyPoints: [...input.keyPoints] } : {}),
                  ...(input.pitfalls !== undefined ? { pitfalls: [...input.pitfalls] } : {}),
                  ...(input.mastery !== undefined ? { mastery: input.mastery } : {}),
                  updatedAt: at,
                },
          );
          const next: VibeLearningSnapshot = {
            ...current,
            nodes: nextNodes,
          };
          return [next, next] as const;
        });
        if (!found) {
          return yield* new VibeLearningError({ detail: "Knowledge concept was not found." });
        }
        yield* persist(nextSnapshot);
        yield* autoSyncMarkdown(nextSnapshot);
      }),
    );
  });

  const removeConcept: VibeLearning["Service"]["removeConcept"] = Effect.fn(
    "VibeLearning.removeConcept",
  )(function* (nodeId) {
    yield* graphLock.withPermits(1)(
      Effect.gen(function* () {
        let found = false;
        const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
          const nodes = current.nodes ?? [];
          if (!nodes.some((node) => node.id === nodeId)) {
            return [current, current] as const;
          }
          found = true;
          const nextNodes = nodes.filter((node) => node.id !== nodeId);
          const nextEdges = (current.edges ?? []).filter(
            (edge) => edge.fromId !== nodeId && edge.toId !== nodeId,
          );
          const nextSessions = current.sessions.map((session) => ({
            ...session,
            qas: session.qas.map((qa) =>
              qa.knowledgeDraft?.savedNodeId === nodeId ||
              qa.knowledgeDraft?.mergeIntoNodeId === nodeId
                ? {
                    ...qa,
                    knowledgeDraft: {
                      ...qa.knowledgeDraft,
                      ...(qa.knowledgeDraft.savedNodeId === nodeId ? { savedNodeId: null } : {}),
                      ...(qa.knowledgeDraft.mergeIntoNodeId === nodeId
                        ? { mergeIntoNodeId: null }
                        : {}),
                    },
                  }
                : qa,
            ),
          }));
          const nextSyntheses = (current.syntheses ?? []).map((syn) => ({
            ...syn,
            nodeIds: syn.nodeIds.filter((id) => id !== nodeId),
          }));
          const next: VibeLearningSnapshot = {
            ...current,
            sessions: nextSessions,
            nodes: nextNodes,
            edges: nextEdges,
            syntheses: nextSyntheses,
          };
          return [next, next] as const;
        });
        if (!found) {
          return yield* new VibeLearningError({ detail: "Knowledge concept was not found." });
        }
        yield* persist(nextSnapshot);
        yield* autoSyncMarkdown(nextSnapshot);
      }),
    );
  });

  const upsertEdge: VibeLearning["Service"]["upsertEdge"] = Effect.fn("VibeLearning.upsertEdge")(
    function* (input) {
      if (input.fromId === input.toId) {
        return yield* new VibeLearningError({
          detail: "A concept edge cannot point to the same concept.",
        });
      }
      const at = yield* nowIso;
      return yield* graphLock.withPermits(1)(
        Effect.gen(function* () {
          let errorDetail: string | null = null;
          let resultEdgeId = input.edgeId ?? NodeCrypto.randomUUID();
          const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
            const nodes = current.nodes ?? [];
            const edges = current.edges ?? [];
            const hasFrom = nodes.some((node) => node.id === input.fromId);
            const hasTo = nodes.some((node) => node.id === input.toId);
            if (!hasFrom || !hasTo) {
              errorDetail = "Both source and target concepts must exist before creating a link.";
              return [current, current] as const;
            }
            const existingIdx = edges.findIndex((edge) =>
              input.edgeId
                ? edge.id === input.edgeId
                : edge.fromId === input.fromId &&
                  edge.toId === input.toId &&
                  edge.kind === input.kind,
            );
            const nextEdges = [...edges];
            if (existingIdx !== -1) {
              resultEdgeId = edges[existingIdx]!.id;
              nextEdges[existingIdx] = {
                ...edges[existingIdx]!,
                fromId: input.fromId,
                toId: input.toId,
                kind: input.kind,
                reason: input.reason,
              };
            } else {
              nextEdges.unshift({
                id: resultEdgeId,
                fromId: input.fromId,
                toId: input.toId,
                kind: input.kind,
                reason: input.reason,
                createdAt: at,
              });
            }
            const next: VibeLearningSnapshot = {
              ...current,
              edges: nextEdges,
            };
            return [next, next] as const;
          });
          if (errorDetail !== null) {
            return yield* new VibeLearningError({ detail: errorDetail });
          }
          yield* persist(nextSnapshot);
          yield* autoSyncMarkdown(nextSnapshot);
          return { edgeId: resultEdgeId } satisfies UpsertVibeLearningEdgeResult;
        }),
      );
    },
  );

  const removeEdge: VibeLearning["Service"]["removeEdge"] = Effect.fn("VibeLearning.removeEdge")(
    function* (edgeId) {
      yield* graphLock.withPermits(1)(
        Effect.gen(function* () {
          let found = false;
          const nextSnapshot = yield* SubscriptionRef.modify(state, (current) => {
            const edges = current.edges ?? [];
            if (!edges.some((edge) => edge.id === edgeId)) {
              return [current, current] as const;
            }
            found = true;
            const next: VibeLearningSnapshot = {
              ...current,
              edges: edges.filter((edge) => edge.id !== edgeId),
            };
            return [next, next] as const;
          });
          if (!found) {
            return yield* new VibeLearningError({ detail: "Knowledge edge was not found." });
          }
          yield* persist(nextSnapshot);
          yield* autoSyncMarkdown(nextSnapshot);
        }),
      );
    },
  );

  const synthesizeDomain: VibeLearning["Service"]["synthesizeDomain"] = Effect.fn(
    "VibeLearning.synthesizeDomain",
  )(function* (input) {
    const current = yield* SubscriptionRef.get(state);
    const domain = input.domain.trim();
    const nodes = (current.nodes ?? []).filter((node) => node.domain === domain);
    if (nodes.length === 0) {
      return yield* new VibeLearningError({
        detail: `No concepts found under domain "${domain}" to synthesize.`,
      });
    }
    const nodeIds = nodes.map((node) => node.id);
    const nodeIdSet = new Set(nodeIds);
    const domainEdges = (current.edges ?? []).filter(
      (edge) => nodeIdSet.has(edge.fromId) && nodeIdSet.has(edge.toId),
    );

    const existingSyn = (current.syntheses ?? []).find((syn) => syn.domain === domain);
    const synthesisId = existingSyn?.id ?? (yield* newId());
    yield* interruptSynthesis(synthesisId);

    const selection = input.modelSelection ?? (yield* resolveFallbackSelection());
    const at = yield* nowIso;
    const prompt = buildDomainSynthesisPrompt({ domain, nodes, edges: domainEdges });

    const initialSynthesis: VibeLearningDomainSynthesis = {
      id: synthesisId,
      domain,
      summary: existingSyn?.summary ?? "",
      learningPath: existingSyn?.learningPath ?? [],
      gaps: existingSyn?.gaps ?? [],
      blocks: [],
      nodeIds,
      modelSelection: selection,
      status: "streaming",
      updatedAt: at,
    };

    const nextSnapshot = yield* SubscriptionRef.modify(state, (snap) => {
      const rest = (snap.syntheses ?? []).filter((syn) => syn.id !== synthesisId);
      const next: VibeLearningSnapshot = {
        ...snap,
        syntheses: [initialSynthesis, ...rest],
      };
      return [next, next] as const;
    });
    yield* persist(nextSnapshot);

    const mutateSynthesis = Effect.fnUntraced(function* (
      fn: (syn: VibeLearningDomainSynthesis) => VibeLearningDomainSynthesis,
      shouldPersist: boolean,
    ) {
      const updatedSnapshot = yield* SubscriptionRef.modify(state, (snap) => {
        const list = snap.syntheses ?? [];
        const nextList = list.map((syn) => (syn.id === synthesisId ? fn(syn) : syn));
        const next: VibeLearningSnapshot = {
          ...snap,
          syntheses: nextList,
        };
        return [next, next] as const;
      });
      if (shouldPersist) {
        yield* persist(updatedSnapshot);
        yield* autoSyncMarkdown(updatedSnapshot);
      }
    });

    const runner = yield* Ref.get(runnerRef);
    if (runner === undefined) {
      yield* mutateSynthesis(
        (syn) => ({
          ...syn,
          status: "error",
          error: "Vibe Learning runner is not ready yet.",
        }),
        true,
      );
      return { synthesisId };
    }

    let lastEmitAt = 0;
    const fiber = yield* Effect.gen(function* () {
      const result = yield* runner({
        sessionId: `synthesis:${synthesisId}`,
        qaId: synthesisId,
        selection,
        prompt,
        cwd: input.cwd,
        onText: Effect.fnUntraced(function* (accumulatedText: string) {
          const nowMs = yield* Clock.currentTimeMillis;
          if (nowMs - lastEmitAt < STREAM_EMIT_INTERVAL_MS) return;
          lastEmitAt = nowMs;
          const parsed = parseVibeLearningOutput(accumulatedText, { finalized: false });
          yield* mutateSynthesis(
            (syn) =>
              syn.status === "streaming"
                ? {
                    ...syn,
                    blocks: [...parsed.blocks],
                    ...(parsed.synthesisMeta
                      ? {
                          summary: parsed.synthesisMeta.summary,
                          learningPath: [...parsed.synthesisMeta.learningPath],
                          gaps: [...parsed.synthesisMeta.gaps],
                        }
                      : {}),
                  }
                : syn,
            false,
          );
        }),
      });

      const finalParsed = parseVibeLearningOutput(result.text, { finalized: true });
      const doneAt = yield* nowIso;
      yield* mutateSynthesis(
        (syn) => ({
          ...syn,
          blocks: [...finalParsed.blocks],
          summary: finalParsed.synthesisMeta?.summary ?? syn.summary,
          learningPath: finalParsed.synthesisMeta?.learningPath ?? syn.learningPath,
          gaps: finalParsed.synthesisMeta?.gaps ?? syn.gaps,
          status: result.status,
          updatedAt: doneAt,
        }),
        true,
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const doneAt = yield* nowIso;
          yield* mutateSynthesis(
            (syn) => ({
              ...syn,
              status: "error",
              error: error.message,
              updatedAt: doneAt,
            }),
            true,
          );
        }),
      ),
      Effect.ensuring(
        Ref.update(activeSynthesisFibers, (currentFibers) => {
          if (!currentFibers.has(synthesisId)) return currentFibers;
          const next = new Map(currentFibers);
          next.delete(synthesisId);
          return next;
        }),
      ),
      Effect.forkDetach,
    );

    yield* Ref.update(activeSynthesisFibers, (currentFibers) => {
      const next = new Map(currentFibers);
      next.set(synthesisId, fiber);
      return next;
    });

    return { synthesisId } satisfies SynthesizeVibeLearningDomainResult;
  });

  const extractHistory: VibeLearning["Service"]["extractHistory"] = Effect.gen(function* () {
    const snap = yield* SubscriptionRef.get(state);
    let createdCount = 0;
    let mergedCount = 0;
    let skippedCount = 0;

    for (const session of snap.sessions) {
      const primaryQa = session.qas.find(
        (qa) => qa.mode === "explain" && qa.status === "completed",
      );
      if (!primaryQa) {
        skippedCount += 1;
        continue;
      }
      if (primaryQa.knowledgeDraft?.savedNodeId) {
        skippedCount += 1;
        continue;
      }
      const saved = yield* applySaveConcept({
        sessionId: session.id,
        qaId: primaryQa.id,
      }).pipe(Effect.orElseSucceed(() => null));
      if (saved === null) {
        skippedCount += 1;
      } else if (saved.merged) {
        mergedCount += 1;
      } else {
        createdCount += 1;
      }
    }

    // Also link nodes that share suggestedLinks once all history items are created.
    const latest = yield* SubscriptionRef.get(state);
    const nodes = latest.nodes ?? [];
    const extraLinks: Array<{
      readonly fromId: string;
      readonly hint: VibeLearningKnowledgeLinkHint;
    }> = [];
    for (const session of latest.sessions) {
      for (const qa of session.qas) {
        const fromId = qa.knowledgeDraft?.savedNodeId;
        if (!fromId || !qa.knowledgeDraft?.suggestedLinks) continue;
        for (const hint of qa.knowledgeDraft.suggestedLinks) {
          extraLinks.push({ fromId, hint });
        }
      }
    }
    for (const item of extraLinks) {
      const target =
        (item.hint.targetNodeId
          ? nodes.find((node) => node.id === item.hint.targetNodeId)
          : undefined) ?? findMatchingConcept(item.hint.targetTitle, [], nodes);
      if (!target || target.id === item.fromId) continue;
      yield* upsertEdge({
        fromId: item.fromId,
        toId: target.id,
        kind: item.hint.kind,
        reason: item.hint.reason,
      }).pipe(Effect.ignore);
    }

    return {
      createdCount,
      mergedCount,
      skippedCount,
    } satisfies ExtractVibeLearningHistoryResult;
  }).pipe(Effect.withSpan("VibeLearning.extractHistory"));

  const syncMarkdown: VibeLearning["Service"]["syncMarkdown"] = Effect.fn(
    "VibeLearning.syncMarkdown",
  )(function* (input) {
    if (!maybeFs || !maybePath) {
      return yield* new VibeLearningError({
        detail: "Filesystem access is unavailable for Markdown export.",
      });
    }
    const requested = input.directory?.trim();
    const configured =
      requested && requested.length > 0
        ? requested
        : options.resolveMarkdownSyncDir
          ? ((yield* options.resolveMarkdownSyncDir.pipe(Effect.orElseSucceed(() => null))) ?? "")
          : "";
    if (!configured.trim()) {
      return yield* new VibeLearningError({
        detail: "Configure a Markdown export folder in Settings before syncing.",
      });
    }
    const snap = yield* SubscriptionRef.get(state);
    return yield* syncVibeLearningMarkdownDirectory({
      directory: configured,
      nodes: snap.nodes ?? [],
      edges: snap.edges ?? [],
      syntheses: snap.syntheses ?? [],
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, maybeFs),
      Effect.provideService(Path.Path, maybePath),
      Effect.mapError((error) => new VibeLearningError({ detail: error.message })),
    );
  });

  return VibeLearning.of({
    changes: SubscriptionRef.changes(state),
    current: SubscriptionRef.get(state),
    start,
    ask,
    stop,
    toggleKept,
    remove,
    saveConcept,
    updateConcept,
    removeConcept,
    upsertEdge,
    removeEdge,
    synthesizeDomain,
    extractHistory,
    syncMarkdown,
    wikiOverview: Effect.fn("VibeLearning.wikiOverview")(function* (
      input: GetWikiMemoryOverviewInput,
    ) {
      return yield* getWikiMemoryOverview(input);
    }),
    wikiRead: Effect.fn("VibeLearning.wikiRead")(function* (input: ReadWikiMemoryNoteInput) {
      return yield* readWikiMemoryNote(input);
    }),
    wikiCommit: Effect.fn("VibeLearning.wikiCommit")(function* (input: CommitWikiMemoryInput) {
      return yield* commitWikiMemory(input);
    }),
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
    const resolveAutoSaveKnowledge =
      serverSettings === undefined
        ? undefined
        : serverSettings.getSettings.pipe(
            Effect.map((settings) => settings.vibeLearningAutoSaveKnowledge),
            Effect.orDie,
          );
    const resolveMarkdownSyncDir =
      serverSettings === undefined
        ? undefined
        : serverSettings.getSettings.pipe(
            Effect.map((settings) => settings.vibeLearningMarkdownSyncDir),
            Effect.orDie,
          );
    return yield* makeWith({
      store,
      resolveDefaultModelSelection,
      resolveAutoSaveKnowledge,
      resolveMarkdownSyncDir,
    });
  }),
);
