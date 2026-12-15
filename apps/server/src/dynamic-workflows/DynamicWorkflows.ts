/**
 * Dynamic workflows: agent-proposed or template-launched Python control-flow scripts whose
 * steps execute as Tianshu threads using editable role slots (Agent / Model / Thinking /
 * Concurrency / Worktree).
 */
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeNet from "node:net";

import {
  type DeleteDynamicWorkflowInput,
  DynamicWorkflowAckResult,
  DynamicWorkflowError,
  type DynamicWorkflowLogEntry,
  type DynamicWorkflowRun,
  type DynamicWorkflowSnapshot,
  type DynamicWorkflowStep,
  type OrchestratorMcpProposeWorkflowResult,
  type ProjectId,
  type RespondWorkflowProposalInput,
  type RespondWorkflowProposalResult,
  type SaveDynamicWorkflowInput,
  type SavedDynamicWorkflow,
  type StartDynamicWorkflowInput,
  type StartDynamicWorkflowResult,
  type StopDynamicWorkflowInput,
  type ThreadId,
  type WorkflowProposal,
  type WorkflowRoleSlot,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import { PYTHON_WORKFLOW_HARNESS } from "./pythonHarness.ts";
import {
  formatWorkflowReport,
  parseAndValidateJsonOutput,
  previewText,
  resolveRoleSlot,
} from "./workflowSchema.ts";

export interface WorkflowStepExecution {
  readonly threadId: ThreadId;
  readonly text: string;
  readonly ok: boolean;
  readonly error: string | null;
}

export interface DynamicWorkflowRunner {
  readonly getWorkspaceRoot: (projectId: ProjectId) => Effect.Effect<string>;
  readonly runStep: (input: {
    readonly runId: string;
    readonly stepIndex: number;
    readonly projectId: ProjectId;
    readonly existingThreadId: ThreadId | null;
    readonly title: string;
    readonly prompt: string;
    readonly slot: WorkflowRoleSlot;
    readonly outputSchema: Record<string, Schema.Json> | null;
  }) => Effect.Effect<WorkflowStepExecution, { readonly message: string }>;
  readonly stopThread: (threadId: ThreadId) => Effect.Effect<void>;
  readonly wakeParent: (input: {
    readonly parentThreadId: ThreadId;
    readonly projectId: ProjectId;
    readonly reportText: string;
  }) => Effect.Effect<void>;
}

export interface ProposeWorkflowRequest {
  readonly parentThreadId: ThreadId;
  readonly projectId: ProjectId;
  readonly proposedBy: WorkflowProposal["proposedBy"];
  readonly title: string;
  readonly description: string;
  readonly script: string;
  readonly roles: ReadonlyArray<WorkflowRoleSlot>;
  readonly args: Readonly<Record<string, Schema.Json>>;
  readonly savedWorkflowId: string | null;
}

const decodeSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      proposals: Schema.Array(Schema.Unknown),
      runs: Schema.Array(Schema.Unknown),
      saved: Schema.Array(Schema.Unknown),
    }),
  ),
);

const MAX_FINISHED_RUNS = 50;
const MAX_LOGS_PER_RUN = 200;

const encodeJson = (value: unknown, indent?: number): string => JSON.stringify(value, null, indent);

export interface DynamicWorkflowStore {
  readonly load: Effect.Effect<DynamicWorkflowSnapshot>;
  readonly save: (snapshot: DynamicWorkflowSnapshot) => Effect.Effect<void>;
}

interface ActiveExecution {
  readonly cancel: () => Effect.Effect<void>;
}

