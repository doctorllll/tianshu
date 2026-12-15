import { ProjectId, ProviderInstanceId, ThreadId, type WorkflowRoleSlot } from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";

import * as Swarms from "./Swarms.ts";
import { formatSwarmReport, normalizeSwarmMemberId, parseSwarmMentions } from "./swarmMentions.ts";

const PROJECT_ID = ProjectId.make("project-swarm-test");
const PARENT_THREAD_ID = ThreadId.make("parent-swarm-thread");

const sampleRoles: ReadonlyArray<WorkflowRoleSlot> = [
  {
    id: "frontend",
    label: "Frontend",
    purpose: "Build UI",
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-sonnet-4-6",
    options: [],
    maxConcurrency: 1,
    workspace: "inherit",
  },
  {
    id: "reviewer",
    label: "Reviewer",
    purpose: "Review code quality",
    providerInstanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    options: [],
    maxConcurrency: 1,
    workspace: "worktree",
  },
];

const awaitSwarmCondition = (
  service: Swarms.Swarms["Service"],
  swarmId: string,
  predicate: (swarm: NonNullable<Effect.Success<ReturnType<typeof service.getSwarm>>>) => boolean,
) =>
  Effect.gen(function* () {
    const current = yield* service.getSwarm(swarmId);
    if (current !== undefined && predicate(current)) return current;
    const opt = yield* service.changes.pipe(
      Stream.filter((snap) => {
        const found = snap.swarms.find((s) => s.id === swarmId);
        return found !== undefined && predicate(found);
      }),
      Stream.take(1),
      Stream.runHead,
    );
    if (opt._tag === "Some") return opt.value.swarms.find((s) => s.id === swarmId)!;
    return yield* Effect.die(new Error("Swarm snapshot stream closed early."));
  });

describe("swarmMentions", () => {
  it("normalizes handles avoiding reserved words and duplicates", () => {
    const taken = new Set<string>(["frontend"]);
    expect(normalizeSwarmMemberId("Frontend", taken)).toBe("frontend_2");
    expect(normalizeSwarmMemberId("coordinator", taken)).toBe("worker");
    expect(normalizeSwarmMemberId("all", taken)).toBe("worker");
    expect(normalizeSwarmMemberId("API Designer!!", taken)).toBe("api_designer_");
  });

  it("extracts @member, @all, and @coordinator mentions in order", () => {
    expect(
      parseSwarmMentions("Ping @reviewer and @all; also update @coordinator (skip @unknown).", [
        "frontend",
        "reviewer",
      ]),
    ).toEqual(["reviewer", "all", "coordinator"]);
  });

  it("formats bounded swarm report for parent thread", () => {
    const report = formatSwarmReport(
      {
        id: "swarm-1",
        parentThreadId: PARENT_THREAD_ID,
        projectId: PROJECT_ID,
        title: "UI + Review",
        goal: "Ship feature cleanly",
        status: "active",
        members: [],
        board: [],
        createdAt: "2026-12-15T00:00:00Z",
        updatedAt: "2026-12-15T00:00:00Z",
        completedAt: null,
      },
      "Wave settled.",
    );
    expect(report).toContain('<swarm-report id="swarm-1"');
    expect(report).toContain("Wave settled.");
  });
});

