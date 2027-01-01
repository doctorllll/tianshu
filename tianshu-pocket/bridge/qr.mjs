import * as NodeHttp from "node:http";
import * as NodeCrypto from "node:crypto";
import QRCode from "qrcode";

const random = () => NodeCrypto.randomBytes(32).toString("base64url");
const equal = (value, expected) =>
  typeof value === "string" &&
  Buffer.byteLength(value) === Buffer.byteLength(expected) &&
  NodeCrypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected));
const safeAddress = (value) => {
  if (value === "") return true;
  if (
    typeof value !== "string" ||
    value.length > 350 ||
    !/^https:\/\/(?:[a-z0-9.-]+|\[[\da-f:]+\]):[1-9]\d{0,4}$/i.test(value)
  )
    return false;
  try {
    return !!new URL(value).hostname;
  } catch {
    return false;
  }
};
function safeMessage(value) {
  if (
    typeof value !== "string" ||
    /ts1:|password|token|credential|:\/\/\S+@|[A-Za-z0-9_-]{40,}/i.test(value)
  )
    return "";
  return value.slice(0, 150);
}

function interact() {
  const $ = (id) => document.getElementById(id);
  let token = location.hash.slice(1);
  try {
    if (token) {
      sessionStorage.setItem("panel", token);
      history.replaceState(null, "", "/");
    } else token = sessionStorage.getItem("panel");
  } catch {}
  let apkExpiry = 0,
    current = null,
    version = "",
    timer,
    busy = false,
    dirty = false,
    finished = false;
  const hide = () => {
    $("qr").hidden = true;
    $("qr").removeAttribute("src");
    $("hint").hidden = false;
    version = "";
  };
  function unavailable(message) {
    hide();
    current = null;
    $("status").textContent = "已断开";
    $("status").className = "dim";
    $("symbol").textContent = "—";
    $("reason").textContent = message;
    $("title").textContent = "入口暂不可用";
    $("subtitle").textContent = "请关闭此窗口，再从天枢左下角「手机连接」打开。";
    $("timer").textContent = "";
    $("count").textContent = "";
    $("message").textContent = "";
    $("reset").disabled = true;
    $("edit").disabled = true;
  }
  function count() {
    if (apkExpiry) {
      const left = Math.max(0, Math.ceil((apkExpiry - Date.now()) / 1000));
      $("apkTime").textContent = left
        ? Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
        : "下载码已过期";
      if (!left) {
        $("apk").hidden = true;
        $("apkHint").hidden = false;
        apkExpiry = 0;
      }
    }
    if (!current) return;
    const until = Number(current.paired ? current.expires : current.until);
    const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    if (!current.paired && (!seconds || !current.version)) {
      hide();
      $("timer").textContent = "";
      $("count").textContent = "";
      if (!current.busy) {
        $("symbol").textContent = "↻";
        $("reason").textContent = "请重新生成二维码";
        $("status").textContent = "等待刷新";
        $("status").className = "dim";
      }
      return;
    }
    $("timer").textContent = current.paired
      ? until
        ? "未连接失效日"
        : "授权期限"
      : "二维码有效期";
    $("count").textContent = current.paired
      ? until
        ? new Date(until).toLocaleString("zh-CN", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })
        : "长期有效"
      : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }
  function draw(state) {
    if (current && current.direct !== state.direct) {
      apkExpiry = 0;
      $("apk").hidden = true;
      $("apkHint").hidden = false;
      $("apkTime").textContent = "网络已改变，请刷新下载码";
    }
    current = state;
    const { paired, busy: waiting } = state;
    $("title").textContent = paired ? "手机已配对" : waiting ? "正在验证手机" : "用手机扫码连接";
    $("subtitle").textContent = paired
      ? "解除授权前保持配对。可在天枢「设置 → 连接」或本页管理已配对设备。"
      : "让手机与电脑连接同一局域网扫码配对。无官方云服务，外出使用需自建中转。";
    $("status").textContent = paired ? "已配对" : waiting ? "验证中" : "等待扫码";
    $("status").className = paired ? "ok" : "";
    $("symbol").textContent = paired ? "✓" : "…";
    $("reason").textContent = paired
      ? "配对成功，二维码已失效"
      : waiting
        ? "正在确认配对，请稍候"
        : "正在准备二维码";
    if (paired || waiting || !state.version || state.until <= Date.now()) hide();
    else if (state.image) {
      $("qr").src = state.image;
      $("qr").hidden = false;
      $("hint").hidden = true;
      version = state.version;
    }
    $("startup").checked = !!state.autoStart;
    $("machineRow").hidden = !paired;
    $("shareMachines").checked = !!state.shareMachines;
    $("machineCount").textContent = String(state.machineCount ?? 0);
    $("machineInfo").textContent = !state.shareMachines
      ? "共享已关闭。重新配对后需为新手机单独确认授权。"
      : state.enrollmentCount
        ? "其中 " +
          state.enrollmentCount +
          " 台可自动配对。手机优先直连，无法直连时可经本机转接。关闭共享将停止发现和转接，已取得的独立授权仍有效。"
        : "已共享电脑名称和地址。当前手机没有可用的自动配对授权。";
    $("unpair").hidden = !paired;
    $("device").hidden = !paired;
    $("connection").hidden = !paired;
    if (paired) {
      const stale = !state.lastSeen || Date.now() - state.lastSeen > 90000;
      $("connection").textContent = stale
        ? "等待手机恢复连接"
        : (state.route || "已连接") +
          " · " +
          new Date(state.lastSeen).toLocaleTimeString("zh-CN", { hour12: false });
      $("status").textContent = stale ? "已配对 · 暂无心跳" : "已连接 · " + state.route;
    }
    $("direct").textContent = state.direct || "暂不可用";
    $("relay").textContent = !state.relay
      ? "仅局域网"
      : state.tunnelReady
        ? "中转已验证"
        : paired
          ? state.managed
            ? "正在检测或恢复中转"
            : "使用自设中转"
          : "已设置备用中转";
    $("message").textContent = state.message || "";
    if ($("apkVer"))
      $("apkVer").textContent = state.versionName ? "安卓 " + state.versionName : "安卓客户端";
    $("reset").hidden = paired;
    $("reset").disabled = waiting || !state.direct;
    $("edit").disabled = paired || waiting;
    $("lock").hidden = !paired;
    if (!dirty && document.activeElement !== $("address")) $("address").value = state.relay || "";
    count();
  }
  async function call(action = "state") {
    if (finished) return;
    if (busy) {
      if (action !== "state") setTimeout(() => call(action), 200);
      return;
    }
    if (!token) {
      unavailable("请使用本次启动时打开的页面");
      return;
    }
    busy = true;
    clearTimeout(timer);
    if (action !== "state") $("feedback").textContent = "";
    try {
      const response = await fetch("/control", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          version,
          ...(action === "relay" ? { relay: $("address").value.trim() } : {}),
          ...(["stop", "unpair"].includes(action) ? { confirm: true } : {}),
          ...(action === "shareMachines" ? { enabled: $("shareMachines").checked } : {}),
          ...(action === "startup" ? { enabled: $("startup").checked } : {}),
        }),
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 403) {
        finished = true;
        unavailable("本次配对页面已失效");
        return;
      }
      const data = await response.json();
      if (!response.ok) {
        $("feedback").textContent = data.error || "操作未完成，请重试。";
        return;
      }
      if (action === "download") {
        apkExpiry = data.until;
        $("apk").src = data.image;
        $("apk").hidden = false;
        $("apkHint").hidden = true;
        $("digest").textContent = data.sha;
        count();
        return;
      }
      if (action === "closeDownload") return;
      if (action === "stop") {
        finished = true;
        unavailable("随行入口已停止");
        $("title").textContent = "服务已停止";
        $("stop").disabled = true;
        try {
          sessionStorage.removeItem("panel");
        } catch {}
        return;
      }
      if (action === "relay") {
        dirty = false;
        $("feedback").textContent = "已保存。请使用当前二维码配对。";
      }
      draw(data);
    } catch {
      unavailable("暂时无法连接本机入口");
    } finally {
      busy = false;
      if (!finished) timer = setTimeout(() => call(), 1500);
    }
  }
  function tab(apk) {
    $("getApp").hidden = !apk;
    $("pairPhone").hidden = apk;
    $("download").setAttribute("aria-pressed", String(apk));
    $("pair").setAttribute("aria-pressed", String(!apk));
    if (apk && !apkExpiry) call("download");
    if (!apk && apkExpiry) {
      apkExpiry = 0;
      $("apk").hidden = true;
      $("apkHint").hidden = false;
      $("apkTime").textContent = "";
      call("closeDownload");
    }
  }
  $("download").onclick = () => tab(true);
  $("pair").onclick = $("installed").onclick = () => tab(false);
  $("refreshApk").onclick = () => call("download");
  $("unpair").onclick = () => {
    if (confirm("确定解除这台手机的授权？手机将断开，可重新扫码连接。")) call("unpair");
  };
  $("shareMachines").onchange = () => call("shareMachines");
  $("startup").onchange = () => call("startup");
  $("address").oninput = () => {
    dirty = true;
  };
  $("form").onsubmit = (e) => {
    e.preventDefault();
    call("relay");
  };
  $("reset").onclick = () => call("reset");
  $("stop").onclick = () => {
    if (confirm("停止服务会保留配对。若要取消信任，请选择「解除手机授权」。确定停止？"))
      call("stop");
  };
  setInterval(count, 300);
  call();
}