export class DynamicWorkflows extends Context.Service<
  DynamicWorkflows,
  {
    readonly changes: Stream.Stream<DynamicWorkflowSnapshot>;
    readonly getSnapshot: () => Effect.Effect<DynamicWorkflowSnapshot>;
    readonly listSaved: () => Effect.Effect<ReadonlyArray<SavedDynamicWorkflow>>;
    readonly getRun: (runId: string) => Effect.Effect<DynamicWorkflowRun | undefined>;
    readonly propose: (
      request: ProposeWorkflowRequest,
    ) => Effect.Effect<OrchestratorMcpProposeWorkflowResult, DynamicWorkflowError>;
    readonly respondProposal: (
      input: RespondWorkflowProposalInput,
    ) => Effect.Effect<RespondWorkflowProposalResult, DynamicWorkflowError>;
    readonly start: (
      input: StartDynamicWorkflowInput,
    ) => Effect.Effect<StartDynamicWorkflowResult, DynamicWorkflowError>;
    readonly stop: (
      input: StopDynamicWorkflowInput,
    ) => Effect.Effect<DynamicWorkflowAckResult, DynamicWorkflowError>;
    readonly saveWorkflow: (
      input: SaveDynamicWorkflowInput,
    ) => Effect.Effect<SavedDynamicWorkflow, DynamicWorkflowError>;
    readonly deleteWorkflow: (
      input: DeleteDynamicWorkflowInput,
    ) => Effect.Effect<DynamicWorkflowAckResult, DynamicWorkflowError>;
    readonly setRunner: (runner: DynamicWorkflowRunner) => Effect.Effect<void>;
  }
>()("t3/dynamic-workflows/DynamicWorkflows") {}

const EMPTY_SNAPSHOT: DynamicWorkflowSnapshot = {
  proposals: [],
  runs: [],
  saved: [],
};

const capRuns = (runs: ReadonlyArray<DynamicWorkflowRun>): ReadonlyArray<DynamicWorkflowRun> => {
  const active = runs.filter((r) => r.status === "running");
  const finished = runs.filter((r) => r.status !== "running").slice(-MAX_FINISHED_RUNS);
  return [...active, ...finished];
};

const toIsoNow = DateTime.now.pipe(Effect.map(DateTime.formatIso));

