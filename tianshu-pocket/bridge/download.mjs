import * as NodeHttp from "node:http";
import { verifiedApkBytes } from "./apk.mjs";
import * as NodeCrypto from "node:crypto";
import QRCode from "qrcode";

// Never mount the unauthenticated QR APK server on the paired API or public tunnel.
export function apkDownload({ resolveApk, getIp, allow, lifetime = 600000 }) {
  let current, opening;
  function close() {
    const old = current;
    if (!old) return;
    current = undefined;
    clearTimeout(old.timer);
    old.server.close();
    old.server.closeAllConnections();
  }
  async function open() {
    const target = typeof resolveApk === "function" ? resolveApk() : null;
    if (!target) throw Error("安装清单无效。");
    const downloadName = target.fileName;
    const bytes = verifiedApkBytes(target);
    if (!bytes) throw Error("安装包校验失败。");
    const ip = getIp();
    if (!ip) throw Error("请先连接局域网。");
    close();
    const path =
      "/android/" + NodeCrypto.randomBytes(18).toString("base64url") + "/" + downloadName;
    const until = Date.now() + lifetime,
      sha = target.sha256;
    const server = NodeHttp.createServer(
      { requestTimeout: 10000, headersTimeout: 6000, maxHeaderSize: 8192 },
      (req, res) => {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Content-Type-Options", "nosniff");
        if (
          !allow(req.socket.remoteAddress) ||
          req.headers.host !== host ||
          req.url !== path ||
          !["GET", "HEAD"].includes(req.method) ||
          Date.now() >= until ||
          getIp() !== ip
        ) {
          res.writeHead(404);
          return res.end();
        }
        res.writeHead(200, {
          "Content-Type": "application/vnd.android.package-archive",
          "Content-Disposition": `attachment; filename="${downloadName}"`,
          "Content-Length": bytes.length,
        });
        res.end(req.method === "GET" ? bytes : undefined);
      },
    );
    server.maxConnections = 6;
    let host;
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, ip, resolve);
    });
    host = ip + ":" + server.address().port;
    current = { server, timer: setTimeout(close, lifetime).unref() };
    try {
      const svg = await QRCode.toString("http://" + host + path, {
        type: "svg",
        margin: 4,
        errorCorrectionLevel: "M",
      });
      return {
        until,
        sha,
        image: "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"),
      };
    } catch (err) {
      close();
      throw err;
    }
  }
  return {
    open() {
      return (opening ??= open().finally(() => {
        opening = null;
      }));
    },
    close,
  };
}
