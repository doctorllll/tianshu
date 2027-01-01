// Stage only the signed app's common, public Vite chunks. The caller explicitly
// supplies an audited local production build, never a profile or a web URL.
import * as NodeFS from "node:fs";
const fs = NodeFS.default;
import * as NodePath from "node:path";
const path = NodePath.default;
import * as NodeURL from "node:url";
const { pathToFileURL } = NodeURL;
import * as NodeZlib from "node:zlib";
const { deflateRawSync } = NodeZlib;

const filename = /^([A-Za-z0-9_][A-Za-z0-9_$.-]{0,150})-[A-Za-z0-9_-]{8}\.(js|css|woff2)$/;
const routes = new Set([
  "index",
  "main",
  "_chat",
  "_chat.index",
  "_chat.new",
  "_chat.draft._draftId",
  "_chat._environmentId._threadId",
  "_chat.chat._machine._session",
  "PocketStart",
  "en",
  "zh",
  "ChatMarkdown",
  "ComposerSurface",
  "ReadOnlyThreadTimeline",
  "ThreadDetailsItemsMenu",
  "PanelLayoutControls",
  "lucideIconByName",
  "useHandleNewThread",
  "_chat.rooms.index",
  "_chat.rooms._roomId",
  "_chat.settings",
  "_chat.settings.scheduled-tasks",
  "ScheduledTasksSettings",
]);
const styles = new Set(["main", "_chat", "composerV9", "MathTypeset"]);
const fonts = /^(?:inter-latin(?:-ext)?-wght-normal|KaTeX_[A-Za-z0-9_-]+)$/;
const excluded =
  /(?:config|password|credential|secret|private|userdata|sessionstore|authstore|heic|\.map\b|\.json\b|\.html\b)/i;
const maxFile = 4 * 1024 * 1024;
const maxRaw = 28 * 1024 * 1024;
const maxPacked = 9 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });

function classify(name) {
  const match = filename.exec(name);
  if (!match || match[0] !== name || name.includes("..")) return;
  const [, stem, ext] = match;
  if (excluded.test(stem)) return;
  if (ext === "woff2") return fonts.test(stem) ? "font" : undefined;
  if (ext === "css") return styles.has(stem) ? "style" : undefined;
  if (/^[a-z]{2}(?:-[A-Z]{2})?$/.test(stem) && !routes.has(stem)) return;
  return routes.has(stem) ? "entry" : "module";
}

function checkedFile(root, name, type) {
  const file = path.join(root, name);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let data;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > maxFile)
      throw Error("Unexpected client asset type or size");
    data = fs.readFileSync(fd);
    if (data.length !== stat.size) throw Error("Client build changed during packaging");
  } finally {
    fs.closeSync(fd);
  }
  if (type === "font") {
    if (
      data.length < 48 ||
      data.readUInt32BE(0) !== 0x774f4632 ||
      data.readUInt32BE(8) !== data.length
    )
      throw Error("Invalid WOFF2 file");
    return { data };
  }
  const text = utf8.decode(data);
  // Do not quote the failing content or a potentially sensitive file name in build logs.
  if (
    text.includes("\0") ||
    /^\s*(?:<|\{["']|\[\{["'])/.test(text) ||
    /(?:sourceMappingURL|sourceURL)\s*=|["']sourcesContent["']\s*:/.test(text) ||
    /(?:\/(?:Users|home)\/[\w.-]+\/|[A-Za-z]:\\+Users\\+[\w.-]+\\+|file:\/\/\/[A-Za-z0-9_.-])/.test(
      text,
    ) ||
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{20,}/.test(text) ||
    /(?:\bBearer\s+[A-Za-z0-9_-]{32,}|ts1:\s*\{|\/pair#token=[A-Za-z0-9_-]{16,})/.test(text) ||
    /(?:https?|wss?):\/\/(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)\d/.test(
      text,
    )
  )
    throw Error("Unsafe data or source map in client build");
  return { data, text };
}

export function stageClientAssets(source, output) {
  const root = path.resolve(source);
  if (
    path.basename(root) !== "assets" ||
    fs.realpathSync(root) !== root ||
    !fs.lstatSync(root).isDirectory()
  )
    throw Error("Expected a local build assets directory");
  const candidates = new Map();
  const roots = [];
  for (const file of fs.readdirSync(root, { withFileTypes: true })) {
    if (file.isSymbolicLink()) throw Error("Symbolic links are not valid client assets");
    if (!file.isFile()) continue;
    const type = classify(file.name);
    if (!type) continue;
    candidates.set(file.name, type);
    if (type !== "module") roots.push(file.name);
  }
  for (const entry of ["index", "main"]) {
    const found = roots.filter((name) => name.endsWith(".js") && filename.exec(name)[1] === entry);
    if (found.length !== 1) throw Error("Missing or ambiguous production entry point");
  }
  const selected = new Map();
  const queue = new Set(roots.sort());
  let bytes = 0,
    packed = 0;
  for (const name of queue) {
    const type = candidates.get(name);
    if (!type) continue;
    const { data, text } = checkedFile(root, name, type);
    bytes += data.length;
    packed +=
      Math.min(data.length, deflateRawSync(data, { level: 9 }).length) + 192 + 2 * name.length;
    if (bytes > maxRaw || packed > maxPacked || selected.size >= 800)
      throw Error("Selected client assets exceed the mobile budget");
    selected.set(name, data);
    if (type !== "entry" && type !== "module") continue;
    // Follow only static imports in the same directory, never a dynamic import,
    // source map, arbitrary Vite preload list, path obtained from HTML or remote URL.
    for (const dep of text.matchAll(/\b(?:from|import)\s*["']\.\/([A-Za-z0-9_$.-]+\.js)["']/g)) {
      if (candidates.has(dep[1])) queue.add(dep[1]);
    }
  }
  if (output) {
    const directory = path.resolve(output);
    if (fs.realpathSync(path.dirname(directory)) !== path.dirname(directory))
      throw Error("Unsafe staging path");
    fs.mkdirSync(directory, { mode: 0o700 });
    const dest = path.join(directory, "pocket-ui");
    fs.mkdirSync(dest, { mode: 0o700 });
    for (const [name, data] of selected)
      fs.writeFileSync(path.join(dest, name), data, { mode: 0o600, flag: "wx" });
  }
  return { names: [...selected.keys()], bytes, packed };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [, , source, output] = process.argv;
    if (!source || process.argv.length > 4) throw Error("Invalid arguments");
    const { names, bytes, packed } = stageClientAssets(source, output);
    const counts = ["js", "css", "woff2"].map(
      (ext) => names.filter((name) => name.endsWith("." + ext)).length,
    );
    console.log(
      "Signed UI candidates: %d JS, %d CSS, %d WOFF2; %d bytes, estimated ZIP %d bytes",
      ...counts,
      bytes,
      packed,
    );
  } catch (e) {
    console.error("Client asset review failed.", e.code || e.message);
    process.exitCode = 1;
  }
}
