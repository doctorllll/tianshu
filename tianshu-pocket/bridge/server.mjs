import { serveMobile } from "./mobile-assets.mjs";
import {
  DAY,
  secret,
  matches,
  seal,
  open,
  save,
  restore,
  naturalExpiry,
  issue,
  permits,
} from "./trust.mjs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { desktopHome, homeId, liveBackend } from "./backend.mjs";
import * as NodeURL from "node:url";
import * as NodeFS from "node:fs";
import * as NodeHttps from "node:https";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import {
  connectDesktop,
  desktopEnvironment,
  resumeDesktop,
  validSession,
  revokeDesktop,
} from "./session.mjs";
import { readStatus } from "./status.mjs";
import { makeTLS, priv } from "./cert.mjs";
import { prepareConnection } from "./profile.mjs";
import { preview } from "./preview.mjs";
import { approved, forward, upgrade } from "./proxy.mjs";
import { createHistory } from "./catchup.mjs";
import { createTunnel } from "./tunnel.mjs";
import { createLan } from "./lan.mjs";
import { apkDownload } from "./download.mjs";
import {
  verifiedApkBytes,
  apkSummary,
  bridgeFingerprint,
  createApkStore,
  readPocketPackageVersion,
} from "./apk.mjs";
import { phoneEnrollment, phoneMachines, sharedMachines } from "./machines.mjs";
import { createPeerChannels, resolvePeer } from "./peer-channel.mjs";
import { openPanel } from "./qr.mjs";
process.umask(0o077);
prepareConnection();
const root = NodeURL.fileURLToPath(new URL("../", import.meta.url));
const test = process.argv.includes("--test");
const configFile = priv + (test ? "qa-relay.json" : "relay.json");
const readCfg = (file) =>
  NodeFS.existsSync(file) ? JSON.parse(NodeFS.readFileSync(file, "utf8")) : {};
const managed = readCfg(priv + "managed.json");
const allowRelay =
  !process.argv.includes("--lan-only") && (!test || process.argv.includes("--test-relay"));
let publicHost = allowRelay ? readCfg(configFile).host || "" : "";
let management,
  tunnelReady = false,
  message = "",
  servers = [];
const ca = new NodeCrypto.X509Certificate(NodeFS.readFileSync(priv + "ca.pem")).raw.toString(
  "base64",
);
const base = test ? root + "qa/t3home" : desktopHome;
const backend = liveBackend(
  base,
  process.env.TIANSHU_POCKET_PORT === undefined
    ? undefined
    : Number(process.env.TIANSHU_POCKET_PORT),
);
const profileId = homeId(base);
const lanPort = test ? 43916 : 43773;
const buildCert = (host, ip = "127.0.0.1") =>
  makeTLS([
    ip,
    ...(host ? [new URL("https://" + host).hostname] : []),
    ...(test ? ["10.0.2.2", "localhost"] : []),
  ]);
// Do not keep signing a new certificate every four seconds while DHCP or a
// temporarily occupied port prevents binding the same address.
let lastLanCert;
function lanCert(ip) {
  if (!lastLanCert || lastLanCert.ip !== ip || Date.now() - lastLanCert.at > 86400000)
    lastLanCert = { ip, at: Date.now(), tls: buildCert("", ip) };
  return lastLanCert.tls;
}
const panel = NodeFS.readFileSync(new URL("./dashboard.html", import.meta.url));
const equals = (a, b) =>
  !!a &&
  !!b &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  NodeCrypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// v4 records belonged exclusively to the default desktop home.
const recordPath =
  priv +
  (base === NodePath.join(NodeOS.homedir(), ".tianshu")
    ? "trusted-v4.json"
    : "trusted-" + profileId + ".json");
// Consent belongs to this pairing only. A replacement phone must opt in again.
const sharingFile = recordPath + ".sharing.json";
let sharedWith;
try {
  sharedWith = readCfg(sharingFile).id;
} catch {
  sharedWith = undefined;
}
let machines = [];
function setShare(enabled) {
  if (!session) throw Error("请先配对手机");
  const id = enabled ? session.id : null;
  save(sharingFile, { id });
  sharedWith = id;
  peerChannels.prune();
}
let environment;
let session,
  code,
  until,
  tries,
  busy = false,
  quitting = false;
