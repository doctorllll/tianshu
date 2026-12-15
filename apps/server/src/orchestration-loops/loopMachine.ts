/**
 * The plan → execute → review loop as a pure state machine: a loop and an event go in, the next
 * loop and the actions the server must carry out come out. Nothing here touches threads or the
 * disk, so every transition can be tested alone.
 */
import type {
  OrchestrationLoop,
  OrchestrationLoopMode,
  OrchestrationLoopStatus,
  OrchestrationLoopTarget,
} from "@t3tools/contracts";

export type LoopEvent =
  /** A planner run ended. `plan` is its proposed plan, or its last reply when it wrote none. */
  | {
      readonly type: "plan_settled";
      readonly ok: boolean;
      readonly plan: string | null;
      readonly at: string;
    }
  /** The user chose "start" on a ready plan. */
  | { readonly type: "confirm"; readonly at: string }
  /** The executor sub-session reached a terminal state. */
  | { readonly type: "executor_settled"; readonly at: string }
  /** The planner's review run ended. */
  | {
      readonly type: "review_settled";
      readonly ok: boolean;
      readonly text: string;
      readonly at: string;
    }
  | { readonly type: "stop"; readonly at: string };

export type LoopAction =
  | { readonly type: "start_executor"; readonly task: string }
  /** `tag` keeps a second message in the same round from being taken for the first. */
  | { readonly type: "send_feedback"; readonly text: string; readonly tag?: string }
  | { readonly type: "steer_executor"; readonly text: string }
  | { readonly type: "stop_runs" };

export interface LoopStep {
  readonly loop: OrchestrationLoop;
  readonly actions: ReadonlyArray<LoopAction>;
}

const ACTIVE: ReadonlySet<OrchestrationLoopStatus> = new Set([
  "planning",
  "plan_ready",
  "executing",
  "reviewing",
]);

export const isActiveLoop = (loop: Pick<OrchestrationLoop, "status">): boolean =>
  ACTIVE.has(loop.status);

export type Verdict = "pass" | "fail" | "blocked" | "missing";

const VERDICT_LINE =
  /^\W*(?:\*\*|__|`)*\s*VERDICT\s*[:：]\s*(?:\*\*|__|`)*\s*(PASS|FAIL|BLOCKED)\b/i;
/** How many non-empty lines from the top may precede the verdict line. */
const VERDICT_SEARCH_LINES = 6;

/**
 * The reviewer's first lines must say `VERDICT: PASS`, `FAIL` or `BLOCKED`. Anything else is
 * "missing": the loop does not guess a result from prose. `body` is what follows the verdict.
 */
export function parseVerdict(text: string): { verdict: Verdict; body: string } {
  const lines = text.split(/\r?\n/);
  let seen = 0;
  for (let index = 0; index < lines.length && seen < VERDICT_SEARCH_LINES; index += 1) {
    const line = (lines[index] ?? "").trim();
    if (line === "" || /^```\w*$/.test(line)) continue;
    seen += 1;
    const match = VERDICT_LINE.exec(line);
    if (match === null) continue;
    const rest = [
      line.slice(match[0].length).replace(/^[\s*_`:：—-]+/, ""),
      ...lines.slice(index + 1),
    ]
      .join("\n")
      .trim();
    const word = match[1]!.toUpperCase();
    return {
      verdict: word === "PASS" ? "pass" : word === "BLOCKED" ? "blocked" : "fail",
      body: rest,
    };
  }
  return { verdict: "missing", body: text.trim() };
}

/**
 * The executor sub-session's first message. It opens with plain words, because the native apps
 * title a session by its first message.
 */
function executorTask(
  plan: string,
  options?: {
    readonly mode?: OrchestrationLoopMode;
    readonly explorer?: OrchestrationLoopTarget;
  },
): string {
  const advisorGuidance =
    options?.mode === "advisor"
      ? [
          ...(options.explorer === undefined
            ? []
            : [
                `To keep noisy file/log searches out of your main context window, delegate broad codebase or document exploration to a lightweight sub-session using ${options.explorer.providerInstanceId} (${options.explorer.model}) and bring only concise findings back.`,
              ]),
          `If you hit the exact same error or failing verification twice in a row, stop retrying blindly and report the exact error/blocker so the Advisor can diagnose and unblock it.`,
        ]
      : [];
  return [
    `Carry out this plan in the current checkout.`,
    ``,
    `<plan>`,
    plan.trim(),
    `</plan>`,
    ``,
    `<tianshu_loop role="executor">`,
    `The whole plan is yours, including any groundwork it mentions: gathering or organising materials, creating folders and files, setting up tools. Nobody has done any of it for you; the ${options?.mode === "advisor" ? "advisor" : "planner"} only plans and reviews. If something blocks you (no access, missing files or information), say so at the start of your reply instead of guessing.`,
    ...advisorGuidance,
    `When you finish, reply with what you changed, the files you touched and how you verified it. A reviewer checks your work afterwards and may send you back with findings.`,
    `</tianshu_loop>`,
  ].join("\n");
}

