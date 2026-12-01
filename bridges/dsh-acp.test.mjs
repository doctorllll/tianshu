/**
 * dsh-acp against a fake App (test/fake-dsh-app.mjs): a link that drops under a running turn.
 * Run with: node --test bridges/dsh-acp.test.mjs
 *
 * The fake runs as a process whose command line holds `<App>/Contents/MacOS/`, which is how the bridge tells
 * that the App is running and whether it is the same process as before.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = process.env.DSH_ACP_BRIDGE || path.join(HERE, "dsh-acp.mjs"); // override: run the tests against another build
const FAKE = path.join(HERE, "test", "fake-dsh-app.mjs");

let home;
let appDir;
const procs = [];

const until = async (test, what, ms = 8_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (await test()) return;
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** Start a fake App; its launch line goes where the bridge reads it, as the real App's stdout does. */
async function startApp() {
  const script = path.join(appDir, "Contents", "MacOS", "fake-dsh-app.mjs");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.copyFileSync(FAKE, script);
  const proc = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  procs.push(proc);
  const line = await new Promise((ok, bad) => {
    const rl = readline.createInterface({ input: proc.stdout });
    rl.once("line", ok);
    proc.once("exit", () => bad(new Error("the fake App exited")));
  });
  const m = /(http:\/\/127\.0\.0\.1:\d+)\//.exec(line);
  assert.ok(m, line);
  const logDir = path.join(home, ".local", "state", "dsh-acp", "app");
  fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(logDir, "stdout.log"), `${line}\n`);
  const admin = async (what, body = {}) =>
    (await fetch(`${m[1]}/__admin/${what}`, { method: "POST", body: JSON.stringify(body) })).json();
  return {
    proc,
    admin,
    push: (type, data) => admin("push", { type, data }),
    frame: (frame) => admin("frame", frame),
    kill: () => {
      proc.kill("SIGKILL");
      return new Promise((r) => (proc.exitCode !== null ? r() : proc.once("exit", r)));
    },
  };
}

/** Start the bridge on stdio; collect what it says. */
function startBridge() {
  const proc = spawn(process.execPath, [BRIDGE], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, HOME: home, DSH_APP: appDir, DSH_ACP_RESUME_DELAY_MS: "100" },
  });
  procs.push(proc);
  const waiting = new Map();
  const texts = [];
  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d));
  readline.createInterface({ input: proc.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.id !== undefined && waiting.has(msg.id)) waiting.get(msg.id)(msg);
    const u = msg.params?.update;
    if (msg.method === "session/update" && u?.sessionUpdate === "agent_message_chunk") {
      texts.push(u.content.text);
    }
  });
  let n = 0;
  return {
    texts,
    text: () => texts.join(""),
    stderr: () => stderr,
    request: (method, params) =>
      new Promise((ok) => {
        const id = ++n;
        waiting.set(id, ok);
        proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
  };
}

/** A turn is running in the fake App, and `Hel` of its answer has reached the bridge's client. */
async function startTurn(app, bridge) {
  const result = bridge.request("session/prompt", {
    sessionId: "acp-1",
    prompt: [{ type: "text", text: "hi" }],
  });
  // The prompt makes the fake App record the turn's first two events (seq 11 and 12); the bridge then takes them.
  await until(async () => (await app.admin("noop")).seq >= 12, "the prompt to reach the App");
  await new Promise((r) => setTimeout(r, 200));
  await app.frame({ type: "start", turn: 1, step: 1, attemptId: "a1" });
  await app.frame({ type: "chunk", attemptId: "a1", chunk: { type: "text-delta", text: "Hel" } });
  try {
    await until(() => bridge.text().includes("Hel"), "the first words");
  } catch (e) {
    throw new Error(
      `${e.message}\n--- bridge stderr:\n${bridge.stderr()}\n--- said so far: ${JSON.stringify(bridge.texts)}`,
    );
  }
  return { result }; // boxed: an async function would otherwise wait for the whole turn
}

const answer = (text) => ({ turn: 1, step: 1, message: { content: [{ type: "text", text }] } });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-acp-test-"));
  appDir = path.join(home, "Fake DSH.app");
  const state = path.join(home, ".local", "state", "dsh-acp");
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(state, "sessions.json"),
    JSON.stringify({ "acp-1": { dsh: "session-fake", cwd: home } }),
  );
});

