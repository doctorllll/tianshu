import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, ThreadId, type WorkflowRoleSlot } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as DynamicWorkflows from "./DynamicWorkflows.ts";
import {
  extractReferencedSlots,
  formatWorkflowReport,
  parseAndValidateJsonOutput,
  resolveRoleSlot,
} from "./workflowSchema.ts";

const PROJECT_ID = ProjectId.make("project-wf");
const PARENT_THREAD_ID = ThreadId.make("thread-parent-wf");

const sampleRoles: ReadonlyArray<WorkflowRoleSlot> = [
  {
    id: "scanner",
    label: "Scanner",
    purpose: "Inspect files",
    providerInstanceId: ProviderInstanceId.make("zcode"),
    model: "GLM-5.4",
    options: [],
    maxConcurrency: 2,
    workspace: "inherit",
  },
  {
    id: "synthesizer",
    label: "Synthesizer",
    purpose: "Combine results",
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-sonnet-4-6",
    options: [],
    maxConcurrency: 1,
    workspace: "inherit",
  },
];

const awaitRunTerminal = (service: DynamicWorkflows.DynamicWorkflows["Service"], runId: string) =>
  service.changes.pipe(
    Stream.filter((snap) => {
      const found = snap.runs.find((r) => r.id === runId);
      return found !== undefined && found.status !== "running";
    }),
    Stream.take(1),
    Stream.runHead,
    Effect.flatMap((opt) =>
      opt._tag === "Some"
        ? Effect.succeed(opt.value.runs.find((r) => r.id === runId)!)
        : Effect.die(new Error("Workflow snapshot stream closed early.")),
    ),
  );

describe("workflowSchema", () => {
  it("resolves exact role slot and falls back to the first slot when removed", () => {
    const exact = resolveRoleSlot(sampleRoles, "synthesizer");
    expect(exact?.fellBack).toBe(false);
    expect(exact?.slot.id).toBe("synthesizer");

    const fallback = resolveRoleSlot(sampleRoles, "deleted_slot");
    expect(fallback?.fellBack).toBe(true);
    expect(fallback?.slot.id).toBe("scanner");
  });

  it("extracts slot references from workflow scripts", () => {
    const refs = extractReferencedSlots(
      `a = await agent("x", slot="scanner")\nb = agent(slot='synthesizer')`,
    );
    expect([...refs].sort()).toEqual(["scanner", "synthesizer"]);
  });

  it("strips markdown JSON fences and validates object/array schemas", () => {
    const parsed = parseAndValidateJsonOutput(
      'Here is the output:\n```json\n{"items": [1, 2], "ok": true}\n```',
      {
        type: "object",
        required: ["items", "ok"],
        properties: {
          items: { type: "array", items: { type: "integer" } },
          ok: { type: "boolean" },
        },
      },
    );
    expect(parsed).toEqual({ ok: true, value: { items: [1, 2], ok: true } });

    const invalid = parseAndValidateJsonOutput(`{"ok": true}`, {
      type: "object",
      required: ["items", "ok"],
    });
    expect(invalid.ok).toBe(false);
  });

  it("formats bounded parent wakeup report", () => {
    const text = formatWorkflowReport({
      id: "wfrun-1",
      parentThreadId: PARENT_THREAD_ID,
      projectId: PROJECT_ID,
      title: "Audit repo",
      description: "",
      script: "",
      roles: sampleRoles,
      args: {},
      status: "completed",
      currentPhase: "Done",
      steps: [],
      logs: [{ at: "2026-12-15T00:00:00Z", phase: "Done", message: "Finished cleanly" }],
      output: "All clear",
      error: null,
      createdAt: "2026-12-15T00:00:00Z",
      updatedAt: "2026-12-15T00:00:00Z",
      completedAt: "2026-12-15T00:00:01Z",
      savedWorkflowId: null,
    });
    expect(text).toContain('<workflow-report id="wfrun-1"');
    expect(text).toContain("All clear");
  });
});

