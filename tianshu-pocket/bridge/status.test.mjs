import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeHttp from "node:http";
import * as NodeEvents from "node:events";
import { readStatus, summarizeShell } from "./status.mjs";

const updatedAt = "2026-12-25T00:00:00.000Z";
const row = (id, status = "completed", fields = {}) => ({
  id,
  title: "测试对话",
  projectId: "proj",
  modelSelection: { model: "demo", instanceId: "bot" },
  updatedAt,
  status,
  ...fields,
});
const shell = (...threads) => ({
  projects: [{ id: "proj", title: "测试项目", workspaceRoot: "/private/project" }],
  threads,
});
const single = (fields) => summarizeShell(shell(row("id", "completed", fields)), "env").threads[0];

NodeTest.test("explicit success only, not idle/stopped/failed or an old completed turn", () => {
  for (const [status, expected] of Object.entries({
    preparing: "running",
    starting: "running",
    running: "running",
    queued: "queued",
    waiting: "running",
    idle: "idle",
    ready: "idle",
    unknown: "idle",
    completed: "completed",
    failed: "failed",
    interrupted: "stopped",
    rolled_back: "stopped",
    cancelled: "stopped",
  }))
    NodeAssert.equal(single({ status }).phase, expected);
  NodeAssert.equal(single({ latestRunStopRequested: true }).phase, "stopped");
  NodeAssert.equal(single({ activityRunStatus: "running" }).phase, "running");
  NodeAssert.equal(single({ status: "failed", lastErrorClass: "usage_limit" }).summary, "额度受限");
  NodeAssert.equal(
    single({ interactionMode: "plan", hasActionableProposedPlan: true }).phase,
    "input",
  );
});
NodeTest.test("background command and monitor do not hold unless awaited or wake tracked", () => {
  for (const [kind, awaited, latestRunBackgroundWake, expected] of [
    ["command", false, false, "completed"],
    ["command", true, false, "running"],
    ["background_task", false, false, "running"],
    ["subagent", false, false, "running"],
    ["monitor", false, true, "running"],
    ["monitor", false, false, "completed"],
  ])
    NodeAssert.equal(
      single({ pendingBackgroundTasks: [{ kind, awaited }], latestRunBackgroundWake }).phase,
      expected,
    );
  NodeAssert.equal(
    single({
      latestRunBackgroundWake: true,
      pendingBackgroundTasks: [{ kind: "monitor", taskId: "pull-request-watch:1" }],
    }).phase,
    "completed",
  );
});
NodeTest.test("request states take priority, auth refresh is not approval", () => {
  for (const [kind, expected] of [
    ["command", "approval"],
    ["permission", "approval"],
    ["user_input", "input"],
    ["auth_refresh", "running"],
  ])
    NodeAssert.equal(
      single({ status: "running", pendingRuntimeRequest: { kind } }).phase,
      expected,
    );
});
NodeTest.test(
  "nested user-only waits surface on top level and live children prevent false success",
  () => {
    const child = (id, parentThreadId, props) =>
      row(id, "running", {
        lineage: { relationshipToParent: "subagent", parentThreadId },
        activityRunStatus: "running",
        ...props,
      });
    const first = row("main");
    const agent = child("agent", "main", {});
    const check = (props) =>
      summarizeShell(shell(first, agent, child("nested", "agent", props)), "env").threads;
    NodeAssert.equal(check({}).length, 1);
    NodeAssert.equal(check({ pendingRuntimeRequest: { kind: "command" } })[0].phase, "approval");
    NodeAssert.equal(
      check({ pendingRuntimeRequest: { kind: "user_input", userOnly: true } })[0].phase,
      "input",
    );
    NodeAssert.equal(check({ pendingRuntimeRequest: { kind: "user_input" } })[0].phase, "running");
    NodeAssert.equal(
      check({ pendingRuntimeRequest: { kind: "command" }, creationSource: "provider" })[0].phase,
      "running",
    );
    NodeAssert.equal(
      check({ updatedAt: "2026-12-25T01:00:00Z" })[0].updatedAt,
      "2026-12-25T01:00:00.000Z",
    );
    NodeAssert.equal(
      summarizeShell(shell(child("a", "b"), child("b", "a")), "env").threads.length,
      0,
    );
  },
);
NodeTest.test(
  "member rows marked, archived/removed/side-chat rows hidden, no paths or messages exported",
  () => {
    const s = shell(
      row("thread:room:xyz:0", "completed", {
        latestVisibleMessage: { text: "sensitive" },
        latestRunId: "r",
      }),
      row("del", "running", { deletedAt: updatedAt }),
      row("arc", "running", { archivedAt: updatedAt }),
      row("side", "running", { lineage: { sideChat: true } }),
      row("old-project", "running", { projectId: "archived" }),
    );
    s.projects.push({ id: "archived", archivedAt: updatedAt });
    const result = summarizeShell(s, "env");
    NodeAssert.deepEqual(result, {
      environmentId: "env",
      projects: [{ id: "proj", title: "测试项目" }],
      threads: [
        {
          id: "thread:room:xyz:0",
          projectId: "proj",
          title: "测试对话",
          agent: "bot",
          model: "demo",
          runId: "r",
          updatedAt,
          phase: "completed",
          summary: "协作室成员",
          groupKind: "room",
        },
      ],
    });
    NodeAssert.throws(() => summarizeShell({}, "env"), { status: 502 });
  },
);
NodeTest.test(
  "refuses missing cookies, newline injection, URL credentials and remote origins",
  async () => {
    for (const [origin, cookie, status] of [
      ["http://127.0.0.1:3773", "", 401],
      ["http://127.0.0.1:3773", "s=x\r\nOther:x", 401],
      ["http://example.org", "s=abc", 400],
      ["http://u:v@127.0.0.1", "s=abc", 400],
    ]) {
      await NodeAssert.rejects(readStatus(origin, cookie), { status });
    }
  },
);
NodeTest.test(
  "local fixture validates protocol and scope failures, without forwarding cookies to descriptor or redirects",
  async (t) => {
    const seen = [];
    let code = 200;
    const server = NodeHttp.createServer((req, res) => {
      seen.push(req.url);
      if (req.url === "/.well-known/t3/environment") {
        NodeAssert.equal(req.headers.cookie, undefined);
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ environmentId: "env" }));
      } else if (req.url === "/api/orchestration/shell?omitIdleSubagents=1") {
        NodeAssert.equal(req.headers["x-t3-orchestration-protocol"], "2");
        NodeAssert.equal(req.headers.cookie, "session=fixture");
        res
          .writeHead(code, {
            "Content-Type": "application/json; charset=utf-8",
            location: "/never-follow",
          })
          .end(JSON.stringify(shell(row("real"))));
      } else res.writeHead(404).end();
    });
    server.listen(0, "127.0.0.1");
    await NodeEvents.once(server, "listening");
    t.after(() => server.close());
    const origin = "http://127.0.0.1:" + server.address().port;
    const result = await readStatus(origin, "session=fixture");
    NodeAssert.equal(result.environmentId, "env");
    NodeAssert.equal(result.threads[0].id, "real");
    for (code of [401, 403, 302])
      await NodeAssert.rejects(readStatus(origin, "session=fixture"), {
        status: code === 302 ? 502 : code,
      });
    NodeAssert.ok(!seen.includes("/never-follow"));
  },
);
NodeTest.test(
  "local fixture forwards Bearer credentials without cookie or descriptor leakage",
  async (t) => {
    const server = NodeHttp.createServer((req, res) => {
      if (req.url === "/.well-known/t3/environment") {
        NodeAssert.equal(req.headers.authorization, undefined);
        NodeAssert.equal(req.headers.cookie, undefined);
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ environmentId: "env" }));
      } else if (req.url === "/api/orchestration/shell?omitIdleSubagents=1") {
        NodeAssert.equal(req.headers.authorization, "Bearer permanent-fixture");
        NodeAssert.equal(req.headers.cookie, undefined);
        res
          .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify(shell(row("real"))));
      } else res.writeHead(404).end();
    });
    server.listen(0, "127.0.0.1");
    await NodeEvents.once(server, "listening");
    t.after(() => server.close());
    const origin = "http://127.0.0.1:" + server.address().port;
    const result = await readStatus(origin, "Bearer permanent-fixture");
    NodeAssert.equal(result.environmentId, "env");
    NodeAssert.equal(result.threads[0].id, "real");
  },
);

