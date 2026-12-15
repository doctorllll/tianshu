import type { OrchestrationLoop } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  isActiveLoop,
  parseVerdict,
  planOfRun,
  plannerInstruction,
  reviewBlockIn,
  reviewInstruction,
  startWithPlan,
  step,
} from "./loopMachine.ts";

const target = { providerInstanceId: "claudeAgent", model: "m", options: [] } as never;
const AT = "2026-11-30T00:00:00.000Z";

const loop = (patch: Partial<OrchestrationLoop> = {}): OrchestrationLoop => ({
  id: "loop-1",
  threadId: "thread-1" as never,
  planner: target,
  executor: target,
  maxRounds: 3,
  confirmPlan: true,
  status: "planning",
  round: 0,
  plan: null,
  childThreadId: null,
  taskId: null,
  verdicts: [],
  note: null,
  createdAt: AT,
  updatedAt: AT,
  ...patch,
});

describe("parseVerdict", () => {
  it("reads the verdict line and keeps what follows", () => {
    expect(parseVerdict("VERDICT: PASS\nAll done.\nTested.")).toEqual({
      verdict: "pass",
      body: "All done.\nTested.",
    });
    expect(parseVerdict("verdict: fail — no tests\n- add a test")).toEqual({
      verdict: "fail",
      body: "no tests\n- add a test",
    });
  });

  it("tolerates markdown around the line and a code fence above it", () => {
    expect(parseVerdict("**VERDICT: FAIL**\nfix x").verdict).toBe("fail");
    expect(parseVerdict("```\nVERDICT: PASS\n```").verdict).toBe("pass");
    expect(parseVerdict("\n\n**VERDICT:** PASS\nok").verdict).toBe("pass");
  });

  it("reads BLOCKED as its own verdict, not as a pass", () => {
    expect(parseVerdict("VERDICT: BLOCKED\nno access to the case folder")).toEqual({
      verdict: "blocked",
      body: "no access to the case folder",
    });
    expect(parseVerdict("**VERDICT: BLOCKED**").verdict).toBe("blocked");
  });

  it("does not guess when the line is missing or too deep", () => {
    expect(parseVerdict("Looks good to me").verdict).toBe("missing");
    expect(parseVerdict("a\nb\nc\nd\ne\nf\nVERDICT: PASS").verdict).toBe("missing");
    expect(parseVerdict("the VERDICT: PASS is later in a sentence").verdict).toBe("missing");
  });
});

