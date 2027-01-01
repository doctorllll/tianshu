// @effect-diagnostics nodeBuiltinImport:off -- Electron menu callbacks launch a fixed macOS helper outside the backend lifetime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Electron from "electron";
import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";
import { setPocketPanel, watchPocketDirectory } from "./PocketMachines.ts";

let backend: { baseDir: string; port: number } | undefined;
export function configurePocketBackend(baseDir: string, port: number) {
  backend = { baseDir, port };
}

async function resolvePocketRoot(): Promise<string> {
  const override = process.env.TIANSHU_POCKET_ROOT?.trim();
  if (override) return override;
  const candidates = [
    ...(Electron.app.isPackaged ? [NodePath.join(process.resourcesPath, "tianshu-pocket")] : []),
    NodePath.join(NodeOS.homedir(), "dev", "tianshu-pocket"),
  ];
  for (const candidate of candidates) {
    try {
      await NodeFSP.access(
        NodePath.join(candidate, "bridge", "launch-panel.mjs"),
        NodeFS.constants.R_OK,
      );
      return candidate;
    } catch {
      // Try next installation location.
    }
  }
  return candidates[0] ?? NodePath.join(NodeOS.homedir(), "dev", "tianshu-pocket");
}

async function resolvePocketRuntime(): Promise<{
  command: string;
  env: NodeJS.ProcessEnv;
}> {
  for (const candidate of ["/opt/homebrew/bin/node", "/usr/local/bin/node"]) {
    try {
      await NodeFSP.access(candidate, NodeFS.constants.X_OK);
      return { command: candidate, env: { ...process.env } };
    } catch {
      // Fall through to bundled Electron Node runtime.
    }
  }
  return {
    command: process.execPath,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  };
}

let panel: Electron.BrowserWindow | undefined;
let opening: Promise<boolean> | undefined;
const launch = async (auto: boolean) => {
  if (!backend) throw new Error("Desktop backend unavailable");
  const root = await resolvePocketRoot();
  if (auto) {
    const preference = NodePath.join(
      NodeOS.homedir(),
      "Library",
      "Application Support",
      "Tianshu Pocket",
      "connection",
      "start.json",
    );
    const saved: unknown = JSON.parse(await NodeFSP.readFile(preference, "utf8"));
    if (
      typeof saved !== "object" ||
      saved === null ||
      !("enabled" in saved) ||
      saved.enabled !== true
    )
      return "";
  }
  const runtime = await resolvePocketRuntime();
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
    runtime.command,
    [
      NodePath.join(root, "bridge", "launch-panel.mjs"),
      ...(auto ? ["--auto", "--return-panel"] : []),
    ],
    {
      cwd: root,
      env: {
        ...runtime.env,
        T3CODE_HOME: backend.baseDir,
        TIANSHU_POCKET_PORT: String(backend.port),
      },
      timeout: auto ? 25000 : 15000,
      encoding: "utf8",
      maxBuffer: 4096,
    },
  );
  setPocketPanel(stdout);
  return stdout;
};

export function autoStartPocket() {
  if (backend) watchPocketDirectory(backend.baseDir);
  void launch(true).catch(() => {});
}

async function showPanel(): Promise<boolean> {
  const url = await launch(false);
  if (!/^http:\/\/127\.0\.0\.1:43775\/#[-_a-zA-Z0-9]{43}$/.test(url)) throw new Error("连接页无效");
  let win = panel;
  if (!win || win.isDestroyed()) {
    win = new Electron.BrowserWindow({
      width: 960,
      height: 824,
      minWidth: 660,
      minHeight: 580,
      title: m(msg("Connect phone · Tianshu Pocket")),
      backgroundColor: "#f1f5f5",
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        partition: "tianshu-phone-panel",
        devTools: false,
        webviewTag: false,
      },
    });
    panel = win;
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.on("will-redirect", (event) => event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) =>
      callback(false),
    );
    win.on("closed", () => {
      if (panel === win) panel = undefined;
    });
  }
  try {
    await win.loadURL(url);
  } catch (err) {
    if (!win.isDestroyed()) win.close();
    throw err;
  }
  if (win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return true;
}
export function openPocketPanel(): Promise<boolean> {
  opening ??= showPanel()
    .catch((error: unknown) => {
      const otherHome = error instanceof Error && "code" in error && error.code === 2;
      Electron.dialog.showErrorBox(
        m(msg("Could not open phone pairing")),
        otherHome
          ? m(msg("Stop Tianshu Pocket in the other desktop instance before switching."))
          : m(
              msg(
                "Start the local Tianshu service and install Tianshu Pocket in ~/dev/tianshu-pocket.",
              ),
            ),
      );
      return false;
    })
    .finally(() => {
      opening = undefined;
    });
  return opening;
}