function page(nonce) {
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>连接手机 · 天枢随行</title><style>' +
    css +
    "</style></head><body>" +
    '<main><header><div class="brand"><span class="logo">✦</span>天枢随行</div><span id="status">正在连接</span></header>' +
    '<nav><button id="pair" aria-pressed="true">连接手机</button><button id="download" aria-pressed="false">下载安卓客户端</button></nav>' +
    '<section id="getApp" hidden><div class="code"><img id="apk" alt="安卓安装包下载码" hidden><div id="apkHint">请刷新下载码</div></div>' +
    '<aside><h1>安装天枢随行</h1><p><span id="apkVer">安卓客户端</span> · 使用手机相机或浏览器扫码下载。升级时请直接覆盖安装，已配对后也可在手机端一键更新。</p><div class="time"><span>下载码有效期</span><strong id="apkTime"></strong></div>' +
    '<button id="installed">已安装，去配对</button><button id="refreshApk">刷新下载码</button><p class="fine">请在同一可信局域网下载。此码只提供安装包，不包含配对凭据。切回配对页时停止下载服务，请先等下载完成。</p>' +
    '<p class="fine">安装包校验值</p><code id="digest"></code></aside></section>' +
    '<section id="pairPhone"><div class="code"><img id="qr" alt="请用天枢随行扫码" hidden><div id="hint"><b id="symbol">…</b><span id="reason">正在准备二维码</span></div></div>' +
    '<aside><h1 id="title">用手机扫码连接</h1><p id="subtitle">正在连接本机天枢，请稍候。</p>' +
    '<div class="time"><span id="timer"></span><strong id="count"></strong></div><button id="reset" disabled>重新生成二维码</button>' +
    '<button id="unpair" hidden>解除手机授权</button><dl><dt id="device" hidden>安卓手机</dt><dd id="connection" hidden></dd><dt>局域网直连</dt><dd id="direct">—</dd><dt>外网连接</dt><dd id="relay">—</dd></dl>' +
    '<p class="fine">仅在自己的手机上扫码。已配对的手机可查看项目文件、发起任务和审批。请勿转发二维码。</p><p id="message" role="status"></p></aside></section>' +
    '<div id="machineRow" hidden><label class="auto"><input id="shareMachines" type="checkbox">让本次配对的手机发现私网电脑（<span id="machineCount">0</span>）</label>' +
    '<p class="fine" id="machineInfo"></p></div>' +
    '<label class="auto"><input id="startup" type="checkbox">打开天枢时自动启动手机连接服务</label>' +
    '<details><summary>备用中转设置</summary><form id="form"><fieldset id="edit" disabled>' +
    '<label for="address">直连失败时使用的中转地址</label><div class="row"><input id="address" placeholder="留空只使用局域网" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="350"><button>保存设置</button></div></fieldset>' +
    '<p>无官方云服务。仅在当前电脑账号保存，留空只使用局域网。外出使用需自行在自有服务器部署加密透明中转，地址须与证书匹配。请勿向他人展示配对码。</p><p id="lock" hidden>修改中转地址前，请先解除手机授权。</p></form></details>' +
    '<p id="feedback" role="alert"></p><footer><span>可关闭本窗口。外出时请保持电脑唤醒，天枢运行。</span><button id="stop">停止服务</button></footer></main>' +
    '<script nonce="' +
    nonce +
    '">(' +
    interact.toString() +
    ")()</script></body></html>"
  );
}
const css =
  "nav{display:flex;gap:4px;background:#e1ebe9;width:fit-content;padding:4px;margin:0 0 14px;border-radius:13px}nav button,#refreshApk{background:transparent;color:#4a6261;padding:7px 16px}nav [aria-pressed=true]{background:white;color:#096555;box-shadow:0 1px 4px #153d3620}#unpair{width:100%;background:#f9e9e7;color:#9c3630}#digest{display:block;overflow-wrap:anywhere;font-size:12px;color:var(--muted)}.auto{display:flex;align-items:center;gap:8px;margin:15px 0}.auto input{flex:none;width:16px;height:16px;accent-color:#096555}" +
  ':root{font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",system-ui,sans-serif;color:#192f34;background:#f1f5f5;--green:#096555;--rule:#dce6e4;--muted:#596f73}' +
  "*{box-sizing:border-box}body{margin:0;padding:20px 18px}main{margin:auto;max-width:868px}header,footer,.brand,.row,.time{display:flex;align-items:center;justify-content:space-between;gap:12px}header{padding:0 3px 15px}.brand{font-size:20px;font-weight:650}.logo{display:grid;place-items:center;color:white;border-radius:11px;background:var(--green);width:36px;height:36px;font-size:25px}" +
  "#status{background:#fff4d9;color:#75531a;padding:5px 13px;font-size:13px;border-radius:20px}#status.ok{background:#dbf1e6;color:var(--green)}#status.dim{background:#e1e8ea;color:var(--muted)}section{background:white;border:1px solid var(--rule);border-radius:24px;box-shadow:0 8px 32px #204c4510;display:grid;grid-template-columns:1fr 1fr;align-items:center;padding:20px;gap:24px}" +
  ".code{width:100%;aspect-ratio:1;display:grid;place-items:center;border:1px solid var(--rule);border-radius:16px;overflow:hidden}img{display:block;width:100%;height:auto}#hint{text-align:center;color:var(--muted)}#symbol{display:block;font-size:56px;font-weight:400;color:var(--green)}[hidden]{display:none!important}aside{padding:12px 16px 12px 0}h1{margin:0 0 8px;font-size:clamp(23px,3vw,31px);letter-spacing:-.6px}p{margin:6px 0;color:var(--muted);overflow-wrap:anywhere}" +
  ".time{margin:20px 0 10px;min-height:26px}.time strong{font-size:19px;font-variant-numeric:tabular-nums;color:var(--green)}button,input{font:inherit}button{cursor:pointer;border:0;color:white;background:var(--green);border-radius:10px;padding:10px 16px;font-weight:550}button:hover{filter:brightness(.93)}:disabled{opacity:.55;cursor:default}#reset{width:100%}dl{display:grid;grid-template-columns:auto 1fr;gap:7px;margin:20px 0;padding:15px 0;border-block:1px solid var(--rule);font-size:13px}dt{color:var(--muted)}dd{margin:0;text-align:right;overflow-wrap:anywhere}.fine,form p,footer,#message{font-size:13px}" +
  "details{background:white;border:1px solid var(--rule);border-radius:15px;margin-top:16px}summary{cursor:pointer;padding:15px 20px;font-weight:550}form{padding:0 20px 12px}fieldset{padding:0;margin:0;border:0;min-width:0}label{font-size:14px}.row{margin:6px 0}input{padding:10px 12px;border:1px solid #b6c9c8;border-radius:10px;min-width:0;flex:1}footer{padding:8px 4px;color:var(--muted)}#stop{background:transparent;color:#a43c32;white-space:nowrap}#feedback,#message,#lock{color:#915427}" +
  "@media(max-width:720px){section{grid-template-columns:1fr;gap:10px;padding:13px}.code{max-width:420px;margin:auto}aside{padding:12px}.row{flex-wrap:wrap}}";