const room = (changes = {}) => ({
  id: "room-alpha",
  projectId: "proj",
  title: "文稿协作",
  status: "idle",
  active: null,
  activeTurns: [],
  queue: [],
  members: [{ threadId: "thread:room:room-alpha:1" }, { threadId: "linked-original" }],
  messages: [
    { seq: 1, author: "user", text: "private body" },
    { seq: 2, author: "member", text: "private reply" },
  ],
  updatedAt,
  ...changes,
});
const grouped = (changes = {}, member = {}) =>
  summarizeShell(
    shell(
      row("thread:room:room-alpha:1", "completed", { title: "private name" }),
      row("linked-original", "completed", member),
      row("plain"),
    ),
    "env",
    [room(changes)],
  ).threads;

NodeTest.test(
  "an attached conversation and a generated room member form one deep link, with no transcript",
  () => {
    const threads = grouped({}, { updatedAt: "2026-12-25T00:00:02Z" });
    NodeAssert.deepEqual(
      threads.map((t) => t.id),
      ["room:room-alpha", "plain"],
    );
    const group = threads[0];
    NodeAssert.equal(group.roomId, "room-alpha");
    NodeAssert.equal(group.groupKind, "room");
    NodeAssert.equal(group.title, "文稿协作");
    NodeAssert.equal(group.memberCount, 2);
    NodeAssert.equal(group.artifactThreadId, "linked-original");
    NodeAssert.equal(group.phase, "completed");
    NodeAssert.equal(group.runId, "run:thread:room%3Aroom-alpha:ordinal:1");
    NodeAssert.ok(!JSON.stringify(group).includes("private"));
    NodeAssert.deepEqual(
      grouped({ archivedAt: updatedAt }).map((t) => t.id),
      ["plain"],
    );
    NodeAssert.deepEqual(
      grouped({ deletedAt: updatedAt }).map((t) => t.id),
      ["plain"],
    );
    const noAccess = summarizeShell(shell(row("plain")), "env", [
      room(),
      room({ id: "..", title: "private" }),
    ]);
    NodeAssert.deepEqual(
      noAccess.threads.map((t) => t.id),
      ["plain"],
    );
  },
);