export const makeWith = Effect.fn("DynamicWorkflows.make")(function* (
  store: DynamicWorkflowStore | undefined,
  options?: { readonly pythonCommand?: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pythonCommand = options?.pythonCommand ?? "python3";

  const initialRaw = store === undefined ? EMPTY_SNAPSHOT : yield* store.load;
  const startupAt = yield* toIsoNow;
  // Any run still marked "running" before restart could not survive process exit.
  const initial: DynamicWorkflowSnapshot = {
    proposals: initialRaw.proposals,
    runs: initialRaw.runs.map((run) =>
      run.status === "running"
        ? {
            ...run,
            status: "cancelled" as const,
            error: run.error ?? "Tianshu restarted while this workflow was running.",
            updatedAt: startupAt,
            completedAt: startupAt,
            steps: run.steps.map((s) =>
              s.status === "running" || s.status === "queued"
                ? {
                    ...s,
                    status: "cancelled" as const,
                    completedAt: startupAt,
                  }
                : s,
            ),
          }
        : run,
    ),
    saved: initialRaw.saved,
  };

  const state = yield* SubscriptionRef.make<DynamicWorkflowSnapshot>(initial);
  const runnerRef = yield* Ref.make<DynamicWorkflowRunner | undefined>(undefined);
  const activeExecutions = new Map<string, ActiveExecution>();
  const saveLock = yield* Semaphore.make(1);

  const persist =
    store === undefined
      ? Effect.void
      : saveLock.withPermits(1)(
          SubscriptionRef.get(state).pipe(Effect.flatMap((snap) => store.save(snap))),
        );

  const updateRun = (
    runId: string,
    updater: (run: DynamicWorkflowRun) => DynamicWorkflowRun,
  ): Effect.Effect<DynamicWorkflowRun | undefined> =>
    SubscriptionRef.modify(state, (current) => {
      const idx = current.runs.findIndex((r) => r.id === runId);
      if (idx === -1) return [undefined, current] as const;
      const nextRun = updater(current.runs[idx]!);
      const nextRuns = [...current.runs];
      nextRuns[idx] = nextRun;
      return [nextRun, { ...current, runs: capRuns(nextRuns) }] as const;
    }).pipe(Effect.tap(() => persist));

  const saveWorkflowImpl = Effect.fn("DynamicWorkflows.saveWorkflow")(function* (
    input: SaveDynamicWorkflowInput,
  ) {
    if (input.roles.length === 0) {
      return yield* new DynamicWorkflowError({
        message: "Workflow requires at least one role slot.",
      });
    }
    const at = yield* toIsoNow;
    const saved = yield* SubscriptionRef.modify(state, (current) => {
      const existing = input.id ? current.saved.find((w) => w.id === input.id) : undefined;
      const entry: SavedDynamicWorkflow = {
        id: existing?.id ?? input.id ?? `wf-${NodeCrypto.randomUUID().slice(0, 8)}`,
        title: input.title,
        description: input.description,
        script: input.script,
        roles: input.roles,
        defaultArgs: input.defaultArgs ?? {},
        autoApprove: input.autoApprove ?? false,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      };
      const nextSaved = existing
        ? current.saved.map((w) => (w.id === entry.id ? entry : w))
        : [...current.saved, entry];
      return [entry, { ...current, saved: nextSaved }] as const;
    });
    yield* persist;
    return saved;
  });

  const executeRun = Effect.fn("DynamicWorkflows.executeRun")(function* (
    initialRun: DynamicWorkflowRun,
    runner: DynamicWorkflowRunner,
  ) {
    const runId = initialRun.id;
    const semaphores = new Map<string, Semaphore.Semaphore>();
    for (const role of initialRun.roles) {
      const permits = Math.max(1, Math.min(12, role.maxConcurrency));
      semaphores.set(role.id, Semaphore.makeUnsafe(permits));
    }
    const workspaceRoot = yield* runner
      .getWorkspaceRoot(initialRun.projectId)
      .pipe(Effect.orElseSucceed(() => ""));

    const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "tianshu-wf-" });
    const harnessPath = path.join(tempDir, "harness.py");
    const scriptPath = path.join(tempDir, "workflow.py");
    yield* fs.writeFileString(harnessPath, PYTHON_WORKFLOW_HARNESS);
    yield* fs.writeFileString(scriptPath, initialRun.script);

    const authToken = NodeCrypto.randomUUID();
    let stepSeq = 0;
    let currentPhase = "main";
    let childProc: NodeChildProcess.ChildProcess | undefined;
    let tcpServer: NodeNet.Server | undefined;
    let stoppedByUser = false;
    let reportFromHarness: { output: string | null; error: string | null } = {
      output: null,
      error: null,
    };
    const activeThreadIds = new Set<ThreadId>();

    const cancelExecution = Effect.gen(function* () {
      stoppedByUser = true;
      if (childProc !== undefined && !childProc.killed) {
        childProc.kill("SIGTERM");
      }
      for (const tid of activeThreadIds) {
        yield* runner.stopThread(tid).pipe(Effect.ignore);
      }
      activeThreadIds.clear();
    });
    activeExecutions.set(runId, { cancel: () => cancelExecution });

    const runStepFromPython = Effect.fn("DynamicWorkflows.runStepFromPython")(
      function* (
        socket: NodeNet.Socket,
        msg: {
          readonly reqId: string;
          readonly phase?: string;
          readonly slot?: string;
          readonly prompt?: string;
          readonly schema?: Record<string, Schema.Json> | null;
          readonly role?: string;
          readonly threadId?: ThreadId | null;
        },
      ) {
        const requestedSlot =
          typeof msg.slot === "string" && msg.slot !== "" ? msg.slot : "default";
        const resolved = resolveRoleSlot(initialRun.roles, requestedSlot);
        if (resolved === undefined) {
          socket.write(
            `${encodeJson({
              type: "agent_result",
              reqId: msg.reqId,
              ok: false,
              error: "Workflow has no role slots configured.",
            })}\n`,
          );
          return;
        }
        const { slot, fellBack } = resolved;
        const stepIndex = stepSeq++;
        const stepId = `${runId}:step:${stepIndex}`;
        const label =
          typeof msg.role === "string" && msg.role.trim() !== "" ? msg.role.trim() : slot.label;
        const prompt = typeof msg.prompt === "string" ? msg.prompt : "";
        const phaseSnapshot = typeof msg.phase === "string" ? msg.phase : currentPhase;

        if (fellBack) {
          const fallbackAt = yield* toIsoNow;
          yield* updateRun(runId, (r) => ({
            ...r,
            updatedAt: fallbackAt,
            logs: [
              ...r.logs,
              {
                at: fallbackAt,
                phase: phaseSnapshot,
                message: `Role slot "${requestedSlot}" was removed; running on fallback role "${slot.label}".`,
              } satisfies DynamicWorkflowLogEntry,
            ].slice(-MAX_LOGS_PER_RUN),
          }));
        }

        const queuedAt = yield* toIsoNow;
        const queuedStep: DynamicWorkflowStep = {
          id: stepId,
          phase: phaseSnapshot,
          slotId: slot.id,
          roleLabel: slot.label,
          label,
          providerInstanceId: slot.providerInstanceId,
          model: slot.model,
          threadId: msg.threadId ?? null,
          status: "queued",
          startedAt: null,
          completedAt: null,
          outputPreview: null,
          error: null,
        };
        yield* updateRun(runId, (r) => ({
          ...r,
          updatedAt: queuedAt,
          steps: [...r.steps, queuedStep],
        }));

        const sem = semaphores.get(slot.id) ?? Semaphore.makeUnsafe(4);
        const result = yield* sem.withPermits(1)(
          Effect.gen(function* () {
            if (stoppedByUser) {
              return {
                ok: false as const,
                threadId: msg.threadId ?? null,
                value: null,
                preview: null,
                error: "Cancelled by user.",
              };
            }
            const startedAt = yield* toIsoNow;
            yield* updateRun(runId, (r) => ({
              ...r,
              updatedAt: startedAt,
              steps: r.steps.map((s) =>
                s.id === stepId ? { ...s, status: "running" as const, startedAt } : s,
              ),
            }));

            const outputSchema =
              typeof msg.schema === "object" && msg.schema !== null && !Array.isArray(msg.schema)
                ? msg.schema
                : null;

            const stepExec = yield* runner
              .runStep({
                runId,
                stepIndex,
                projectId: initialRun.projectId,
                existingThreadId: msg.threadId ?? null,
                title: `${initialRun.title} · ${label}`,
                prompt,
                slot,
                outputSchema,
              })
              .pipe(
                Effect.tap((exec) =>
                  Effect.sync(() => {
                    activeThreadIds.add(exec.threadId);
                  }),
                ),
                Effect.catch((err) =>
                  Effect.succeed<WorkflowStepExecution>({
                    threadId: msg.threadId ?? ("" as ThreadId),
                    text: "",
                    ok: false,
                    error: err.message,
                  }),
                ),
              );

            if (stepExec.threadId) {
              activeThreadIds.delete(stepExec.threadId);
            }

            if (!stepExec.ok) {
              return {
                ok: false as const,
                threadId: stepExec.threadId || null,
                value: null,
                preview: null,
                error: stepExec.error ?? "Step execution failed.",
              };
            }

            let validated = parseAndValidateJsonOutput(stepExec.text, outputSchema);
            let finalText = stepExec.text;
            let activeThread = stepExec.threadId;

            if (!validated.ok && outputSchema !== null && !stoppedByUser && activeThread) {
              const retryPrompt = `Your previous answer did not match the required JSON schema (${validated.error}). Return ONLY valid JSON matching:\n${encodeJson(outputSchema)}`;
              activeThreadIds.add(activeThread);
              const retryExec = yield* runner
                .runStep({
                  runId,
                  stepIndex,
                  projectId: initialRun.projectId,
                  existingThreadId: activeThread,
                  title: `${initialRun.title} · ${label}`,
                  prompt: retryPrompt,
                  slot,
                  outputSchema,
                })
                .pipe(
                  Effect.catch((err) =>
                    Effect.succeed<WorkflowStepExecution>({
                      threadId: activeThread,
                      text: "",
                      ok: false,
                      error: err.message,
                    }),
                  ),
                );
              activeThreadIds.delete(activeThread);
              if (retryExec.ok) {
                finalText = retryExec.text;
                activeThread = retryExec.threadId;
                validated = parseAndValidateJsonOutput(finalText, outputSchema);
              }
            }

            if (!validated.ok) {
              return {
                ok: false as const,
                threadId: activeThread || null,
                value: null,
                preview: previewText(finalText),
                error: validated.error,
              };
            }

            return {
              ok: true as const,
              threadId: activeThread || null,
              value: validated.value,
              preview: previewText(finalText),
              error: null,
            };
          }),
        );

        const completedAt = yield* toIsoNow;
        const stepStatus = stoppedByUser
          ? ("cancelled" as const)
          : result.ok
            ? ("completed" as const)
            : ("failed" as const);

        yield* updateRun(runId, (r) => ({
          ...r,
          updatedAt: completedAt,
          steps: r.steps.map((s) =>
            s.id === stepId
              ? {
                  ...s,
                  threadId: result.threadId,
                  status: stepStatus,
                  completedAt,
                  outputPreview: result.preview,
                  error: result.error,
                }
              : s,
          ),
        }));

        if (!socket.destroyed) {
          socket.write(
            `${encodeJson({
              type: "agent_result",
              reqId: msg.reqId,
              ok: result.ok,
              value: result.value,
              threadId: result.threadId,
              error: result.error,
            })}\n`,
          );
        }
      },
      (effect) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("DynamicWorkflows step failure", { runId, cause }),
          ),
        ),
    );

    const runFork = Effect.runForkWith(yield* Effect.context<never>());

    const runChildAndBridge = Effect.callback<void, DynamicWorkflowError>((resume) => {
      const server = NodeNet.createServer((socket) => {
        socket.on("error", () => {});
        let authenticated = false;
        let buffer = "";
        socket.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          let newline = buffer.indexOf("\n");
          while (newline !== -1) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf("\n");
            if (line === "") continue;
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(line) as Record<string, unknown>;
            } catch {
              continue;
            }
            if (!authenticated) {
              if (parsed.type === "hello" && parsed.token === authToken) {
                authenticated = true;
              } else {
                socket.destroy();
              }
              continue;
            }
            if (parsed.type === "phase" && typeof parsed.name === "string") {
              currentPhase = parsed.name;
              runFork(
                toIsoNow.pipe(
                  Effect.flatMap((at) =>
                    updateRun(runId, (r) => ({ ...r, currentPhase, updatedAt: at })),
                  ),
                ),
              );
            } else if (parsed.type === "log" && typeof parsed.message === "string") {
              const message = parsed.message;
              const phase = typeof parsed.phase === "string" ? parsed.phase : currentPhase;
              runFork(
                toIsoNow.pipe(
                  Effect.flatMap((at) =>
                    updateRun(runId, (r) => ({
                      ...r,
                      updatedAt: at,
                      logs: [...r.logs, { at, phase, message }].slice(-MAX_LOGS_PER_RUN),
                    })),
                  ),
                ),
              );
            } else if (parsed.type === "run_agent" && typeof parsed.reqId === "string") {
              runFork(
                runStepFromPython(
                  socket,
                  parsed as {
                    readonly reqId: string;
                    readonly phase?: string;
                    readonly slot?: string;
                    readonly prompt?: string;
                    readonly schema?: Record<string, Schema.Json> | null;
                    readonly role?: string;
                    readonly threadId?: ThreadId | null;
                  },
                ),
              );
            } else if (parsed.type === "done") {
              reportFromHarness.output = typeof parsed.output === "string" ? parsed.output : null;
              reportFromHarness.error = typeof parsed.error === "string" ? parsed.error : null;
            }
          }
        });
      });
      tcpServer = server;

      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (address === null || typeof address === "string") {
          resume(
            Effect.fail(new DynamicWorkflowError({ message: "Failed to bind workflow IPC port." })),
          );
          return;
        }
        const env: NodeJS.ProcessEnv = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        env.TIANSHU_WF_PORT = String(address.port);
        env.TIANSHU_WF_TOKEN = authToken;
        env.TIANSHU_WF_SCRIPT_PATH = scriptPath;
        env.TIANSHU_WF_ARGS_JSON = JSON.stringify(initialRun.args);
        env.TIANSHU_WF_WORKSPACE = workspaceRoot;

        const proc = NodeChildProcess.spawn(pythonCommand, ["-u", harnessPath], {
          cwd: workspaceRoot || undefined,
          env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        childProc = proc;

        let stdout = "";
        let stderr = "";
        proc.stdout?.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
        });
        proc.stderr?.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });
        proc.on("error", (err) => {
          resume(
            Effect.fail(
              new DynamicWorkflowError({
                message: `Failed to start Python workflow runner (${pythonCommand}): ${err.message}`,
              }),
            ),
          );
        });
        proc.on("close", (code) => {
          const finalOutput =
            reportFromHarness.output ?? (stdout.trim() !== "" ? stdout.trim() : null);
          const finalError =
            reportFromHarness.error ??
            (code !== 0
              ? stderr.trim() || `Workflow script exited with status ${code ?? "unknown"}.`
              : null);
          reportFromHarness.output = finalOutput;
          reportFromHarness.error = finalError;
          if (code === 0 || stoppedByUser) {
            resume(Effect.void);
          } else {
            resume(
              Effect.fail(
                new DynamicWorkflowError({
                  message: finalError ?? `Workflow exited with code ${code ?? "unknown"}.`,
                }),
              ),
            );
          }
        });
      });
    });

    const outcome = yield* Effect.exit(runChildAndBridge).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          activeExecutions.delete(runId);
          if (childProc !== undefined && !childProc.killed) {
            childProc.kill("SIGTERM");
          }
          tcpServer?.close();
        }),
      ),
    );

    const finishedAt = yield* toIsoNow;
    const status = stoppedByUser
      ? ("cancelled" as const)
      : outcome._tag === "Success"
        ? ("completed" as const)
        : ("failed" as const);
    const errorText =
      status === "cancelled"
        ? "Stopped by user."
        : outcome._tag === "Failure"
          ? (reportFromHarness.error ?? "Workflow failed.")
          : null;
    const outputText = reportFromHarness.output;

    const finalRun = yield* updateRun(runId, (r) => ({
      ...r,
      status,
      output: outputText,
      error: errorText,
      updatedAt: finishedAt,
      completedAt: finishedAt,
      steps: r.steps.map((s) =>
        s.status === "running" || s.status === "queued"
          ? {
              ...s,
              status: stoppedByUser ? ("cancelled" as const) : ("failed" as const),
              completedAt: finishedAt,
            }
          : s,
      ),
    }));

    if (finalRun !== undefined) {
      yield* runner
        .wakeParent({
          parentThreadId: finalRun.parentThreadId,
          projectId: finalRun.projectId,
          reportText: formatWorkflowReport(finalRun),
        })
        .pipe(Effect.ignore);
    }
  });

  const launchRun = Effect.fn("DynamicWorkflows.launchRun")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly description: string;
    readonly script: string;
    readonly roles: ReadonlyArray<WorkflowRoleSlot>;
    readonly args: Readonly<Record<string, Schema.Json>>;
    readonly savedWorkflowId: string | null;
    readonly saveAsTemplate: boolean;
    readonly autoApprove: boolean;
  }) {
    if (input.roles.length === 0) {
      return yield* new DynamicWorkflowError({
        message: "At least one role slot is required to start a workflow.",
      });
    }
    const runner = yield* Ref.get(runnerRef);
    if (runner === undefined) {
      return yield* new DynamicWorkflowError({
        message: "Tianshu workflow runner is still starting up. Try again in a moment.",
      });
    }

    let savedWorkflowId = input.savedWorkflowId;
    if (input.saveAsTemplate) {
      const saved = yield* saveWorkflowImpl({
        ...(savedWorkflowId ? { id: savedWorkflowId } : {}),
        title: input.title,
        description: input.description,
        script: input.script,
        roles: input.roles,
        defaultArgs: input.args,
        autoApprove: input.autoApprove,
      });
      savedWorkflowId = saved.id;
    }

    const at = yield* toIsoNow;
    const runId = `wfrun-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const run: DynamicWorkflowRun = {
      id: runId,
      parentThreadId: input.parentThreadId,
      projectId: input.projectId,
      title: input.title,
      description: input.description,
      script: input.script,
      roles: input.roles,
      args: input.args,
      status: "running",
      currentPhase: "main",
      steps: [],
      logs: [],
      output: null,
      error: null,
      createdAt: at,
      updatedAt: at,
      completedAt: null,
      savedWorkflowId,
    };

    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      runs: capRuns([...current.runs, run]),
    }));
    yield* persist;

    yield* Effect.scoped(executeRun(run, runner)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("DynamicWorkflows run failed", {
          runId,
          pretty: Cause.pretty(cause),
        }).pipe(
          Effect.andThen(toIsoNow),
          Effect.flatMap((failedAt) =>
            updateRun(runId, (r) =>
              r.status === "running"
                ? {
                    ...r,
                    status: "failed" as const,
                    error: r.error ?? Cause.pretty(cause),
                    updatedAt: failedAt,
                    completedAt: failedAt,
                  }
                : r,
            ),
          ),
        ),
      ),
      Effect.forkDetach,
    );

    return { runId, savedWorkflowId } satisfies StartDynamicWorkflowResult;
  });

  const propose = Effect.fn("DynamicWorkflows.propose")(function* (
    request: ProposeWorkflowRequest,
  ) {
    const current = yield* SubscriptionRef.get(state);
    const saved = request.savedWorkflowId
      ? current.saved.find((w) => w.id === request.savedWorkflowId)
      : undefined;

    const effectiveTitle = request.title.trim() || saved?.title || "Dynamic workflow";
    const effectiveDescription = request.description || saved?.description || "";
    const effectiveScript = request.script.trim() || saved?.script || "";
    const effectiveRoles = request.roles.length > 0 ? request.roles : (saved?.roles ?? []);
    const effectiveArgs =
      Object.keys(request.args).length > 0 ? request.args : (saved?.defaultArgs ?? {});

    if (effectiveScript === "") {
      return yield* new DynamicWorkflowError({
        message: "Workflow script cannot be empty unless referencing a saved workflow id.",
      });
    }
    if (effectiveRoles.length === 0) {
      return yield* new DynamicWorkflowError({
        message: "Declare at least one role slot for the workflow.",
      });
    }

    if (saved?.autoApprove) {
      const started = yield* launchRun({
        parentThreadId: request.parentThreadId,
        projectId: request.projectId,
        title: effectiveTitle,
        description: effectiveDescription,
        script: effectiveScript,
        roles: effectiveRoles,
        args: effectiveArgs,
        savedWorkflowId: saved.id,
        saveAsTemplate: false,
        autoApprove: true,
      });
      return {
        status: "started" as const,
        runId: started.runId,
        message: `Saved workflow "${saved.title}" has auto-approve enabled and started immediately (runId: ${started.runId}). Wait for its completion report before continuing.`,
      };
    }

    const at = yield* toIsoNow;
    const proposal: WorkflowProposal = {
      id: `wfprop-${NodeCrypto.randomUUID().slice(0, 8)}`,
      parentThreadId: request.parentThreadId,
      projectId: request.projectId,
      proposedBy: request.proposedBy,
      createdAt: at,
      title: effectiveTitle,
      description: effectiveDescription,
      script: effectiveScript,
      roles: effectiveRoles,
      args: effectiveArgs,
      savedWorkflowId: saved?.id ?? request.savedWorkflowId,
    };

    yield* SubscriptionRef.update(state, (snap) => ({
      ...snap,
      proposals: [...snap.proposals, proposal],
    }));
    yield* persist;

    return {
      status: "awaiting_user_confirmation" as const,
      proposalId: proposal.id,
      message: `Not started yet: waiting for the user to review/edit the role slots and confirm workflow proposal "${proposal.title}" (${proposal.id}). Do not re-propose or execute steps manually. End your turn or continue independent work; once confirmed and finished, results will wake this thread.`,
    };
  });

  const respondProposal = Effect.fn("DynamicWorkflows.respondProposal")(function* (
    input: RespondWorkflowProposalInput,
  ) {
    const proposal = yield* SubscriptionRef.modify(state, (current) => {
      const target = current.proposals.find((p) => p.id === input.proposalId);
      if (target === undefined) return [undefined, current] as const;
      return [
        target,
        { ...current, proposals: current.proposals.filter((p) => p.id !== input.proposalId) },
      ] as const;
    });
    if (proposal === undefined) {
      return yield* new DynamicWorkflowError({
        message: "This workflow proposal is no longer waiting.",
      });
    }
    yield* persist;

    if (input.decision === "decline") {
      return { runId: null, savedWorkflowId: null } satisfies RespondWorkflowProposalResult;
    }

    return yield* launchRun({
      parentThreadId: proposal.parentThreadId,
      projectId: proposal.projectId,
      title: input.title ?? proposal.title,
      description: input.description ?? proposal.description,
      script: input.script ?? proposal.script,
      roles: input.roles ?? proposal.roles,
      args: input.args ?? proposal.args,
      savedWorkflowId: proposal.savedWorkflowId,
      saveAsTemplate: input.saveAsTemplate ?? false,
      autoApprove: input.autoApprove ?? false,
    }).pipe(
      Effect.tapError(() =>
        SubscriptionRef.update(state, (current) => ({
          ...current,
          proposals: [...current.proposals, proposal],
        })).pipe(Effect.andThen(persist)),
      ),
    );
  });

  const stop = Effect.fn("DynamicWorkflows.stop")(function* (input: StopDynamicWorkflowInput) {
    const active = activeExecutions.get(input.runId);
    if (active === undefined) {
      return { ok: false } satisfies DynamicWorkflowAckResult;
    }
    yield* active.cancel();
    return { ok: true } satisfies DynamicWorkflowAckResult;
  });

  const deleteWorkflow = Effect.fn("DynamicWorkflows.deleteWorkflow")(function* (
    input: DeleteDynamicWorkflowInput,
  ) {
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      saved: current.saved.filter((w) => w.id !== input.id),
    }));
    yield* persist;
    return { ok: true } satisfies DynamicWorkflowAckResult;
  });

  return DynamicWorkflows.of({
    changes: SubscriptionRef.changes(state),
    getSnapshot: Effect.fn("DynamicWorkflows.getSnapshot")(function* () {
      return yield* SubscriptionRef.get(state);
    }),
    listSaved: Effect.fn("DynamicWorkflows.listSaved")(function* () {
      return (yield* SubscriptionRef.get(state)).saved;
    }),
    getRun: Effect.fn("DynamicWorkflows.getRun")(function* (runId: string) {
      return (yield* SubscriptionRef.get(state)).runs.find((candidate) => candidate.id === runId);
    }),
    propose,
    respondProposal,
    start: Effect.fn("DynamicWorkflows.start")(function* (input: StartDynamicWorkflowInput) {
      return yield* launchRun({
        parentThreadId: input.parentThreadId,
        projectId: input.projectId,
        title: input.title,
        description: input.description,
        script: input.script,
        roles: input.roles,
        args: input.args ?? {},
        savedWorkflowId: input.savedWorkflowId ?? null,
        saveAsTemplate: input.saveAsTemplate ?? false,
        autoApprove: input.autoApprove ?? false,
      });
    }),
    stop,
    saveWorkflow: saveWorkflowImpl,
    deleteWorkflow,
    setRunner: Effect.fn("DynamicWorkflows.setRunner")(function* (runner: DynamicWorkflowRunner) {
      yield* Ref.set(runnerRef, runner);
    }),
  });
});

export const make = makeWith(undefined);

export const fileStore = Effect.fn("DynamicWorkflows.fileStore")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(stateDir, "dynamic-workflows.json");

  const load = fs.readFileString(file).pipe(
    Effect.flatMap((text) => decodeSnapshot(text)),
    Effect.map((raw) => raw as unknown as DynamicWorkflowSnapshot),
    Effect.catch((error) =>
      PlatformError.isPlatformError(error) && error.reason._tag === "NotFound"
        ? Effect.succeed(EMPTY_SNAPSHOT)
        : Effect.logWarning("Could not read dynamic workflows state", error).pipe(
            Effect.as(EMPTY_SNAPSHOT),
          ),
    ),
  );

  const save = Effect.fn("DynamicWorkflows.save")(
    function* (snapshot: DynamicWorkflowSnapshot) {
      const text = encodeJson(snapshot, 2);
      const temp = `${file}.tmp-${NodeCrypto.randomUUID()}`;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(temp, text);
      yield* fs.rename(temp, file);
    },
    Effect.catch((error) => Effect.logWarning("Could not save dynamic workflows state", error)),
  );

  return { load, save } satisfies DynamicWorkflowStore;
});

export const layer = Layer.effect(
  DynamicWorkflows,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* makeWith(yield* fileStore(config.stateDir));
  }),
);
