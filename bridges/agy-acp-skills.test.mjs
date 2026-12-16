/**
 * agy-acp-skills against a fake `agy` that answers its first request with the arguments it was started with.
 * Run with: node --test bridges/agy-acp-skills.test.mjs
 */
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const BRIDGE = NodePath.join(HERE, "agy-acp-skills");

let dir;
let fakeAgy;

NodeTest.before(() => {
  dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agy-acp-skills-"));
  const script = NodePath.join(dir, "fake-agy.mjs");
  NodeFS.writeFileSync(
    script,
    `process.stdin.once("data", () => {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { argv: process.argv.slice(2) } }) + "\\n");
});\n`,
  );
  fakeAgy = NodePath.join(dir, "agy");
  NodeFS.writeFileSync(fakeAgy, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, {
    mode: 0o755,
  });
});

NodeTest.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));

/** Start the wrapper with these arguments, send one request, and return the arguments the fake agy saw. */
function argvSeenByAgy(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(BRIDGE, args, {
      env: { ...process.env, HOME: dir, AGY_BIN: fakeAgy, AGY_ACP_ARGS: "", ...env },
      stdio: ["pipe", "pipe", "ignore"],
    });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const line = out.split("\n").find((l) => l.includes('"argv"'));
      if (line) {
        child.kill();
        resolve(JSON.parse(line).result.argv);
      }
    });
    child.on("error", reject);
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n');
  });
}

// A wrapper that never answers fails by the test's own timeout.
NodeTest.describe("agy-acp-skills", { timeout: 20_000 }, () => {
  NodeTest.it("starts `agy acp` and nothing else when it is given nothing", async () => {
    NodeAssert.deepEqual(await argvSeenByAgy([]), ["acp"]);
  });

  NodeTest.it("hands on the arguments it is given, after `acp`, each one whole", async () => {
    NodeAssert.deepEqual(
      await argvSeenByAgy([
        "--app-data-dir",
        "probe 1",
        "--dangerously-skip-permissions",
        'it\'s "quoted"',
      ]),
      ["acp", "--app-data-dir", "probe 1", "--dangerously-skip-permissions", 'it\'s "quoted"'],
    );
  });

  NodeTest.it("puts its AGY_ACP_ARGS before the arguments it is given", async () => {
    NodeAssert.deepEqual(
      await argvSeenByAgy(["--app-data-dir", "p"], { AGY_ACP_ARGS: "--model m" }),
      ["acp", "--model", "m", "--app-data-dir", "p"],
    );
  });
});
