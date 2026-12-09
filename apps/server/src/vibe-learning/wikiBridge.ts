// @effect-diagnostics nodeBuiltinImport:off -- invokes the external wiki-engine CLI binary from user home.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type CommitWikiMemoryInput,
  type CommitWikiMemoryResult,
  type GetWikiMemoryOverviewInput,
  type ReadWikiMemoryNoteInput,
  type ReadWikiMemoryNoteResult,
  VibeLearningError,
  type WikiMemoryEntityCluster,
  type WikiMemoryGraphEdge,
  type WikiMemoryGraphNode,
  type WikiMemoryHealthSummary,
  type WikiMemoryOverviewResult,
  type WikiMemoryVault,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export interface WikiCliExecOutput {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly notFound?: boolean;
}

export interface WikiBridgeDeps {
  readonly runCli?: (
    bin: string,
    args: ReadonlyArray<string>,
  ) => Effect.Effect<WikiCliExecOutput, VibeLearningError>;
  readonly resolveBin?: () => string;
}

function resolveWikiEngineBin(): string {
  const override = process.env.TIANSHU_WIKI_ENGINE_BIN?.trim();
  if (override && override.length > 0) {
    return override;
  }
  return NodePath.join(NodeOS.homedir(), ".local", "bin", "wiki-engine");
}