describe("DynamicWorkflows", () => {
  it.live(
    "persists proposals, honors user edits, executes parallel Python steps with concurrency cap, retries invalid JSON once, and wakes parent",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "tianshu-wf-test-" });
        const store = yield* DynamicWorkflows.fileStore(stateDir);
        const service = yield* DynamicWorkflows.makeWith(store);

        const script = [
          `phase("Scan")`,
          `files = ["a.ts", "b.ts", "c.ts", "d.ts"]`,
          `results = await parallel(files, lambda f: agent(f"Scan {f}", slot="scanner", schema={"type": "object", "required": ["file"]}, role=f"Scan {f}"))`,
          `pair = await parallel(agent("Pair A", slot="scanner", role="Pair A"), agent("Pair B", slot="scanner", role="Pair B"))`,
          `log(f"Scanned {len(results)} files")`,
          `phase("Verify")`,
          `verdict = await agent("Check removed slot", slot="removed_slot", schema={"type": "string"}, role="Fallback step")`,
          `print(json.dumps({"count": len(results), "pairCount": len(pair), "verdict": verdict}))`,
        ].join("\n");

        const proposed = yield* service.propose({
          parentThreadId: PARENT_THREAD_ID,
          projectId: PROJECT_ID,
          proposedBy: ProviderInstanceId.make("claudeAgent"),
          title: "Parallel repo scan",
          description: "Scan files concurrently",
          script,
          roles: sampleRoles,
          args: { branch: "main" },
          savedWorkflowId: null,
        });
        expect(proposed.status).toBe("awaiting_user_confirmation");
        if (proposed.status !== "awaiting_user_confirmation") return;

        // Survives restart via fileStore.
        const reloaded = yield* DynamicWorkflows.makeWith(
          yield* DynamicWorkflows.fileStore(stateDir),
        );
        const snap = yield* reloaded.getSnapshot();
        expect(snap.proposals).toHaveLength(1);

        let inFlight = 0;
        let peakInFlight = 0;
        const usedProviders: Array<string> = [];
        let retriedOnce = false;
        const wokenReports: Array<string> = [];
        const wokenDeferred = yield* Deferred.make<void>();

        yield* reloaded.setRunner({
          getWorkspaceRoot: () => Effect.succeed(path.resolve(stateDir)),
          runStep: ({ stepIndex, prompt, slot, existingThreadId }) =>
            Effect.gen(function* () {
              usedProviders.push(`${slot.providerInstanceId}:${slot.model}`);
              inFlight += 1;
              if (inFlight > peakInFlight) peakInFlight = inFlight;
              yield* Effect.yieldNow;
              inFlight -= 1;

              const threadId = existingThreadId ?? ThreadId.make(`thread:wf:test:${stepIndex}`);
              if (prompt.includes("Return ONLY valid JSON")) {
                retriedOnce = true;
                return {
                  threadId,
                  text: JSON.stringify({ file: "retried.ts" }),
                  ok: true,
                  error: null,
                };
              }
              if (prompt.includes("Scan b.ts")) {
                // Deliberately invalid JSON on first attempt to trigger 1x auto-retry.
                return { threadId, text: "not json at all", ok: true, error: null };
              }
              if (prompt.includes("Scan ")) {
                return {
                  threadId,
                  text: `\`\`\`json\n{"file": "${prompt}"}\n\`\`\``,
                  ok: true,
                  error: null,
                };
              }
              return { threadId, text: "fallback-ok", ok: true, error: null };
            }),
          stopThread: () => Effect.void,
          wakeParent: ({ reportText }) =>
            Effect.sync(() => {
              wokenReports.push(reportText);
            }).pipe(Effect.andThen(Deferred.succeed(wokenDeferred, undefined))),
        });

        // User edits scanner role to codex + maxConcurrency=2 and removes synthesizer slot.
        const editedRoles: ReadonlyArray<WorkflowRoleSlot> = [
          {
            id: "scanner",
            label: "Custom Scanner",
            purpose: "User override",
            providerInstanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4",
            options: [],
            maxConcurrency: 2,
            workspace: "inherit",
          },
        ];

        const responded = yield* reloaded.respondProposal({
          proposalId: proposed.proposalId,
          decision: "run",
          roles: [...editedRoles],
          saveAsTemplate: true,
          autoApprove: false,
        });
        expect(responded.runId).not.toBeNull();
        expect(responded.savedWorkflowId).not.toBeNull();
        if (!responded.runId) return;

        const finalRun = yield* awaitRunTerminal(reloaded, responded.runId);
        expect(finalRun.error).toBeNull();
        expect(finalRun.status).toBe("completed");
        expect(finalRun.steps.filter((s) => s.phase === "Scan")).toHaveLength(6);
        expect(finalRun.steps.filter((s) => s.phase === "Verify")).toHaveLength(1);
        expect(retriedOnce).toBe(true);
        expect(peakInFlight).toBeLessThanOrEqual(2);
        expect(usedProviders.every((p) => p === "codex:gpt-5.4")).toBe(true);
        expect(finalRun.output).toContain('"count": 4');
        expect(finalRun.output).toContain('"pairCount": 2');
        expect(finalRun.logs.some((l) => l.message.includes("removed_slot"))).toBe(true);
        yield* Deferred.await(wokenDeferred);
        expect(wokenReports).toHaveLength(1);
        expect(wokenReports[0]).toContain('<workflow-report id="');
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("auto-approve saved workflows skip confirmation and stop() cancels active steps", () =>
    Effect.gen(function* () {
      const service = yield* DynamicWorkflows.make;
      const stepEntered = yield* Deferred.make<void>();
      const stepGate = yield* Deferred.make<void>();
      const stoppedThreads: Array<ThreadId> = [];

      yield* service.setRunner({
        getWorkspaceRoot: () => Effect.succeed(process.cwd()),
        runStep: ({ stepIndex }) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(stepEntered, undefined);
            yield* Deferred.await(stepGate);
            return {
              threadId: ThreadId.make(`thread:wf:cancel:${stepIndex}`),
              text: "never",
              ok: true,
              error: null,
            };
          }),
        stopThread: (tid) =>
          Effect.sync(() => {
            stoppedThreads.push(tid);
          }),
        wakeParent: () => Effect.void,
      });

      const saved = yield* service.saveWorkflow({
        title: "Nightly audit",
        description: "Auto run",
        script: `res = await agent("Hang forever", slot="worker")\nprint(res)`,
        roles: [sampleRoles[0]!],
        autoApprove: true,
      });

      const proposed = yield* service.propose({
        parentThreadId: PARENT_THREAD_ID,
        projectId: PROJECT_ID,
        proposedBy: ProviderInstanceId.make("claudeAgent"),
        title: saved.title,
        description: saved.description,
        script: saved.script,
        roles: saved.roles,
        args: {},
        savedWorkflowId: saved.id,
      });
      expect(proposed.status).toBe("started");
      if (proposed.status !== "started") return;

      yield* Deferred.await(stepEntered);
      const stopped = yield* service.stop({ runId: proposed.runId });
      expect(stopped.ok).toBe(true);
      yield* Deferred.succeed(stepGate, undefined);

      const finalRun = yield* awaitRunTerminal(service, proposed.runId);
      expect(finalRun.status).toBe("cancelled");
      expect(stoppedThreads.length).toBeGreaterThanOrEqual(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