afterEach(() => {
  for (const p of procs.splice(0)) p.kill("SIGKILL");
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a turn whose link to the App drops", { timeout: 60_000 }, () => {
  it("without a drop sends the answer once, as before", { timeout: 15_000 }, async () => {
    const app = await startApp();
    const bridge = startBridge();
    const { result } = await startTurn(app, bridge);
    await app.frame({
      type: "chunk",
      attemptId: "a1",
      chunk: { type: "text-delta", text: "lo world" },
    });
    await app.push("assistant/message", answer("Hello world"));
    await app.push("turn/end", { turn: 1, reason: { kind: "completed" } });
    assert.equal((await result).result.stopReason, "end_turn");
    assert.equal(bridge.text(), "Hello world");
  });

  it(
    "while the App lives: opens the link again, reads what was missed, and finishes the answer",
    { timeout: 15_000 },
    async () => {
      const app = await startApp();
      const bridge = startBridge();
      const { result } = await startTurn(app, bridge);
      await app.admin("drop");
      // The turn goes on in the App while nobody is attached.
      await app.push("assistant/message", answer("Hello world"));
      await app.push("turn/end", { turn: 1, reason: { kind: "completed" } });
      const done = await result;
      assert.equal(done.result.stopReason, "end_turn");
      assert.equal(
        bridge.text(),
        "Hello world",
        "the words that went out before the drop are not repeated",
      );
      assert.match(bridge.stderr(), /resumed session-fake/);
    },
  );

  it(
    "whose answer finished during the drop with nothing streamed after it",
    { timeout: 15_000 },
    async () => {
      const app = await startApp();
      const bridge = startBridge();
      const { result } = await startTurn(app, bridge);
      await app.admin("drop");
      await app.push("assistant/message", {
        turn: 1,
        step: 2,
        message: { content: [{ type: "text", text: " And more." }] },
      });
      await app.push("turn/end", { turn: 1, reason: { kind: "completed" } });
      assert.equal((await result).result.stopReason, "end_turn");
      assert.equal(bridge.text(), "Hel And more.");
    },
  );

  it("with the App gone says so, and does not wait", { timeout: 15_000 }, async () => {
    const app = await startApp();
    const bridge = startBridge();
    const { result } = await startTurn(app, bridge);
    await app.kill();
    const done = await result;
    assert.equal(done.result.stopReason, "end_turn");
    assert.match(bridge.text(), /DSH App 退出了/);
  });

  it(
    "with the App restarted says so: the turn it took is not coming back",
    { timeout: 15_000 },
    async () => {
      const app = await startApp();
      const bridge = startBridge();
      const { result } = await startTurn(app, bridge);
      const second = await startApp(); // another process under the same App path
      await app.kill();
      const done = await result;
      assert.equal(done.result.stopReason, "end_turn");
      assert.match(bridge.text(), /中途重启了/);
      await second.kill();
    },
  );

  it(
    "with the App alive but not taking connections gives up after the tries, and says what happened",
    { timeout: 15_000 },
    async () => {
      const app = await startApp();
      const bridge = startBridge();
      const { result } = await startTurn(app, bridge);
      await app.admin("refuse");
      await app.admin("drop");
      const done = await result;
      assert.equal(done.result.stopReason, "end_turn");
      assert.match(bridge.text(), /重连 6 次没接上/);
      assert.doesNotMatch(bridge.text(), /App 退出或重启了/);
    },
  );
});
