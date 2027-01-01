import * as NodeAssert from "node:assert/strict";
const assert = NodeAssert.default;
import * as NodeFS from "node:fs";
const fs = NodeFS.default;
import * as NodeOS from "node:os";
const os = NodeOS.default;
import * as NodePath from "node:path";
const path = NodePath.default;
import * as NodeTest from "node:test";
const test = NodeTest.default;
import { stageClientAssets } from "./client-assets.mjs";

function fixture() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "pocket-ui-test-"));
  const input = path.join(dir, "assets");
  fs.mkdirSync(input);
  const add = (name, text) => fs.writeFileSync(path.join(input, name), text, { flag: "wx" });
  add("index-0123ABcd.js", 'import("./main-1234ABCD.js");');
  return { input, output: path.join(dir, "signed"), add };
}

test("selects only public entries and exact local static imports", () => {
  const { input, output, add } = fixture();
  add(
    "main-1234ABCD.js",
    [
      'import{x}from"./common-8765efgh.js";',
      'import "./publicConfig-01234567.js";',
      'import "./heic-to-01234567.js";',
      'import "./de-12345678.js";',
      'import "./bad-WRONG.js";',
      'import "./config-12345678.js";',
      'import "../other-11223344.js";',
      'import "https://example.invalid/untrusted-12345678.js";',
      'import("./rare-01234567.js");',
    ].join(""),
  );
  add("common-8765efgh.js", 'export{y as x}from"./shared-1zyXwvu9.js";');
  add("shared-1zyXwvu9.js", "export const y=1;");
  add("main-1234ABCD.css", "body{display:block}");
  add("_chat.settings.scheduled-tasks-o3zu3mX_.js", "export{};");
  add("zh-1234ABCD.js", "export default '对话';");
  add("en-1234ABCD.js", "export default 'Chat';");
  for (const name of [
    "publicConfig-01234567.js",
    "heic-to-01234567.js",
    "config-12345678.js",
    "de-12345678.js",
    "bad-WRONG.js",
    "other-11223344.js",
    "rare-01234567.js",
    "untrusted-12345678.js",
    "unrelated-12345678.js",
    "main-1234ABCD.js.map",
    "main-1234ABCD.json",
    "image-1234ABCD.png",
    "index.html",
    "main-1234ABCD.wasm",
    "mock-1234ABCD.woff2",
  ])
    add(name, "excluded");
  const result = stageClientAssets(input, output);
  const files = fs.readdirSync(path.join(output, "pocket-ui"));
  assert.deepEqual(
    files.sort(),
    [
      "index-0123ABcd.js",
      "main-1234ABCD.js",
      "main-1234ABCD.css",
      "common-8765efgh.js",
      "shared-1zyXwvu9.js",
      "_chat.settings.scheduled-tasks-o3zu3mX_.js",
      "zh-1234ABCD.js",
      "en-1234ABCD.js",
    ].sort(),
  );
  assert.equal(result.names.length, files.length);
  for (const name of files)
    assert.deepEqual(
      fs.readFileSync(path.join(output, "pocket-ui", name)),
      fs.readFileSync(path.join(input, name)),
    );
  assert.throws(() => stageClientAssets(input, output)); // Existing output is never reused.
});

test("rejects symlinks, hard links and ambiguous production roots", () => {
  const a = fixture();
  fs.symlinkSync(path.join(a.input, "index-0123ABcd.js"), path.join(a.input, "main-1234ABCD.js"));
  assert.throws(() => stageClientAssets(a.input, a.output), /Symbolic/);
  const b = fixture();
  fs.linkSync(path.join(b.input, "index-0123ABcd.js"), path.join(b.input, "main-1234ABCD.js"));
  assert.throws(() => stageClientAssets(b.input, b.output), /type or size/);
  const c = fixture();
  c.add("main-1234ABCD.js", "export{};");
  c.add("main-5678EFGH.js", "export{};");
  assert.throws(() => stageClientAssets(c.input, c.output), /ambiguous/);
  const alias = path.join(path.dirname(c.input), "alias");
  fs.symlinkSync(path.dirname(c.input), alias);
  assert.throws(() => stageClientAssets(path.join(alias, "assets"), c.output), /local build/);
});

test("rejects unsafe content before creating the staging directory", () => {
  for (const text of [
    "//# sourceMappingURL=hidden.map",
    "<!DOCTYPE html>",
    '{"config":true}',
    "Bearer " + "Z".repeat(43),
    "file:///" + "fixture/private",
    "x".repeat(4 * 1024 * 1024 + 1),
  ]) {
    const { input, output, add } = fixture();
    add("main-1234ABCD.js", text);
    assert.throws(() => stageClientAssets(input, output));
    assert.equal(fs.existsSync(output), false);
  }
  const { input, output, add } = fixture();
  add("main-1234ABCD.js", "export{};");
  add("inter-latin-wght-normal-1234ABCD.woff2", "not a font");
  assert.throws(() => stageClientAssets(input, output), /WOFF2/);
});
