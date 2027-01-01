// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- A process-level watcher survives individual IPC calls. Contact the local Pocket process directly, without redirects or the system proxy.
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeHttp from "node:http";
import type { ConnectionCatalogDocument } from "@t3tools/client-runtime/platform";

interface PocketMachine {
  name: string;
  origin: string;
}

function privateOrigin(value: string): string | undefined {
  if (!/^https?:\/\/(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?::[0-9]{1,5})?\/?$/.test(value)) return;
  try {
    const url = new URL(value);
    const [a, b] = url.hostname.split(".").map(Number);
    if (url.port === "0" || value.split("/")[2]?.split(":")[0] !== url.hostname) return;
    if (
      a === 10 ||
      (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b !== undefined && b >= 64 && b <= 127)
    )
      return url.origin;
  } catch {
    /* An invalid saved route must not prevent the desktop from connecting. */
  }
  return;
}

// Select only a saved, explicit, enabled private HTTP endpoint. Never serialize the
// catalog or its credential, token, relay, routing permission or SSH structures.
export function pocketMachines(catalog: string | null): PocketMachine[] {
  if (!catalog) return [];
  try {
    const doc = JSON.parse(catalog) as ConnectionCatalogDocument;
    if (doc.schemaVersion !== 1) return [];
    const result: PocketMachine[] = [];
    const disabled = new Set(doc.disabledEnvironmentIds ?? []);
    for (const target of doc.targets) {
      if (target._tag !== "BearerConnectionTarget" || disabled.has(target.environmentId)) continue;
      const profile = doc.profiles.find(
        (p) => p.connectionId === target.connectionId && p.environmentId === target.environmentId,
      );
      if (profile?._tag !== "BearerConnectionProfile" || profile.learned) continue;
      const origin = privateOrigin(profile.httpBaseUrl);
      if (!origin || result.some((m) => m.origin === origin)) continue;
      const label = (target.label || profile.label || "").trim();
      // Hosts with unusual names are still selectable, without leaking free-form labels.
      let name =
        /^[\p{L}\p{N} _().（）-]{1,26}$/u.test(label) && /[\p{L}\p{N}]/u.test(label)
          ? label
          : "电脑 " + (result.length + 1);
      let suffix = 1;
      while (result.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        name = "电脑 " + ++suffix;
      }
      result.push({ name, origin });
      if (result.length === 12) break;
    }
    return result;
  } catch {
    return [];
  }
}

// Only the current desktop can supply the directory. Never restore a cached
// list across launches or treat an unread catalog as an empty one.
const panelPattern = /^http:\/\/127\.0\.0\.1:43775\/#[-_a-zA-Z0-9]{43}$/;

export class PocketDirectory {
  private latest: PocketMachine[] | undefined;
  private delivered = "";
  private queue = Promise.resolve();

  private readonly panel: () => Promise<string>;
  private readonly submit: (url: string, rows: PocketMachine[]) => Promise<boolean>;
  constructor(
    panel: () => Promise<string>,
    submit: (url: string, rows: PocketMachine[]) => Promise<boolean>,
  ) {
    this.panel = panel;
    this.submit = submit;
  }

  update(catalog: string | null) {
    this.latest = pocketMachines(catalog);
    return this.sync();
  }

  sync() {
    this.queue = this.queue
      .then(async () => {
        if (!this.latest) return;
        const url = await this.panel();
        if (!panelPattern.test(url)) return;
        const rows = this.latest;
        const key = url + JSON.stringify(rows);
        if (key === this.delivered) return;
        this.delivered = "";
        if (await this.submit(url, rows)) this.delivered = key;
      })
      .catch(() => {
        this.delivered = "";
      });
    return this.queue;
  }
}

function control(panel: string, data: object) {
  const { origin, hash } = new URL(panel);
  const body = JSON.stringify(data);
  return new Promise<{ homeId?: string; accepted?: boolean }>((resolve, reject) => {
    const req = NodeHttp.request(
      origin + "/control",
      {
        method: "POST",
        agent: false,
        signal: AbortSignal.timeout(2500),
        headers: {
          origin,
          authorization: "Bearer " + hash.slice(1),
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve({});
          return;
        }
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (part: string) => {
          raw += part;
          if (raw.length > 512 * 1024) res.destroy(new Error("Panel response too large"));
        });
        res.once("error", reject);
        res.once("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch {
            resolve({});
          }
        });
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}

let home = "";
let timer: ReturnType<typeof setInterval> | undefined;
const directory = new PocketDirectory(
  async () => {
    if (!home) return "";
    const path = NodePath.join(
      NodeOS.homedir(),
      "Library",
      "Application Support",
      "Tianshu Pocket",
      "connection",
      "panel.url",
    );
    const stat = await NodeFSP.lstat(path);
    if (
      !stat.isFile() ||
      stat.size > 128 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0
    )
      return "";
    return (await NodeFSP.readFile(path, "utf8")).trim();
  },
  async (url, machines) => {
    const expected = home;
    const state = await control(url, { action: "state" });
    if (!expected || state.homeId !== expected || expected !== home) return false;
    return (await control(url, { action: "machines", machines })).accepted === true;
  },
);

export function watchPocketDirectory(baseDir: string) {
  if (HostProcess.Platform.defaultValue() !== "darwin" || timer) return;
  home = NodeCrypto.createHash("sha256").update(NodePath.resolve(baseDir)).digest("hex");
  // The helper can restart independently or finish while Keychain is blocked.
  // Read only the tiny owner-only local panel pointer until it rotates.
  timer = setInterval(() => void directory.sync(), 8000);
  timer.unref();
  void directory.sync();
}
export function setPocketPanel(url: string) {
  if (panelPattern.test(url)) void directory.sync();
}
export function refreshPocketMachines(catalog: string | null) {
  void directory.update(catalog);
}