/**
 * Added to the planner's prompt while it writes the plan. Every step, groundwork included,
 * belongs to the executor: the planner never acts, so the plan must not leave it any step.
 */
export function plannerInstruction(confirmPlan: boolean, mode?: OrchestrationLoopMode): string {
  return [
    `<tianshu_loop role="planner">`,
    mode === "advisor"
      ? `This thread is an advisor-backed orchestration loop. You act as the Advisor: write a concise execution brief and guardrails (goal, hard constraints, files not to touch, and acceptance checks) without micromanaging routine implementation details. A separate Builder agent carries out the work, and you will review its final diff/output or advise if it gets stuck.`
      : `This thread is an orchestration loop. You only plan, and later review. A separate executor agent carries out the whole plan, including every preparatory step: gathering and organising materials, creating folders and files, setting tools up, running commands. Do none of it yourself and give no step to yourself.`,
    confirmPlan
      ? `The user confirms your plan before the executor starts.`
      : `The executor starts by itself as soon as your plan is ready; the user has nothing to press.`,
    `Write the plan so the executor can work from it alone: the goal, every step in order (groundwork first), the absolute paths it needs, what it must not touch, and how its result will be checked. You may read files and look things up without changing anything, so the plan is exact.`,
    `</tianshu_loop>`,
  ].join("\n");
}

/**
 * The plan a finished planner run hands over, or null while the planner is still going. A run that
 * a background task woke is the planner carrying on, so only a real plan settles it, never a
 * passing remark; a run the user started may fall back to the planner's last reply.
 */
export function planOfRun(run: {
  readonly wake: boolean;
  readonly proposed: string | null;
  readonly kept: string | null;
  readonly reply: string | null;
}): string | null {
  return run.proposed ?? run.kept ?? (run.wake ? null : run.reply);
}

/** What goes back to the executor after a failed review. */
function executorFeedback(input: {
  readonly round: number;
  readonly maxRounds: number;
  readonly findings: string;
}): string {
  return [
    `<tianshu_loop role="executor" round="${input.round}" max="${input.maxRounds}">`,
    `The reviewer checked your work and found problems. Fix them, then reply as before with what you changed and how you verified it.`,
    `</tianshu_loop>`,
    ``,
    `<findings>`,
    input.findings.trim(),
    `</findings>`,
  ].join("\n");
}

/** What goes to the executor when the user says the blocker is fixed. */
function executorResume(input: Pick<OrchestrationLoop, "round" | "maxRounds">): string {
  return [
    `<tianshu_loop role="executor" round="${input.round}" max="${input.maxRounds}">`,
    `The blocker is fixed (access, files or information). Carry on with the plan from where you stopped, then reply as before with what you changed and how you verified it.`,
    `</tianshu_loop>`,
  ].join("\n");
}

/** Added to the planner's wake-up message after the executor finished, so it reviews. */
export function reviewInstruction(
  loop: Pick<OrchestrationLoop, "round" | "maxRounds" | "mode">,
): string {
  const last = loop.round >= loop.maxRounds;
  return [
    `<tianshu_loop role="reviewer" round="${loop.round}" max="${loop.maxRounds}">`,
    loop.mode === "advisor"
      ? `The Builder sub-session above carried out your brief. Perform an independent audit without changing files yourself: inspect the real files, git diff, and run read-only checks/tests. If the Builder hit repeated failures, diagnose the root cause concisely with exact next steps. Then begin your reply with exactly one line: \`VERDICT: PASS\`, \`VERDICT: FAIL\` or \`VERDICT: BLOCKED\`.`
      : `The sub-session above carried out your plan. Check its work yourself and change nothing: read the files and the diff, and run read-only commands and tests. Then begin your reply with exactly one line: \`VERDICT: PASS\`, \`VERDICT: FAIL\` or \`VERDICT: BLOCKED\`.`,
    `- PASS: only when the plan's goal is really met. Continue below that line with the final report for the user: what was done, what changed, how you verified it, and anything left open.`,
    `- FAIL: the executor did work but it is wrong or incomplete in ways it can fix. Continue below that line with the specific findings, most important first. Your reply goes straight back to the executor.`,
    `- BLOCKED: the executor could not do the work, or did none of it, because of something it cannot fix itself (no access to a folder or tool, missing files or information, a sandbox or permission limit). Sending it back would change nothing. Continue below that line with what is blocking it and what the user must provide or change. Never answer PASS for work that was not done.`,
    last
      ? `This is the last round: the executor will not be sent back again. On FAIL, write the final report for the user instead, including what is still wrong.`
      : `If the goal is met, prefer PASS over asking for polish.`,
    `</tianshu_loop>`,
  ].join("\n");
}

const REVIEW_BLOCK = /<tianshu_loop role="reviewer"[^>]*>[\s\S]*?<\/tianshu_loop>/;