describe("loop steps", () => {
  it("holds a finished plan for the user and lets them revise it", () => {
    const ready = step(loop(), { type: "plan_settled", ok: true, plan: "Plan A", at: AT });
    expect(ready.loop.status).toBe("plan_ready");
    expect(ready.loop.plan).toBe("Plan A");
    expect(ready.actions).toEqual([]);
    const revised = step(ready.loop, { type: "plan_settled", ok: true, plan: "Plan B", at: AT });
    expect(revised.loop.status).toBe("plan_ready");
    expect(revised.loop.plan).toBe("Plan B");
  });

  it("starts the executor only after the user confirms", () => {
    const ready = loop({ status: "plan_ready", plan: "Plan A" });
    const started = step(ready, { type: "confirm", at: AT });
    expect(started.loop).toMatchObject({ status: "executing", round: 1 });
    expect(started.actions).toHaveLength(1);
    expect(started.actions[0]).toMatchObject({ type: "start_executor" });
    expect(step(loop(), { type: "confirm", at: AT }).actions).toEqual([]);
  });

  it("gives the executor the whole plan, groundwork included, and nothing from the planner", () => {
    const started = step(loop({ status: "plan_ready", plan: "Plan A" }), {
      type: "confirm",
      at: AT,
    });
    const task = (started.actions[0] as { task: string }).task;
    expect(task).toContain("<plan>\nPlan A\n</plan>");
    expect(task).toContain("The whole plan is yours, including any groundwork");
    expect(task).toContain("the planner only plans and reviews");
    expect(task).not.toContain("parent_plan");
  });

  it("starts at once when the plan needs no confirmation", () => {
    const result = step(loop({ confirmPlan: false }), {
      type: "plan_settled",
      ok: true,
      plan: "Plan A",
      at: AT,
    });
    expect(result.loop.status).toBe("executing");
    expect(result.actions[0]).toMatchObject({ type: "start_executor" });
  });

  it("stays in planning when the planner run failed or wrote nothing", () => {
    const failed = step(loop(), { type: "plan_settled", ok: false, plan: null, at: AT });
    expect(failed.loop.status).toBe("planning");
    expect(failed.loop.note).not.toBeNull();
    const empty = step(loop(), { type: "plan_settled", ok: true, plan: "  ", at: AT });
    expect(empty.loop.status).toBe("planning");
  });

  it("sends a failed review back to the same executor until the rounds run out", () => {
    let current = loop({ status: "executing", round: 1, maxRounds: 2 });
    current = step(current, { type: "executor_settled", at: AT }).loop;
    expect(current.status).toBe("reviewing");
    const back = step(current, {
      type: "review_settled",
      ok: true,
      text: "VERDICT: FAIL\nfix a",
      at: AT,
    });
    expect(back.loop).toMatchObject({ status: "executing", round: 2 });
    expect(back.actions[0]).toMatchObject({ type: "send_feedback" });
    expect((back.actions[0] as { text: string }).text).toContain("fix a");
    const again = step(step(back.loop, { type: "executor_settled", at: AT }).loop, {
      type: "review_settled",
      ok: true,
      text: "VERDICT: FAIL\nstill wrong",
      at: AT,
    });
    expect(again.loop.status).toBe("exhausted");
    expect(again.loop.verdicts.map((entry) => entry.verdict)).toEqual(["fail", "fail"]);
    expect(again.actions).toEqual([]);
  });

  it("stops on BLOCKED without sending the executor back, and the next loop may start", () => {
    const reviewing = loop({ status: "reviewing", round: 1 });
    const blocked = step(reviewing, {
      type: "review_settled",
      ok: true,
      text: "VERDICT: BLOCKED\nthe executor had no access to the case folder",
      at: AT,
    });
    expect(blocked.loop.status).toBe("blocked");
    expect(blocked.loop.verdicts.map((entry) => entry.verdict)).toEqual(["blocked"]);
    expect(blocked.loop.note).toContain("could not do the work");
    expect(blocked.actions).toEqual([]);
    expect(isActiveLoop(blocked.loop)).toBe(false);
  });

  it("sends the same executor back in when the user continues a blocked loop", () => {
    const blocked = loop({
      status: "blocked",
      round: 2,
      plan: "Plan A",
      childThreadId: "child-1" as never,
      taskId: "task-1",
      verdicts: [{ round: 2, verdict: "blocked", at: AT }],
      note: "no access",
    });
    const result = step(blocked, { type: "confirm", at: AT });
    expect(result.loop).toMatchObject({ status: "executing", round: 2, note: null });
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({ type: "send_feedback", tag: "resume-1" });
    expect((result.actions[0] as { text: string }).text).toContain("The blocker is fixed");
  });

  it("only continues a blocked loop that has an executor to send back in", () => {
    expect(step(loop({ status: "blocked", plan: "Plan A" }), { type: "confirm", at: AT })).toEqual({
      loop: loop({ status: "blocked", plan: "Plan A" }),
      actions: [],
    });
    const passed = loop({ status: "passed", plan: "Plan A", childThreadId: "child-1" as never });
    expect(step(passed, { type: "confirm", at: AT }).actions).toEqual([]);
  });

  it("ends on PASS, and on a review without a verdict or a failed review run", () => {
    const reviewing = loop({ status: "reviewing", round: 1 });
    expect(
      step(reviewing, { type: "review_settled", ok: true, text: "VERDICT: PASS\nok", at: AT }).loop
        .status,
    ).toBe("passed");
    expect(
      step(reviewing, { type: "review_settled", ok: true, text: "fine I guess", at: AT }).loop
        .status,
    ).toBe("failed");
    expect(
      step(reviewing, { type: "review_settled", ok: false, text: "", at: AT }).loop.status,
    ).toBe("failed");
  });

  it("stops from any active state and ignores events once it ended", () => {
    for (const status of ["planning", "plan_ready", "executing", "reviewing"] as const) {
      const stopped = step(loop({ status }), { type: "stop", at: AT });
      expect(stopped.loop.status).toBe("stopped");
      expect(stopped.actions).toEqual([{ type: "stop_runs" }]);
    }
    const done = loop({ status: "passed" });
    expect(isActiveLoop(done)).toBe(false);
    expect(step(done, { type: "stop", at: AT }).loop).toBe(done);
    expect(step(done, { type: "confirm", at: AT }).actions).toEqual([]);
  });

  it("tells the reviewer that work not done is BLOCKED, never PASS", () => {
    const text = reviewInstruction({ round: 1, maxRounds: 3 });
    expect(text).toContain("VERDICT: BLOCKED");
    expect(text).toContain("Never answer PASS for work that was not done");
  });

  it("tells the reviewer when this is the last round", () => {
    expect(reviewInstruction({ round: 3, maxRounds: 3 })).toContain("last round");
    expect(reviewInstruction({ round: 1, maxRounds: 3 })).not.toContain("last round");
  });
});

