// Called only by the Mac app. Return the private local panel location over stdout, never a shell argument.
import * as NodeFS from "node:fs";
import { availablePanel, inspectPanel, priv, prepareConnection, stopPanel } from "./profile.mjs";
import { bridgeFingerprint, createApkStore } from "./apk.mjs";
import { desktopHome, liveBackend } from "./backend.mjs";
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodeTimersPromises from "node:timers/promises";
const root = NodeURL.fileURLToPath(new URL("../", import.meta.url));
async function main() {
  const auto = process.argv.includes("--auto");
  const returnPanel = !auto || process.argv.includes("--return-panel");
  if (auto) {
    try {
      if (!JSON.parse(NodeFS.readFileSync(priv + "start.json", "utf8")).enabled) return;
    } catch {
      return;
    }
  }
  if (auto) await NodeTimersPromises.setTimeout(5500);
  const port = Number(process.env.TIANSHU_POCKET_PORT);
  liveBackend(desktopHome, port)();
  const expectedFingerprint = bridgeFingerprint(root);
  const expectedVersionCode = createApkStore(root).current()?.versionCode || 0;
  const initial = await inspectPanel();
  if (initial) {
    const runningFingerprint =
      typeof initial.state.bridgeFingerprint === "string" ? initial.state.bridgeFingerprint : "";
    const runningVersionCode = Number.isInteger(initial.state.versionCode)
      ? initial.state.versionCode
      : 0;
    const stale =
      runningFingerprint !== expectedFingerprint ||
      (expectedVersionCode > 0 && runningVersionCode < expectedVersionCode);
    if (!stale) {
      if (returnPanel) process.stdout.write(initial.url);
      return;
    }
    await stopPanel(initial.url);
    for (let i = 0; i < 25; i++) {
      await NodeTimersPromises.setTimeout(150);
      if (!(await inspectPanel())) break;
    }
  }
  prepareConnection();
  const child = NodeChildProcess.spawn(process.execPath, ["bridge/server.mjs"], {
    cwd: root,
    env: { ...process.env },
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  for (let i = 0; i < (auto ? 39 : 58); i++) {
    await NodeTimersPromises.setTimeout(175);
    const current = await availablePanel();
    if (current) {
      if (returnPanel) process.stdout.write(current);
      return;
    }
    if (child.exitCode !== null && i > 9) break;
  }
  throw Error("连接服务未就绪，请确认电脑已联网且本机天枢已启动。");
}
main().catch((error) => {
  process.exitCode = error.code === "OTHER_HOME" ? 2 : 1;
});
