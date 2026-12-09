import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  commitWikiMemory,
  getWikiMemoryOverview,
  readWikiMemoryNote,
  type WikiBridgeDeps,
} from "./wikiBridge.ts";

describe("wikiBridge", () => {
  it.effect("returns available=false cleanly when wiki-engine binary is absent", () =>
    Effect.gen(function* () {
      const deps: WikiBridgeDeps = {
        resolveBin: () => "/nonexistent/wiki-engine",
        runCli: () =>
          Effect.succeed({
            code: 127,
            stdout: "",
            stderr: "spawn /nonexistent/wiki-engine ENOENT",
            notFound: true,
          }),
      };
      const result = yield* getWikiMemoryOverview({ vault: "memory" }, deps);
      expect(result.available).toBe(false);
      expect(result.health).toBeNull();
      expect(result.nodes).toEqual([]);
      expect(result.edges).toEqual([]);
      expect(result.clusters).toEqual([]);
    }),
  );

  it.effect("assembles health, graph, and conflict clusters when CLI succeeds", () =>
    Effect.gen(function* () {
      const deps: WikiBridgeDeps = {
        resolveBin: () => "/mock/wiki-engine",
        runCli: (_bin, args) => {
          const cmd = args[0];
          if (cmd === "health") {
            return Effect.succeed({
              code: 0,
              stderr: "",
              stdout: JSON.stringify({
                ok: true,
                wiki_dir: "~/llm-wiki",
                counts: {
                  by_vault: { memory: 12, learning: 3 },
                  by_status: { active: 10, archived: 1, superseded: 1 },
                  by_tier: { constitution: 4, active: 8 },
                  total_chunks: 48,
                  embedded_chunks: 0,
                },
                memory_md: {
                  lines: 111,
                  bytes: 11390,
                  total_entries: 105,
                  feedback_entries: 74,
                },
                fat_files: [
                  { slug: "big_note", vault: "memory", size_bytes: 20480, status: "active" },
                ],
                dangling_superseded_links: [
                  { from_slug: "active_note", to_slug: "old_note", superseded_by: "new_note" },
                ],
                stale_volatile_docs: [],
              }),
            });
          }
          if (cmd === "graph") {
            return Effect.succeed({
              code: 0,
              stderr: "",
              stdout: JSON.stringify({
                ok: true,
                vault: "memory",
                nodes: [
                  {
                    slug: "new_note",
                    title: "New Note",
                    description: "Current state",
                    aliases: ["NewAlias"],
                    doc_type: "project",
                    tier: "active",
                    status: "active",
                    index_bucket: "hot",
                    volatile: false,
                    ttl_days: null,
                    verified_at: "2026-12-09",
                    superseded_by: null,
                    hits_30d: 14,
                    size_bytes: 2048,
                    content_hash: "abc123",
                    current_excerpt: "- Latest port is 8080",
                    entities: ["gateway"],
                    updated_at: "2026-12-09T12:00:00",
                  },
                ],
                edges: [{ from_slug: "active_note", to_slug: "old_note", kind: "wikilink" }],
              }),
            });
          }
          return Effect.succeed({
            code: 0,
            stderr: "",
            stdout: JSON.stringify({
              ok: true,
              vault: "memory",
              clusters: [
                {
                  entity: "gateway",
                  doc_count: 2,
                  docs: [
                    {
                      slug: "new_note",
                      title: "New Note",
                      verified_at: "2026-12-09",
                      size_bytes: 2048,
                      current_excerpt: "- Port 8080",
                    },
                    {
                      slug: "legacy_gateway",
                      title: "Legacy Gateway",
                      verified_at: "2026-11-01",
                      size_bytes: 1024,
                      current_excerpt: "- Port 8000",
                    },
                  ],
                },
              ],
            }),
          });
        },
      };

      const overview = yield* getWikiMemoryOverview({ vault: "memory" }, deps);
      expect(overview.available).toBe(true);
      expect(overview.health?.totalDocs).toBe(12);
      expect(overview.health?.learningDocs).toBe(3);
      expect(overview.health?.danglingSupersededLinks).toHaveLength(1);
      expect(overview.nodes[0]?.slug).toBe("new_note");
      expect(overview.edges).toHaveLength(1);
      expect(overview.clusters[0]?.entity).toBe("gateway");
    }),
  );

  it.effect("reads note detail and handles optimistic lock conflict exit status cleanly", () =>
    Effect.gen(function* () {
      let capturedCommitArgs: ReadonlyArray<string> = [];
      const deps: WikiBridgeDeps = {
        resolveBin: () => "/mock/wiki-engine",
        runCli: (_bin, args) => {
          if (args[0] === "read") {
            return Effect.succeed({
              code: 0,
              stderr: "",
              stdout: JSON.stringify({
                ok: true,
                vault: "memory",
                slug: "gateway_note",
                path: "~/llm-wiki/gateway_note.md",
                title: "Gateway Note",
                description: "Gateway details",
                aliases: [],
                doc_type: "reference",
                tier: "active",
                status: "active",
                index_bucket: "hot",
                volatile: false,
                ttl_days: null,
                verified_at: "2026-12-09",
                superseded_by: null,
                hits_30d: 4,
                size_bytes: 512,
                content_hash: "hash-v1",
                updated_at: "2026-12-09T10:00:00",
                current_excerpt: "- Port 8080",
                entities: ["gateway"],
                outgoing: [{ slug: "other_note", kind: "wikilink" }],
                backlinks: [
                  { slug: "hub_note", kind: "wikilink", title: "Hub Note", status: "active" },
                ],
                content: "# Gateway Note\n\n## Current State\n- Port 8080\n",
              }),
            });
          }
          capturedCommitArgs = args;
          const payload = JSON.parse(args[2] ?? "{}") as { expected_hash?: string };
          if (payload.expected_hash === "stale-hash") {
            return Effect.succeed({
              code: 1,
              stderr: "",
              stdout: JSON.stringify({
                ok: false,
                error: "CONFLICT_STALE_HASH",
                slug: "gateway_note",
                expected_hash: "stale-hash",
                current_hash: "hash-v2",
              }),
            });
          }
          return Effect.succeed({
            code: 0,
            stderr: "",
            stdout: JSON.stringify({
              ok: true,
              action: "update_current",
              slug: "gateway_note",
              vault: "memory",
              content_hash: "hash-v3",
              backlinks_to_review: [],
            }),
          });
        },
      };

      const note = yield* readWikiMemoryNote({ slug: "gateway_note" }, deps);
      expect(note.contentHash).toBe("hash-v1");
      expect(note.backlinks[0]?.slug).toBe("hub_note");

      const conflictRes = yield* commitWikiMemory(
        {
          action: "verify",
          slug: "gateway_note",
          expectedHash: "stale-hash",
          summary: "Verify note",
        },
        deps,
      );
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.conflict).toBe(true);
      expect(conflictRes.contentHash).toBe("hash-v2");

      const okRes = yield* commitWikiMemory(
        {
          action: "update_current",
          slug: "gateway_note",
          expectedHash: "hash-v2",
          summary: "Update gateway port",
          newClaims: ["Port changed to 9090"],
        },
        deps,
      );
      expect(okRes.ok).toBe(true);
      expect(okRes.contentHash).toBe("hash-v3");
      expect(capturedCommitArgs[0]).toBe("commit");
      expect(capturedCommitArgs[1]).toBe("--json");
    }),
  );
});