describe("plannerInstruction", () => {
  it("keeps every step, preparation included, off the planner", () => {
    const text = plannerInstruction(false);
    expect(text).toContain('<tianshu_loop role="planner">');
    expect(text).toContain("You only plan, and later review");
    expect(text).toContain("including every preparatory step");
    expect(text).toContain("give no step to yourself");
    expect(text).toContain("groundwork first");
  });

  it("says whether the user confirms the plan or the executor starts by itself", () => {
    expect(plannerInstruction(true)).toContain("The user confirms your plan");
    expect(plannerInstruction(true)).not.toContain("starts by itself");
    expect(plannerInstruction(false)).toContain("starts by itself");
    expect(plannerInstruction(false)).not.toContain("The user confirms");
  });
});

describe("planOfRun", () => {
  const run = { wake: false, proposed: null, kept: null, reply: null };

  it("prefers the proposed plan, then the kept one, then the last reply", () => {
    expect(planOfRun({ ...run, proposed: "P", kept: "K", reply: "R" })).toBe("P");
    expect(planOfRun({ ...run, kept: "K", reply: "R" })).toBe("K");
    expect(planOfRun({ ...run, reply: "R" })).toBe("R");
  });

  it("does not take a passing remark from a woken planner as the plan", () => {
    const wake = { ...run, wake: true };
    expect(planOfRun({ ...wake, reply: "Plan points ready, writing the plan file." })).toBeNull();
    expect(planOfRun({ ...wake, kept: "K", reply: "R" })).toBe("K");
    expect(planOfRun({ ...wake, proposed: "P" })).toBe("P");
  });
});

describe("reviewBlockIn", () => {
  it("finds the review instruction in a wake message and nothing in a plain one", () => {
    const block = reviewInstruction({ round: 2, maxRounds: 3 });
    expect(reviewBlockIn(`Delegated task done.\n\n${block}\n\ntrailing`)).toBe(block);
    expect(reviewBlockIn("Delegated task done.")).toBeUndefined();
  });
});

describe("advisor mode and startWithPlan", () => {
  it("frames planner/reviewer as Advisor and includes explorer and stuck-escalation guidance for Builder", () => {
    const advisorPlan = plannerInstruction(false, "advisor");
    expect(advisorPlan).toContain("advisor-backed orchestration loop");
    expect(advisorPlan).toContain("Advisor");

    const advisorLoop = loop({
      mode: "advisor",
      explorer: { providerInstanceId: "claudeAgent" as never, model: "haiku", options: [] },
    });
    const started = startWithPlan(advisorLoop, "1. Implement X", AT);
    expect(started.loop.status).toBe("executing");
    expect(started.loop.round).toBe(1);
    expect(started.loop.plan).toBe("1. Implement X");
    expect(started.actions).toHaveLength(1);
    if (started.actions[0]?.type === "start_executor") {
      expect(started.actions[0].task).toContain("haiku");
      expect(started.actions[0].task).toContain("twice in a row");
    }

    const review = reviewInstruction({ round: 1, maxRounds: 3, mode: "advisor" });
    expect(review).toContain("independent audit");
  });
});