export async function openPanel({
  getState,
  reset,
  stop,
  setRelay,
  download,
  setAuto,
  setShare,
  setMachines,
  unpair,
  port = 43775,
}) {
  const host = "127.0.0.1:" + port,
    origin = "http://" + host;
  const secret = random(),
    url = origin + "/#" + secret;
  let cache,
    updating = false;
  async function snapshot(version) {
    let state = getState();
    const active = (x) => !x.busy && !x.paired && x.qr && x.until > Date.now();
    if (active(state) && cache?.text !== state.qr) {
      const text = state.qr;
      const svg = await QRCode.toString(text, {
        type: "svg",
        margin: 4,
        errorCorrectionLevel: "M",
      });
      const latest = getState();
      if (active(latest) && latest.qr === text)
        cache = {
          text,
          version: random(),
          image: "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"),
        };
      state = latest;
    }
    if (!active(state) || cache?.text !== state.qr) cache = null;
    return {
      direct: safeMessage(state.direct),
      relay: safeAddress(state.relay) ? state.relay : "",
      homeId: state.homeId,
      paired: !!state.paired,
      busy: !!state.busy,
      tunnelReady: !!state.tunnelReady,
      autoStart: !!state.autoStart,
      shareMachines: !!state.shareMachines,
      machineCount: state.machineCount ?? 0,
      enrollmentCount:
        state.shareMachines && Number.isSafeInteger(state.enrollmentCount)
          ? Math.max(0, Math.min(state.machineCount ?? 0, state.enrollmentCount))
          : 0,
      managed: !!state.managed,
      route: safeMessage(state.route),
      lastSeen: state.lastSeen || 0,
      versionName: state.versionName,
      versionCode: Number.isInteger(state.versionCode) ? state.versionCode : 0,
      bridgeFingerprint: typeof state.bridgeFingerprint === "string" ? state.bridgeFingerprint : "",
      until: state.until || 0,
      expires: state.expires || 0,
      message: safeMessage(state.message),
      version: cache?.version || "",
      ...(cache && cache.version !== version ? { image: cache.image } : {}),
    };
  }

  async function handle(req, res) {
    const nonce = NodeCrypto.randomBytes(18).toString("base64");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; connect-src 'self'; img-src data:; script-src 'nonce-" +
        nonce +
        "'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    );
    function json(status, data = {}, ended) {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data), ended);
    }
    const h = req.headers;
    if (
      h.host !== host ||
      (h.origin !== undefined && h.origin !== origin) ||
      (h["sec-fetch-site"] && !["same-origin", "none"].includes(h["sec-fetch-site"]))
    )
      return json(403);
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(page(nonce));
    }
    if (
      req.method !== "POST" ||
      req.url !== "/control" ||
      h.origin !== origin ||
      !equal(h.authorization, "Bearer " + secret)
    )
      return json(403);
    if (h["content-type"] !== "application/json" || !(Number(h["content-length"]) <= 2048))
      return json(400);
    let input;
    try {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      input = JSON.parse(Buffer.concat(parts).toString());
    } catch {
      return json(400);
    }
    if (!input || typeof input.action !== "string") return json(400);
    if (input.action === "download") {
      if (!download || !getState().direct) return json(409, { error: "请连接局域网后重试。" });
      try {
        return json(200, await download.open());
      } catch {
        return json(409, { error: "安装包暂不可用，请检查随行程序。" });
      }
    }
    if (input.action === "closeDownload") {
      download?.close();
      return json(200, { closed: true });
    }
    if (input.action === "machines") {
      if (!setMachines || !Array.isArray(input.machines) || input.machines.length > 12)
        return json(400);
      setMachines(input.machines);
      return json(200, { accepted: true });
    }
    if (input.action === "shareMachines") {
      if (!setShare || !getState().paired || typeof input.enabled !== "boolean") return json(409);
      try {
        setShare(input.enabled);
      } catch {
        return json(409, { error: "保存失败，请检查本机配对。" });
      }
      return json(200, await snapshot(input.version));
    }
    if (input.action === "startup") {
      if (typeof input.enabled !== "boolean" || !setAuto) return json(400);
      setAuto(input.enabled);
      return json(200, await snapshot(input.version));
    }
    if (input.action === "unpair") {
      if (!input.confirm || !getState().paired || !unpair)
        return json(409, { error: "当前没有已配对的手机。" });
      await unpair();
      return json(200, await snapshot(""));
    }
    if (input.action === "stop") {
      if (input.confirm !== true) return json(400);
      return json(200, { stopped: true }, () =>
        Promise.resolve()
          .then(stop)
          .catch(() => {}),
      );
    }
    if (input.action !== "state") {
      const state = getState();
      if (state.paired || state.busy || updating)
        return json(409, { error: "手机已配对或正在连接，请稍后确认。" });
      updating = true;
      try {
        if (input.action === "reset") await reset();
        else if (input.action === "relay") {
          if (!safeAddress(input.relay))
            return json(400, {
              error: "请输入 https://主机:端口，或留空。不要填写路径、账号或密码。",
            });
          await setRelay(input.relay);
        } else return json(400);
      } catch (error) {
        return json(400, { error: safeMessage(error?.message) || "操作失败，请检查设置后重试。" });
      } finally {
        updating = false;
      }
    }
    return json(200, await snapshot(input.version));
  }
  const server = NodeHttp.createServer(
    { requestTimeout: 9000, headersTimeout: 6000, maxHeaderSize: 8192 },
    (req, res) => {
      handle(req, res).catch(() => {
        if (res.headersSent) return res.destroy();
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end('{"error":"本机暂时无法生成二维码，请重新生成。"}');
      });
    },
  );
  server.maxConnections = 12;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    url,
    close() {
      cache = null;
      server.close();
      server.closeAllConnections();
    },
  };
}