/** The review instruction inside a wake message's command text, if the thread is in a loop. */
export function reviewBlockIn(text: string): string | undefined {
  return REVIEW_BLOCK.exec(text)?.[0];
}

const NOTES = {
  planFailed: "The planner's last run did not finish with a plan. Send your message again.",
  reviewFailed: "The planner's review run did not finish, so there is no verdict.",
  verdictMissing:
    "The review did not start with VERDICT: PASS, FAIL or BLOCKED, so the loop stopped.",
  exhausted: "The review still failed in the last round.",
  blocked:
    "The executor could not do the work. Fix what blocks it (access, files or information), then continue with the same executor.",
} as const;

function touch(
  loop: OrchestrationLoop,
  at: string,
  patch: Partial<Omit<OrchestrationLoop, "id" | "threadId" | "createdAt">>,
): OrchestrationLoop {
  return { ...loop, ...patch, updatedAt: at };
}

function startExecutor(loop: OrchestrationLoop, plan: string, at: string): LoopStep {
  return {
    loop: touch(loop, at, { status: "executing", round: 1, plan, note: null }),
    actions: [
      {
        type: "start_executor",
        task: executorTask(plan, {
          ...(loop.mode === undefined ? {} : { mode: loop.mode }),
          ...(loop.explorer === undefined ? {} : { explorer: loop.explorer }),
        }),
      },
    ],
  };
}

/** Starts execution directly from a pre-approved plan, skipping the planning stage. */
export function startWithPlan(loop: OrchestrationLoop, plan: string, at: string): LoopStep {
  return startExecutor(loop, plan, at);
}

/** A blocked loop is not active, but the user can say the blocker is fixed: same executor, same round. */
function resume(loop: OrchestrationLoop, at: string): LoopStep {
  if (loop.childThreadId === null || loop.plan === null) return { loop, actions: [] };
  return {
    loop: touch(loop, at, { status: "executing", note: null }),
    actions: [
      {
        type: "send_feedback",
        text: executorResume(loop),
        tag: `resume-${loop.verdicts.length}`,
      },
    ],
  };
}

export function step(loop: OrchestrationLoop, event: LoopEvent): LoopStep {
  const same: LoopStep = { loop, actions: [] };
  if (event.type === "confirm" && loop.status === "blocked") return resume(loop, event.at);
  if (!isActiveLoop(loop)) return same;
  switch (event.type) {
    case "stop":
      return {
        loop: touch(loop, event.at, { status: "stopped", note: null }),
        actions: [{ type: "stop_runs" }],
      };
    case "plan_settled": {
      if (loop.status !== "planning" && loop.status !== "plan_ready") return same;
      const plan = event.plan?.trim() ?? "";
      if (!event.ok || plan === "") {
        return {
          loop: touch(loop, event.at, { status: "planning", note: NOTES.planFailed }),
          actions: [],
        };
      }
      if (loop.confirmPlan) {
        return {
          loop: touch(loop, event.at, { status: "plan_ready", plan, note: null }),
          actions: [],
        };
      }
      return startExecutor(loop, plan, event.at);
    }
    case "confirm": {
      if (loop.status !== "plan_ready" || loop.plan === null || loop.plan.trim() === "")
        return same;
      return startExecutor(loop, loop.plan, event.at);
    }
    case "executor_settled":
      if (loop.status !== "executing") return same;
      return { loop: touch(loop, event.at, { status: "reviewing" }), actions: [] };
    case "review_settled": {
      if (loop.status !== "reviewing") return same;
      if (!event.ok) {
        return {
          loop: touch(loop, event.at, { status: "failed", note: NOTES.reviewFailed }),
          actions: [],
        };
      }
      const { verdict, body } = parseVerdict(event.text);
      const verdicts = [...loop.verdicts, { round: loop.round, verdict, at: event.at }];
      if (verdict === "missing") {
        return {
          loop: touch(loop, event.at, { status: "failed", verdicts, note: NOTES.verdictMissing }),
          actions: [],
        };
      }
      if (verdict === "pass") {
        return {
          loop: touch(loop, event.at, { status: "passed", verdicts, note: null }),
          actions: [],
        };
      }
      if (verdict === "blocked") {
        return {
          loop: touch(loop, event.at, { status: "blocked", verdicts, note: NOTES.blocked }),
          actions: [],
        };
      }
      if (loop.round >= loop.maxRounds) {
        return {
          loop: touch(loop, event.at, { status: "exhausted", verdicts, note: NOTES.exhausted }),
          actions: [],
        };
      }
      const round = loop.round + 1;
      return {
        loop: touch(loop, event.at, { status: "executing", round, verdicts, note: null }),
        actions: [
          {
            type: "send_feedback",
            text: executorFeedback({
              round,
              maxRounds: loop.maxRounds,
              findings: body === "" ? event.text : body,
            }),
          },
        ],
      };
    }
  }
}