describe("Swarms", () => {
  it.live(
    "persists proposals, honors edits, runs parallel member kickoff, wakes @mentioned members on board, wakes coordinator, and stops cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "tianshu-swarm-test-" });
        const store = yield* Swarms.fileStore(stateDir);
        const service = yield* Swarms.makeWith(store);

        const proposed = yield* service.propose({
          parentThreadId: PARENT_THREAD_ID,
          projectId: PROJECT_ID,
          proposedBy: ProviderInstanceId.make("claudeAgent"),
          title: "Launch feature swarm",
          goal: "Build UI and audit edge cases",
          members: sampleRoles,
        });
        expect(proposed.proposalId).toContain("swprop-");

        // Survives reload via fileStore.
        const reloaded = yield* Swarms.makeWith(yield* Swarms.fileStore(stateDir));
        expect((yield* reloaded.getSnapshot()).proposals).toHaveLength(1);

        const turnsRun: Array<{ readonly memberId: string; readonly provider: string }> = [];
        const wokenReports: Array<string> = [];
        const waveSettled = yield* Deferred.make<void>();
        let reviewerTurns = 0;

        yield* reloaded.setRunner({
          createMemberThread: ({ swarmId, member }) =>
            Effect.succeed({
              threadId: ThreadId.make(`thread:swarm:${swarmId}:${member.id}`),
              branch: member.workspace === "worktree" ? `tianshu/${member.id}` : null,
              worktreePath: member.workspace === "worktree" ? `/tmp/${member.id}` : null,
            }),
          runMemberTurn: ({ member, text }) =>
            Effect.sync(() => {
              turnsRun.push({ memberId: member.id, provider: member.providerInstanceId });
              if (member.id === "frontend" && text.includes("Your assignment:")) {
                return {
                  text: "Built component. @reviewer please inspect.",
                  ok: true,
                  error: null,
                };
              }
              if (member.id === "reviewer") {
                reviewerTurns += 1;
                if (reviewerTurns === 1) {
                  return { text: "Initial checklist ready.", ok: true, error: null };
                }
                return { text: "LGTM after checking frontend component.", ok: true, error: null };
              }
              if (text.includes("Please also check contrast")) {
                return { text: "Contrast fixed!", ok: true, error: null };
              }
              return { text: "Done.", ok: true, error: null };
            }),
          stopThread: () => Effect.void,
          wakeParent: ({ reportText }) =>
            Effect.sync(() => {
              wokenReports.push(reportText);
            }).pipe(Effect.andThen(Deferred.succeed(waveSettled, undefined))),
        });

        // User edits frontend provider to codex + accepts launch.
        const editedMembers: ReadonlyArray<WorkflowRoleSlot> = [
          {
            ...sampleRoles[0]!,
            providerInstanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4",
          },
          sampleRoles[1]!,
        ];
        const launch = yield* reloaded.respondProposal({
          proposalId: proposed.proposalId,
          decision: "launch",
          title: "Edited Launch Swarm",
          members: editedMembers,
        });
        expect(launch.swarmId).not.toBeNull();
        if (!launch.swarmId) return;

        // Wait for initial wave + @reviewer wakeup to settle and wake parent.
        const settled = yield* awaitSwarmCondition(
          reloaded,
          launch.swarmId,
          (s) => s.members.every((m) => m.status === "waiting") && s.board.length >= 4,
        );
        yield* Deferred.await(waveSettled);

        expect(settled.title).toBe("Edited Launch Swarm");
        expect(turnsRun.some((t) => t.memberId === "frontend" && t.provider === "codex")).toBe(
          true,
        );
        expect(reviewerTurns).toBe(2);
        expect(wokenReports.some((r) => r.includes('<swarm-report id="'))).toBe(true);

        // User posts an interjection targeting @frontend on the shared board.
        yield* reloaded.postMessage({
          swarmId: launch.swarmId,
          text: "@frontend Please also check contrast",
        });

        const afterUserMsg = yield* awaitSwarmCondition(
          reloaded,
          launch.swarmId,
          (s) =>
            s.members.every((m) => m.status === "waiting") &&
            s.board.some((m) => m.text.includes("Contrast fixed!")),
        );
        expect(afterUserMsg.board.some((m) => m.text.includes("Contrast fixed!"))).toBe(true);

        // Stop swarm explicitly.
        yield* reloaded.stop({ swarmId: launch.swarmId, summary: "Ready to ship" });
        const finalSwarm = yield* reloaded.getSwarm(launch.swarmId);
        expect(finalSwarm?.status).toBe("completed");
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