const execWikiCli: NonNullable<WikiBridgeDeps["runCli"]> = (bin, args) =>
  Effect.callback<WikiCliExecOutput, VibeLearningError>((resume) => {
    const child = NodeChildProcess.execFile(
      bin,
      [...args],
      {
        encoding: "utf8",
        timeout: 15_000,
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          WIKI_ENGINE_NO_EMBED: "1",
        },
      },
      (error, stdout, stderr) => {
        if (!error) {
          resume(Effect.succeed({ code: 0, stdout: stdout ?? "", stderr: stderr ?? "" }));
          return;
        }
        const errObj = error as NodeJS.ErrnoException & { code?: string | number };
        if (errObj.code === "ENOENT") {
          resume(
            Effect.succeed({
              code: 127,
              stdout: stdout ?? "",
              stderr: stderr ?? error.message,
              notFound: true,
            }),
          );
          return;
        }
        const exitCode = typeof errObj.code === "number" ? errObj.code : 1;
        resume(
          Effect.succeed({
            code: exitCode,
            stdout: stdout ?? "",
            stderr: stderr ?? error.message,
          }),
        );
      },
    );
    return Effect.sync(() => {
      child.kill("SIGTERM");
    });
  });

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNonNegInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): ReadonlyArray<string> {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseJsonRecord(raw: string, label: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(`${label} returned non-object JSON`);
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    throw new Error(
      `Failed to parse ${label} JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function parseHealthOutput(raw: string): WikiMemoryHealthSummary {
  const data = parseJsonRecord(raw, "wiki-engine health");
  const counts = asRecord(data.counts);
  const byVault = asRecord(counts.by_vault);
  const byStatus = asRecord(counts.by_status);
  const byTier = asRecord(counts.by_tier);
  const memoryMd = asRecord(data.memory_md);

  const fatFilesRaw = Array.isArray(data.fat_files) ? data.fat_files : [];
  const danglingRaw = Array.isArray(data.dangling_superseded_links)
    ? data.dangling_superseded_links
    : [];
  const staleRaw = Array.isArray(data.stale_volatile_docs) ? data.stale_volatile_docs : [];

  const activeDocs = asNonNegInt(byStatus.active);
  const supersededDocs = asNonNegInt(byStatus.superseded);
  const archivedDocs = asNonNegInt(byStatus.archived);
  const totalMemoryDocs = asNonNegInt(byVault.memory, activeDocs + supersededDocs + archivedDocs);

  return {
    wikiDir: asString(data.wiki_dir),
    totalDocs: totalMemoryDocs,
    activeDocs,
    supersededDocs,
    archivedDocs,
    constitutionDocs: asNonNegInt(byTier.constitution),
    learningDocs: asNonNegInt(byVault.learning),
    totalChunks: asNonNegInt(counts.total_chunks),
    embeddedChunks: asNonNegInt(counts.embedded_chunks),
    memoryMdLines: asNonNegInt(memoryMd.lines),
    memoryMdBytes: asNonNegInt(memoryMd.bytes),
    memoryMdEntries: asNonNegInt(memoryMd.total_entries),
    memoryMdFeedbackEntries: asNonNegInt(memoryMd.feedback_entries),
    fatFiles: fatFilesRaw.map((entry) => {
      const rec = asRecord(entry);
      return {
        slug: asString(rec.slug),
        vault: asString(rec.vault, "memory"),
        sizeBytes: asNonNegInt(rec.size_bytes),
        status: asString(rec.status, "active"),
      };
    }),
    danglingSupersededLinks: danglingRaw.map((entry) => {
      const rec = asRecord(entry);
      return {
        fromSlug: asString(rec.from_slug),
        toSlug: asString(rec.to_slug),
        supersededBy: asNullableString(rec.superseded_by),
      };
    }),
    staleVolatileDocs: staleRaw.map((entry) => {
      const rec = asRecord(entry);
      return {
        slug: asString(rec.slug),
        title: asString(rec.title),
        verifiedAt: asNullableString(rec.verified_at),
        ttlDays: asNonNegInt(rec.ttl_days, 45),
        ageDays:
          rec.age_days === null || rec.age_days === undefined ? null : asNonNegInt(rec.age_days),
      };
    }),
  };
}

function parseGraphOutput(raw: string): {
  readonly nodes: ReadonlyArray<WikiMemoryGraphNode>;
  readonly edges: ReadonlyArray<WikiMemoryGraphEdge>;
} {
  const data = parseJsonRecord(raw, "wiki-engine graph");
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const rawEdges = Array.isArray(data.edges) ? data.edges : [];

  const nodes: ReadonlyArray<WikiMemoryGraphNode> = rawNodes.map((entry) => {
    const rec = asRecord(entry);
    return {
      slug: asString(rec.slug),
      title: asString(rec.title, asString(rec.slug)),
      description: asString(rec.description),
      aliases: asStringArray(rec.aliases),
      docType: asString(rec.doc_type, "reference"),
      tier: asString(rec.tier, "active"),
      status: asString(rec.status, "active"),
      indexBucket: asString(rec.index_bucket, "unindexed"),
      volatile: Boolean(rec.volatile),
      ttlDays: asNullableNumber(rec.ttl_days),
      verifiedAt: asNullableString(rec.verified_at),
      supersededBy: asNullableString(rec.superseded_by),
      hits30d: asNonNegInt(rec.hits_30d),
      sizeBytes: asNonNegInt(rec.size_bytes),
      contentHash: asString(rec.content_hash),
      currentExcerpt: asString(rec.current_excerpt),
      entities: asStringArray(rec.entities),
      updatedAt: asString(rec.updated_at),
    };
  });

  const edges: ReadonlyArray<WikiMemoryGraphEdge> = rawEdges.map((entry) => {
    const rec = asRecord(entry);
    return {
      fromSlug: asString(rec.from_slug),
      toSlug: asString(rec.to_slug),
      kind: asString(rec.kind, "wikilink"),
    };
  });

  return { nodes, edges };
}

function parseConflictsOutput(raw: string): ReadonlyArray<WikiMemoryEntityCluster> {
  const data = parseJsonRecord(raw, "wiki-engine conflicts");
  const clustersRaw = Array.isArray(data.clusters) ? data.clusters : [];
  return clustersRaw.map((entry) => {
    const rec = asRecord(entry);
    const docsRaw = Array.isArray(rec.docs) ? rec.docs : [];
    return {
      entity: asString(rec.entity),
      docCount: asNonNegInt(rec.doc_count, docsRaw.length),
      docs: docsRaw.map((doc) => {
        const d = asRecord(doc);
        return {
          slug: asString(d.slug),
          title: asString(d.title, asString(d.slug)),
          verifiedAt: asNullableString(d.verified_at),
          sizeBytes: asNonNegInt(d.size_bytes),
          currentExcerpt: asString(d.current_excerpt),
        };
      }),
    };
  });
}

function parseReadNoteOutput(
  raw: string,
  fallbackVault: WikiMemoryVault,
): ReadWikiMemoryNoteResult {
  const rec = parseJsonRecord(raw, "wiki-engine read");
  if (rec.ok === false) {
    throw new Error(asString(rec.error, "Failed to read note"));
  }
  const outgoingRaw = Array.isArray(rec.outgoing) ? rec.outgoing : [];
  const backlinksRaw = Array.isArray(rec.backlinks) ? rec.backlinks : [];
  const vaultVal = asString(rec.vault, fallbackVault);
  const vault: WikiMemoryVault = vaultVal === "learning" ? "learning" : "memory";
  return {
    slug: asString(rec.slug),
    vault,
    path: asString(rec.path),
    title: asString(rec.title, asString(rec.slug)),
    description: asString(rec.description),
    aliases: asStringArray(rec.aliases),
    docType: asString(rec.doc_type, "reference"),
    tier: asString(rec.tier, "active"),
    status: asString(rec.status, "active"),
    indexBucket: asString(rec.index_bucket, "unindexed"),
    volatile: Boolean(rec.volatile),
    ttlDays: asNullableNumber(rec.ttl_days),
    verifiedAt: asNullableString(rec.verified_at),
    supersededBy: asNullableString(rec.superseded_by),
    hits30d: asNonNegInt(rec.hits_30d),
    sizeBytes: asNonNegInt(rec.size_bytes),
    contentHash: asString(rec.content_hash),
    updatedAt: asString(rec.updated_at),
    currentExcerpt: asString(rec.current_excerpt),
    entities: asStringArray(rec.entities),
    outgoing: outgoingRaw.map((entry) => {
      const o = asRecord(entry);
      return {
        slug: asString(o.slug),
        kind: asString(o.kind, "wikilink"),
      };
    }),
    backlinks: backlinksRaw.map((entry) => {
      const b = asRecord(entry);
      return {
        slug: asString(b.slug),
        kind: asString(b.kind, "wikilink"),
        title: asString(b.title, asString(b.slug)),
        status: asString(b.status, "active"),
      };
    }),
    content: asString(rec.content),
  };
}

function parseCommitOutput(
  output: WikiCliExecOutput,
  input: CommitWikiMemoryInput,
  vault: WikiMemoryVault,
): CommitWikiMemoryResult {
  const trimmed = output.stdout.trim();
  if (!trimmed) {
    return {
      ok: false,
      action: input.action,
      slug: input.slug,
      vault,
      detail: output.stderr.trim() || `wiki-engine commit exited with status ${output.code}`,
    };
  }
  const rec = parseJsonRecord(trimmed, "wiki-engine commit");
  if (rec.ok === true) {
    return {
      ok: true,
      action: asString(rec.action, input.action),
      slug: asString(rec.slug, input.slug),
      vault: asString(rec.vault, vault),
      contentHash: asNullableString(rec.content_hash),
      conflict: false,
      backlinksToReview: asStringArray(rec.backlinks_to_review),
    };
  }
  const errorText = asString(rec.error, output.stderr.trim() || "Commit rejected");
  return {
    ok: false,
    action: input.action,
    slug: asString(rec.slug, input.slug),
    vault,
    contentHash: asNullableString(rec.current_hash),
    conflict: errorText === "CONFLICT_STALE_HASH",
    detail: errorText,
  };
}

export function getWikiMemoryOverview(
  input: GetWikiMemoryOverviewInput,
  deps: WikiBridgeDeps = {},
): Effect.Effect<WikiMemoryOverviewResult, VibeLearningError> {
  const vault: WikiMemoryVault = input.vault ?? "memory";
  const limit = input.limit ?? 500;
  const minConflictDocs = input.minConflictDocs ?? 2;
  const conflictLimit = input.conflictLimit ?? 25;
  const runCli = deps.runCli ?? execWikiCli;
  const bin = (deps.resolveBin ?? resolveWikiEngineBin)();

  return Effect.gen(function* () {
    const healthRes = yield* runCli(bin, ["health"]);
    if (healthRes.notFound) {
      return {
        available: false,
        vault,
        health: null,
        nodes: [],
        edges: [],
        clusters: [],
        errorDetail: "wiki-engine CLI not installed at ~/.local/bin/wiki-engine",
      };
    }
    if (healthRes.code !== 0) {
      return {
        available: false,
        vault,
        health: null,
        nodes: [],
        edges: [],
        clusters: [],
        errorDetail: healthRes.stderr.trim() || "wiki-engine health failed",
      };
    }

    const [graphRes, conflictsRes] = yield* Effect.all(
      [
        runCli(bin, ["graph", "--vault", vault, "--limit", String(limit)]),
        runCli(bin, [
          "conflicts",
          "--vault",
          vault,
          "--min-docs",
          String(minConflictDocs),
          "--limit",
          String(conflictLimit),
        ]),
      ],
      { concurrency: 2 },
    );

    if (graphRes.code !== 0) {
      return yield* new VibeLearningError({
        detail: graphRes.stderr.trim() || "wiki-engine graph failed",
      });
    }
    if (conflictsRes.code !== 0) {
      return yield* new VibeLearningError({
        detail: conflictsRes.stderr.trim() || "wiki-engine conflicts failed",
      });
    }

    return yield* Effect.try({
      try: () => {
        const health = parseHealthOutput(healthRes.stdout);
        const graph = parseGraphOutput(graphRes.stdout);
        const clusters = parseConflictsOutput(conflictsRes.stdout);
        return {
          available: true,
          vault,
          health,
          nodes: graph.nodes,
          edges: graph.edges,
          clusters,
        } satisfies WikiMemoryOverviewResult;
      },
      catch: (error) =>
        new VibeLearningError({
          detail: error instanceof Error ? error.message : String(error),
        }),
    });
  });
}

export function readWikiMemoryNote(
  input: ReadWikiMemoryNoteInput,
  deps: WikiBridgeDeps = {},
): Effect.Effect<ReadWikiMemoryNoteResult, VibeLearningError> {
  const vault: WikiMemoryVault = input.vault ?? "memory";
  const runCli = deps.runCli ?? execWikiCli;
  const bin = (deps.resolveBin ?? resolveWikiEngineBin)();

  return Effect.gen(function* () {
    const res = yield* runCli(bin, ["read", "--slug", input.slug, "--vault", vault]);
    if (res.notFound) {
      return yield* new VibeLearningError({
        detail: "wiki-engine CLI not installed at ~/.local/bin/wiki-engine",
      });
    }
    if (res.code !== 0) {
      const detail = res.stdout.trim() || res.stderr.trim() || `Note not found: ${input.slug}`;
      return yield* new VibeLearningError({ detail });
    }
    return yield* Effect.try({
      try: () => parseReadNoteOutput(res.stdout, vault),
      catch: (error) =>
        new VibeLearningError({
          detail: error instanceof Error ? error.message : String(error),
        }),
    });
  });
}

function serializeCommitPayload(input: CommitWikiMemoryInput, vault: WikiMemoryVault): string {
  const payload: Record<string, unknown> = {
    action: input.action,
    slug: input.slug,
    vault,
    host: "tianshu",
    summary: input.summary,
    expected_hash: input.expectedHash ?? undefined,
    new_claims: input.newClaims,
    replaced_claims: input.replacedClaims,
    superseded_by: input.supersededBy ?? undefined,
  };
  return JSON.stringify(payload);
}

export function commitWikiMemory(
  input: CommitWikiMemoryInput,
  deps: WikiBridgeDeps = {},
): Effect.Effect<CommitWikiMemoryResult, VibeLearningError> {
  const vault: WikiMemoryVault = input.vault ?? "memory";
  const runCli = deps.runCli ?? execWikiCli;
  const bin = (deps.resolveBin ?? resolveWikiEngineBin)();
  const payloadJson = serializeCommitPayload(input, vault);

  return Effect.gen(function* () {
    const res = yield* runCli(bin, ["commit", "--json", payloadJson]);
    if (res.notFound) {
      return yield* new VibeLearningError({
        detail: "wiki-engine CLI not installed at ~/.local/bin/wiki-engine",
      });
    }
    return yield* Effect.try({
      try: () => parseCommitOutput(res, input, vault),
      catch: (error) =>
        new VibeLearningError({
          detail: error instanceof Error ? error.message : String(error),
        }),
    });
  });
}