const sockets = new Set();
function enrollmentPolicy() {
  try {
    const file = priv + "fleet-enrollment.json";
    const st = NodeFS.lstatSync(file);
    if (st.isFile() && st.uid === process.getuid() && (st.mode & 0o077) === 0 && st.size < 65536)
      return readCfg(file);
  } catch {
    /* A phone may have no peer grants. */
  }
}
const peerChannels = createPeerChannels((req) => {
  if (quitting || !session || session.id !== sharedWith) return;
  return resolvePeer(req, session, sharedWith, machines, enrollmentPolicy());
});
const tunnel = createTunnel({
  file: priv + "tunnel.sh",
  caPem: NodeFS.readFileSync(priv + "ca.pem"),
  onChange: (ready) => {
    tunnelReady = ready;
  },
});
const lan = createLan({
  test,
  port: lanPort,
  listen: (ip) => listen(false, ip),
  onChange: () => {
    download.close();
    // Pending codes belong to a single LAN listener. An already authorized
    // phone keeps its session and can learn the new direct route via relay.
    if (!session && !busy && !quitting) reset();
  },
});
const apkStore = createApkStore(root);
const packageVersion = readPocketPackageVersion(root);
const currentBridgeFingerprint = bridgeFingerprint(root);
const download = apkDownload({
  resolveApk: () => apkStore.current(),
  getIp: () => lan.ip,
  allow: (address) => lan.accepts(lan.host, address),
});
const startupFile = priv + (test ? "qa-start.json" : "start.json");
let autoStart = readCfg(startupFile).enabled === true;
function setAuto(value) {
  if (typeof value !== "boolean") throw Error("设置无效");
  NodeFS.writeFileSync(startupFile, JSON.stringify({ enabled: value }), { mode: 0o600 });
  autoStart = value;
}
function note(msg) {
  message = msg;
}
function getState() {
  const direct = lan.direct;
  const relay = publicHost ? "https://" + publicHost : "";
  const qr =
    !direct || !code || session || busy || until <= Date.now()
      ? ""
      : "ts1:" + JSON.stringify({ direct, relay, code, cert: ca, until });
  const bundledApk = apkStore.current();
  return {
    direct,
    relay: relay && new URL(relay).port === "" ? relay + ":443" : relay,
    qr,
    until,
    homeId: profileId,
    paired: !!session,
    expires: session?.expires || 0,
    tunnelReady,
    busy,
    message,
    autoStart,
    shareMachines: !!session && session.id === sharedWith,
    machineCount: machines.length,
    // Report eligibility only, never the addresses, invitations or phone identity.
    enrollmentCount:
      session && session.id === sharedWith
        ? phoneEnrollment(session, sharedWith, machines, enrollmentPolicy()).length
        : 0,
    lastSeen: session?.seen || 0,
    route: session?.via || "",
    versionName: bundledApk?.versionName || packageVersion,
    versionCode: bundledApk?.versionCode || 0,
    bridgeFingerprint: currentBridgeFingerprint,
    managed: !!publicHost && publicHost === managed.host,
  };
}
function reset() {
  if (busy || session || quitting) return;
  if (!lan.direct) {
    code = null;
    until = 0;
    tries = 0;
    note("局域网入口暂不可用。连接可信网络后，将自动生成新的配对码。");
    return;
  }
  code = NodeCrypto.randomBytes(24).toString("base64url");
  until = Date.now() + 10 * 60 * 1000;
  tries = 0;
  note("首次配对请让手机与电脑连接同一局域网。");
}
async function setRelay(value) {
  if (session || busy || quitting || !allowRelay) throw Error("当前不能更改中转地址。");
  const u = value ? new URL(value) : null;
  if (
    u &&
    (u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.pathname !== "/" ||
      u.search ||
      u.hash ||
      u.hostname.includes(":") ||
      u.port === "0")
  )
    throw Error("请输入有效的加密中转地址。");
  const host = u ? u.host : "";
  const updated = buildCert(host);
  NodeFS.writeFileSync(configFile, JSON.stringify({ host }), { mode: 0o600 });
  publicHost = host;
  // LAN and relay are signed independently with the same pinned CA.
  for (const server of servers) server.setSecureContext(updated);
  reset();
}
function stopTunnel() {
  tunnel.stop();
}
function startTunnel() {
  if (!publicHost || managed.host !== publicHost || quitting || !session) return;
  tunnel.start(publicHost);
}
let revoking = Promise.resolve();
function expire() {
  const old = session;
  if (old) save(recordPath, null);
  session = undefined;
  peerChannels.close();
  if (old)
    revoking = revokeDesktop(base, old.desktop)
      .catch(() => false)
      .then((ok) => {
        console.log(
          ok
            ? "已结束这一台手机的天枢授权。"
            : "手机入口已关闭。请在天枢设备列表检查 " + old.desktop.label + " 的授权状态。",
        );
      });
  for (const ws of sockets) ws.destroy();
  stopTunnel();
  note("本次会话已结束。在电脑配对页重新生成二维码。");
}
function accessToken(req) {
  return /(?:^|;\s*)__Host-pocket=([a-zA-Z0-9_-]{43})(?:$|;)/.exec(req.headers.cookie || "")?.[1];
}
function authorized(req) {
  return permits(session, accessToken(req));
}
function address(req, relay) {
  const host = req.headers.host;
  if (relay ? !publicHost || host !== publicHost : !lan.accepts(host, req.socket.remoteAddress))
    return;
  const { origin: from, "sec-fetch-site": site } = req.headers;
  if (
    (from !== undefined && from !== "https://" + host) ||
    (site && site !== "same-origin" && site !== "none")
  )
    return;
  if (!/^\/(?!\/)/.test(req.url) || req.url.length > 16384 || /[\\#]/.test(req.url)) return;
  try {
    const url = new URL(req.url, "https://" + host);
    if (
      url.pathname !== req.url.split("?")[0] ||
      /%(?:2f|5c|25|00)/i.test(url.pathname) ||
      url.pathname.includes("//")
    )
      return;
    if (url.pathname.startsWith("/api/")) {
      const decoded = decodeURIComponent(url.pathname);
      if (
        url.pathname !== decoded &&
        !/^\/api\/orchestration\/threads\/[A-Za-z0-9_.:~-]+(?:\/(?:history|transcript|bounded))?$/.test(
          decoded,
        ) &&
        !/^\/api\/assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/[^/]+$/.test(decoded)
      )
        return;
    }
    return url;
  } catch {}
}
function json(res, n, obj = {}) {
  res.writeHead(n, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}
async function pair(req, res) {
  if (busy || tries >= 5) return json(res, 429);
  if (!code || Date.now() >= until || session) return json(res, 410);
  if (
    !req.headers["content-type"]?.toLowerCase().startsWith("application/json") ||
    !(Number(req.headers["content-length"]) <= 512)
  )
    return json(res, 400);
  let raw = "",
    input;
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 512) return json(res, 400);
  }
  try {
    const payload = JSON.parse(raw);
    if (payload.protocol !== 4) return json(res, 426);
    input = payload.code;
  } catch {
    return json(res, 400);
  }
  if (!code || busy || session || tries >= 5 || Date.now() >= until) return json(res, 410);
  if (typeof input !== "string" || !equals(code, input)) {
    if (++tries === 5) {
      code = null;
      note("错误次数过多。请在配对页重新生成二维码。");
    }
    return json(res, 401);
  }
  const receiver = lan.server;
  busy = true;
  code = null;
  let pending;
  try {
    const target = backend();
    const desktop = (pending = await connectDesktop(target.origin, base));
    const { cookie, expires } = desktop;
    if (
      !Number.isFinite(expires) ||
      expires <= Date.now() ||
      backend() !== target ||
      desktop.environmentId !== environment ||
      !(await validSession(target.origin, cookie)) ||
      receiver !== lan.server ||
      res.destroyed
    )
      throw Error();
    const key = secret(),
      record = seal(key, environment, desktop);
    save(recordPath, record);
    session = { ...record, history: createHistory(), target, cookie };
    pending = undefined;
    note("已信任此手机，解除授权前保持配对。可在天枢「设置 → 连接」或本页管理已配对设备。");
    json(res, 200, { token: key, expires: null, protocol: 4 });
    startTunnel();
    observe(session).catch(() => {});
  } catch {
    if (pending) await revokeDesktop(base, pending).catch(() => false);
    note("电脑授权未完成。确认天枢已打开后，请在配对页重新生成二维码。");
    if (!res.destroyed && !res.headersSent) json(res, 502);
  } finally {
    busy = false;
    if (!session && receiver !== lan.server) reset();
  }
}
// Only the native app presents the device secret. The WebView only receives
// access through its loopback pipe; it cannot recover the long-term secret.
async function resume(current, key) {
  const cookie = open(current, key, environment);
  const target = backend();
  if (current.desktop.expires <= Date.now()) {
    const previous = current.desktop;
    if (!naturalExpiry(base, previous)) {
      expire();
      throw Error();
    }
    if (
      (await desktopEnvironment(target.origin)) !== environment ||
      backend() !== target ||
      current !== session ||
      quitting
    )
      throw Error();
    const next = await connectDesktop(target.origin, base);
    try {
      if (
        next.environmentId !== environment ||
        backend() !== target ||
        session !== current ||
        quitting ||
        (current.expires != null && current.expires <= Date.now()) ||
        !naturalExpiry(base, previous)
      )
        throw Error();
      const record = seal(key, environment, next);
      save(recordPath, record);
      Object.assign(current, record, {
        target,
        cookie: next.cookie,
        cached: null,
        token: null,
        previous: null,
      });
    } catch (error) {
      await revokeDesktop(base, next).catch(() => false);
      throw error;
    }
  } else if (!current.cookie) {
    current.cookie = cookie;
  }
  const data = await observe(current);
  if (
    session !== current ||
    quitting ||
    (current.expires != null && current.expires <= Date.now()) ||
    backend() !== current.target
  )
    throw Error();
  // Upgrade any legacy 0.4.0/0.5.0 finite-expiry trust record to permanent once.
  if (current.expires !== null) {
    const updated = seal(key, environment, { ...current.desktop, cookie: current.cookie });
    save(recordPath, updated);
    Object.assign(current, updated);
  }
  const apk = apkSummary(apkStore.current());
  return { ...data, access: issue(current), direct: lan.direct, ...(apk ? { apk } : {}) };
}
async function destination(current) {
  if (current !== session || !current.cookie || current.desktop.expires <= Date.now())
    throw Error();
  const target = backend();
  if (current.target !== target) {
    const cookie = await resumeDesktop(target.origin, {
      ...current.desktop,
      environmentId: environment,
      cookie: current.cookie,
    });
    if (session !== current || backend() !== target) throw Error();
    current.target = target;
    current.cookie = cookie;
  }
  return { ...target, cookie: current.cookie };
}
async function observe(current) {
  if (!current || current !== session) throw Error();
  const grant = current.desktop;
  if (current.cached && current.target === backend() && Date.now() - current.lastRead < 900)
    return current.cached;
  if (!current.reading)
    current.reading = destination(current)
      .then(({ origin, cookie }) => readStatus(origin, cookie, base))
      .then((data) => {
        if (session !== current) throw Error();
        current.history.record(data);
        current.lastRead = Date.now();
        current.cached = { ...data, events: current.history.recent() };
        return current.cached;
      })
      .catch((error) => {
        if (
          error.statusCode === 401 &&
          session === current &&
          grant === current.desktop &&
          grant.expires > Date.now()
        )
          expire();
        throw error;
      })
      .finally(() => {
        current.reading = null;
      });
  return current.reading;
}
setInterval(() => {
  if (session?.target && session.desktop.expires > Date.now()) observe(session).catch(() => {});
}, 12000).unref();
async function serve(req, res, relay) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  const url = address(req, relay);
  if (!url || quitting) return json(res, 403);
  const p = url.pathname;
  if (p === "/pocket/health" && req.method === "GET") return json(res, 200, { ok: true });
  if (p === "/pocket/pair")
    return !relay && req.method === "POST" ? pair(req, res) : json(res, 403);
  if (p === "/pocket/resume" && req.method === "GET") {
    const active = session,
      key = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(req.headers.authorization || "")?.[1];
    if (
      !active ||
      (active.expires != null && active.expires <= Date.now()) ||
      !matches(active, key)
    )
      return json(res, 401);
    try {
      active.pending ??= resume(active, key).finally(() => {
        active.pending = null;
      });
      const data = await active.pending;
      if (active !== session) return json(res, 401);
      active.seen = Date.now();
      active.via = relay ? "中转" : "直连";
      if (relay) tunnel.observed();
      const visible = sharedMachines(active, sharedWith, machines);
      let fleet;
      if (visible.length && req.headers["x-tianshu-fleet"] === "1" && !req.headers.origin) {
        fleet = phoneEnrollment(active, sharedWith, visible, enrollmentPolicy());
      }
      return json(res, 200, { ...data, machines: visible, ...(fleet?.length ? { fleet } : {}) });
    } catch {
      return json(res, session === active ? 503 : 401);
    }
  }
  if (p === "/pocket/apk" && req.method === "GET") {
    const active = session,
      key = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(req.headers.authorization || "")?.[1];
    if (
      !active ||
      (active.expires != null && active.expires <= Date.now()) ||
      !matches(active, key)
    )
      return json(res, 401);
    const info = apkStore.current();
    if (!info || info.versionCode <= 0) return json(res, 404, { error: "安装包暂不可用" });
    let bytes;
    try {
      bytes = verifiedApkBytes(info);
    } catch {
      return json(res, 404, { error: "安装包暂不可用" });
    }
    if (!bytes) return json(res, 404, { error: "安装包校验失败" });
    active.seen = Date.now();
    if (relay) tunnel.observed();
    res.writeHead(200, {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Disposition": `attachment; filename="${info.fileName}"`,
      "Content-Length": info.size,
      "X-Pocket-Sha256": info.sha256,
      "X-Pocket-Version-Code": String(info.versionCode),
      "X-Pocket-Version-Name": info.versionName,
    });
    res.end(bytes);
    return;
  }
  if (!authorized(req)) return json(res, 401);
  if (relay) tunnel.observed();
  session.seen = Date.now();
  if (p === "/pocket/status" || !session.via) session.via = relay ? "中转" : "直连";
  if (p === "/pocket/status" && req.method === "GET")
    return json(res, 200, { ...(await observe(session)), direct: lan.direct });
  if (p === "/pocket/" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    res.end(panel);
    return;
  }
  const { origin, port, cookie } = await destination(session);
  if (p === "/pocket/artifacts" || p.startsWith("/pocket/artifacts/"))
    return preview(req, res, { url, origin, cookie });
  if (!approved(p, req.method)) return json(res, 403);
  if (serveMobile(req, res, p)) return;
  forward(req, res, port, cookie);
}
function listen(relay, ip) {
  const tls = relay ? buildCert(publicHost) : lanCert(ip);
  const server = NodeHttps.createServer(
    {
      ...tls,
      handshakeTimeout: 8000,
      headersTimeout: 15000,
      requestTimeout: 45000,
      maxHeaderSize: 32768,
    },
    (req, res) => {
      serve(req, res, relay).catch((e) => {
        if (res.headersSent) res.destroy();
        else json(res, [401, 403].includes(e.statusCode) ? e.statusCode : 502);
      });
    },
  );
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 75000;
  server.keepAliveTimeoutBuffer = 1500;
  server.maxConnections = 96;
  let refreshed = Date.now();
  const rotation = setInterval(() => {
    if (Date.now() - refreshed < 60 * DAY) return;
    try {
      server.setSecureContext(relay ? buildCert(publicHost) : lanCert(ip));
      refreshed = Date.now();
    } catch {
      note("连接证书暂未更新，稍后将自动重试。");
    }
  }, 3600000).unref();
  server.once("close", () => clearInterval(rotation));
  server.on("upgrade", async (req, sock, head) => {
    const url = address(req, relay);
    if (url?.pathname.startsWith("/pocket/peer/")) {
      if (quitting || url.search) return sock.destroy();
      return peerChannels.accept(req, sock, head);
    }
    if (
      !authorized(req) ||
      url?.pathname !== "/ws" ||
      req.method !== "GET" ||
      req.headers.upgrade?.toLowerCase() !== "websocket"
    )
      return sock.destroy();
    if (relay) tunnel.observed();
    const until = accessToken(req) === session.token ? session.until : session.previousUntil;
    const deadline = setTimeout(() => sock.destroy(), Math.max(1, until - Date.now()));
    sock.once("close", () => clearTimeout(deadline));
    sockets.add(sock);
    sock.once("close", () => sockets.delete(sock));
    try {
      const { port, cookie } = await destination(session);
      if (!sock.destroyed) upgrade(req, sock, head, port, cookie);
    } catch {
      sock.destroy();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(relay ? 43774 : lanPort, relay ? "127.0.0.1" : ip, () => resolve(server));
  });
}
try {
  environment = await desktopEnvironment(backend().origin);
  const restored = restore(recordPath, environment);
  if (restored.record) {
    session = { ...restored.record, history: createHistory() };
    note("已保留配对，解除授权前保持有效。可在天枢「设置 → 连接」或本页管理。");
  } else if (restored.reason === "env_mismatch") {
    note("检测到本机天枢环境已重建，已清除旧配对记录，请重新扫码配对。");
  } else if (restored.reason === "corrupt") {
    note("旧配对记录已损坏并已清除，请重新扫码配对。");
  }
  await lan.start();
  if (allowRelay) servers.push(await listen(true));
} catch (e) {
  console.error(
    e.code === "EADDRINUSE"
      ? "入口已在运行或端口被占用。请查看原来的终端窗口。"
      : "无法启动。请先在电脑上打开天枢，并检查当前 Wi-Fi。",
  );
  process.exit(1);
}
console.log(lan.direct ? "局域网入口已启动。" : "等待局域网连接。");
if (!lan.direct) reset();
function stop() {
  if (quitting) return;
  if (busy) {
    code = null;
    return setTimeout(stop, 500);
  }
  quitting = true;
  peerChannels.close();
  code = null;
  management?.close();
  lan.stop();
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  download.close();
  stopTunnel();
  for (const ws of sockets) ws.destroy();
  Promise.allSettled([revoking, session?.pending]).finally(() => process.exit(0));
}
management = await openPanel({
  getState,
  reset,
  stop,
  setRelay,
  download,
  setAuto,
  setShare,
  setMachines: (items) => {
    machines = phoneMachines(items);
    peerChannels.prune();
  },
  unpair: () => {
    expire();
    reset();
  },
  port: test ? 43918 : 43775,
});
if (session) {
  if (session.expires != null && session.expires <= Date.now()) {
    expire();
    reset();
  } else startTunnel();
}
const panelUrl = priv + (test ? "qa-panel.url" : "panel.url");
NodeFS.writeFileSync(panelUrl, management.url, { mode: 0o600 });
if (!test && process.argv.includes("--open"))
  NodeChildProcess.spawn("/usr/bin/open", [management.url], { stdio: "ignore" });
if (process.stdin.isTTY) {
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", () => {
    if (!session) reset();
    else console.log("手机已完成配对。请按 Control + C 结束本次连接。");
  });
}
setInterval(() => {
  if (session && session.expires != null && Date.now() >= session.expires) expire();
  else if (code && Date.now() >= until) {
    code = null;
    note("二维码已过期。请在配对页重新生成二维码。");
  }
}, 1000).unref();
setInterval(async () => {
  const active = session;
  const grant = active?.desktop;
  if (active?.target && grant.expires > Date.now())
    try {
      const { origin, cookie } = await destination(active);
      if (
        !(await validSession(origin, cookie)) &&
        session === active &&
        grant === active.desktop &&
        grant.expires > Date.now()
      )
        expire();
    } catch {}
}, 60000).unref();
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(sig, stop);