NodeTest.test("room completion waits for all parallel turns, queued handoffs and attention", () => {
  const phase = (changes, member) => grouped(changes, member).find((t) => t.roomId).phase;
  for (const changes of [
    { status: "running" },
    { queue: ["writer"] },
    { activeTurns: [{ member: "writer" }] },
    { active: { member: "writer" } },
  ])
    NodeAssert.equal(phase(changes), "running");
  NodeAssert.equal(phase({}, { pendingRuntimeRequest: { kind: "command" } }), "approval");
  NodeAssert.equal(
    phase({ status: "running" }, { pendingRuntimeRequest: { kind: "user_input" } }),
    "input",
  );
  NodeAssert.equal(phase({}, { activityRunStatus: "running" }), "running");
  NodeAssert.equal(phase({ messages: [] }), "idle");
  NodeAssert.equal(phase({ messages: [{ seq: 1, author: "user" }] }), "idle");
  for (const [code, result] of [
    ["stopped", "stopped"],
    ["turn_failed", "failed"],
    ["not_started", "failed"],
    ["hop_limit", "input"],
  ]) {
    const messages = [
      { seq: 1, author: "user" },
      { seq: 2, author: "note", note: { code, detail: "sensitive" } },
    ];
    NodeAssert.equal(phase({ messages }), result);
    if (result === "failed") {
      messages.push({ seq: 3, author: "member" });
      NodeAssert.equal(phase({ messages }), "failed");
      messages.push({ seq: 4, author: "user" }, { seq: 5, author: "member" });
      NodeAssert.equal(phase({ messages }), "completed");
    }
  }
});

NodeTest.test(
  "a missing room catalog safely groups reserved IDs and never infers success from members",
  () => {
    const result = summarizeShell(
      shell(
        row("thread:room:room-z:1"),
        row("thread:room:room-z:adding"),
        row("thread:room:room-z:2"),
      ),
      "env",
    );
    NodeAssert.equal(result.threads.length, 1);
    NodeAssert.equal(result.threads[0].id, "room:room-z");
    NodeAssert.equal(result.threads[0].phase, "idle");
    NodeAssert.equal(result.threads[0].runId, "");
  },
);
NodeTest.test("scratch identity follows the configured root, not a user project title", () => {
  const summary = summarizeShell(
    {
      projects: [
        { id: "a", title: "No project", workspaceRoot: "/example/sample" },
        { id: "b", title: "Temporary", workspaceRoot: "/example/scratch" },
      ],
      threads: [],
    },
    "env",
    null,
    ["/example/scratch"],
  );
  NodeAssert.deepEqual(summary.projects, [
    { id: "a", title: "No project" },
    { id: "b", title: "Temporary", scratch: true },
  ]);
  NodeAssert.equal(JSON.stringify(summary).includes("/example/"), false);
});
