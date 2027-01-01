import * as NodeHttp from "node:http";
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeFS from "node:fs";
import { authHeaders } from "./session.mjs";
const phone = new URL("./phone.css", import.meta.url);
const chinese = new URL("./phone-zh.js", import.meta.url);
// Never let documents, previews, configuration or authenticated API data enter
// the disk cache. Only reuse content-addressed public files from the web build.
const versionedAsset =
  /^\/assets\/[a-zA-Z0-9_$~.-]+-[a-zA-Z0-9_-]{8}\.(?:js|mjs|css|woff2?|otf|ttf|wasm|png|avif|webp)$/;
const publicTypes =
  /^(?:(?:application|text)\/javascript|text\/css|font\/(?:woff2?|otf|ttf)|application\/wasm|image\/(?:png|avif|webp))(?:;|$)/i;
function immutableClientFile(req, r) {
  if (
    req.method !== "GET" ||
    r.statusCode !== 200 ||
    !versionedAsset.test(req.url) ||
    req.headers.range
  )
    return false;
  const cache = (r.headers["cache-control"] || "")
    .toLowerCase()
    .split(",")
    .map((v) => v.trim());
  return (
    !r.headers["content-disposition"] &&
    !r.headers["set-cookie"] &&
    publicTypes.test(r.headers["content-type"] || "") &&
    cache.includes("public") &&
    cache.includes("immutable") &&
    !cache.some((v) => /^(?:no-store|private|no-cache)(?:=|$)/.test(v))
  );
}
export function phonePage(html) {
  // The desktop animation is independent of React and intentionally adds a
  // several-second delay. Remove only the fixed launch element and script;
  // the renderer, user messages and file previews are not changed.
  return html
    .replace(/<html[^>]*>/i, '<html lang="zh-CN">')
    .replace(/<title>Tianshu(?: \(Beta\))?<\/title>/i, "<title>天枢随行</title>")
    .replace(
      /<!-- The launch intro runs before the app bundle; see public\/boot-intro\.js\. -->/,
      "",
    )
    .replace(/<script\s+src=["']\/boot-intro\.js["']\s*>\s*<\/script>/gi, "")
    .replace(/<div id="boot-shell-card"[^>]*>\s*<img id="boot-shell-logo"[^>]*>\s*<\/div>/i, "")
    .replace(
      "<head>",
      () =>
        "<head>" +
        (NodeFS.existsSync(chinese)
          ? "<script>" + NodeFS.readFileSync(chinese, "utf8") + "</script>"
          : ""),
    )
    .replace(
      "</head>",
      () =>
        "<style>#boot-shell-card{display:none!important}" +
        NodeFS.readFileSync(phone, "utf8") +
        "</style></head>",
    );
}
const signedPath = /^\/api\/assets\/([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]{43})\/([^/?#]+)$/;
const apiGet =
  /^\/api\/(?:auth\/session$|orchestration\/(?:shell$|threads\/[^/]+(?:\/(?:transcript|bounded|history))?$)|projects$|(?:attachments|files|avatars|project-icons|project-icon)\/)/;
const apiPost = /^\/api\/auth\/websocket-ticket(?:\/[a-z0-9_-]+)?$/i;
const headersAllowed = new Set([
  "accept",
  "accept-encoding",
  "content-type",
  "content-length",
  "user-agent",
  "range",
  "accept-language",
  "origin",
  "sec-fetch-site",
  "x-t3-orchestration-protocol",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
  "sec-websocket-extensions",
]);
export function approved(path, method) {
  if (method === "POST")
    return (
      apiPost.test(path) ||
      /^\/api\/attachments\/upload\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(path)
    );
  if (!["GET", "HEAD"].includes(method)) return false;
  if (path.startsWith("/api/")) return apiGet.test(path) || !!assetPermit(path);
  if (path.startsWith("/.well-known/")) return path === "/.well-known/t3/environment";
  if (/^\/(?:mcp|auth|oauth|hooks|ws|pocket|artifact-wall)(?:\/|$)/i.test(path)) return false;
  return true;
}
function opts(req, port, cookie, upgrade = false) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (headersAllowed.has(k)) headers[k] = v;
  headers.host = req.headers.host;
  headers["accept-language"] = "zh-CN,zh;q=0.9";
  headers["x-forwarded-host"] = headers.host;
  headers["x-forwarded-proto"] = "https";
  const ip = req.socket.remoteAddress;
  headers["x-forwarded-for"] = NodeNet.isIP(ip) && ip !== "127.0.0.1" ? ip : "192.0.2.1";
  Object.assign(headers, authHeaders(cookie));
  if (upgrade) Object.assign(headers, { connection: "Upgrade", upgrade: "websocket" });
  const url = new URL(req.url, "https://" + headers.host);
  if (upgrade) {
    url.searchParams.delete("wsTicket");
    url.searchParams.delete("dpop");
  } else if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/assets/"))
    headers["accept-encoding"] = "identity";
  return {
    method: req.method,
    host: "127.0.0.1",
    port,
    path: url.pathname + url.search,
    headers,
    agent: false,
  };
}
export function forward(req, res, port, cookie) {
  res.setHeader("Cache-Control", "private, no-store");
  const path = req.url.split("?")[0];
  if (!approved(path, req.method)) return refuse(res);
  if (path.startsWith("/api/assets/"))
    return forwardAsset(req, res, port, cookie, assetPermit(path));
  const out = NodeHttp.request(opts(req, port, cookie), (r) => {
    const headers = {};
    for (const k of [
      "content-type",
      "content-length",
      "content-encoding",
      "content-range",
      "accept-ranges",
      "content-disposition",
      "vary",
      "content-security-policy",
    ])
      if (r.headers[k]) headers[k] = r.headers[k];
    if (immutableClientFile(req, r))
      headers["cache-control"] = "private, max-age=31536000, immutable";
    if (r.statusCode >= 300 && r.statusCode < 400 && r.statusCode !== 304) {
      r.resume();
      res.writeHead(403);
      return res.end();
    }
    if (!req.url.startsWith("/api/") && headers["content-type"]?.includes("text/html")) {
      headers["content-security-policy"] =
        "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' wss://" +
        req.headers.host +
        " blob: data:; base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'";
      if (!headers["content-encoding"] && NodeFS.existsSync(phone) && req.method === "GET") {
        delete headers["content-length"];
        res.writeHead(r.statusCode, headers);
        let html = "";
        r.setEncoding("utf8")
          .on("data", (t) => {
            html += t;
            if (html.length > 1024 * 1024) r.destroy();
          })
          .once("end", () => res.end(phonePage(html)))
          .on("error", () => res.destroy());
        return;
      }
    }
    res.writeHead(r.statusCode, headers);
    r.on("error", () => res.destroy());
    r.pipe(res);
  });
  out.setTimeout(40000, () => out.destroy());
  out.on("error", () => {
    if (res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(502);
    res.end();
  });
  res.on("close", () => out.destroy());
  req.pipe(out);
}
export function upgrade(req, socket, head, port, cookie) {
  const out = NodeHttp.request(opts(req, port, cookie, true));
  const end = () => {
    socket.destroy();
    out.destroy();
  };
  socket.on("error", end).on("close", () => out.destroy());
  out.on("error", end).on("response", (r) => {
    r.resume();
    end();
  });
  out.setTimeout(10000, end);
  out.on("upgrade", (r, up, buf) => {
    up.setTimeout(0);
    socket.setTimeout(0);
    for (const peer of [up, socket]) {
      peer.setKeepAlive(true, 20000);
      peer.setNoDelay(true);
    }
    up.on("error", () => socket.destroy()).on("close", () => socket.destroy());
    socket.on("close", () => up.destroy());
    const lines = ["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade"];
    for (const k of ["sec-websocket-accept", "sec-websocket-protocol", "sec-websocket-extensions"])
      if (r.headers[k]) lines.push(k + ": " + r.headers[k]);
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (buf.length) socket.write(buf);
    if (head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  out.end();
}

// Only the paired desktop verifies the signature and opens a file. Interpreting the
// payload here only *narrows* that grant; no paths supplied by a client are opened.
const docs = new Map([
  ["pdf", "application/pdf"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["html", "text/html"],
  ["htm", "text/html"],
]);
const imageTypes = new Set(["image/avif", "image/png", "image/gif", "image/jpeg", "image/webp"]);
const imageGrants = new Set([
  "project-favicon",
  "project-favicon-external",
  "native-app-icon",
  "environment-theme-background",
  "tool-output-image",
  "github-media",
]);
const maxHtml = 4 * 1024 * 1024;
const maxDocument = 50 * 1024 * 1024;
const maxText = 8 * 1024 * 1024;
const textTypes = new Map([
  ["md", ["text/markdown", "text/x-markdown"]],
  ["markdown", ["text/markdown", "text/x-markdown"]],
  ["csv", ["text/csv", "application/csv"]],
  ["txt", []],
]);
const attachmentPattern =
  /^[a-z0-9_]+(?:-[a-z0-9_]+)*-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-([a-z0-9]{1,10}))?$/i;
function textType(ext, mime) {
  if (!textTypes.has(ext) || typeof mime !== "string") return false;
  const base = mime.toLowerCase().replace(/;\s*charset=(?:utf-8|"utf-8"|us-ascii)$/, "");
  return (
    base === "application/octet-stream" ||
    base === "text/plain" ||
    textTypes.get(ext).includes(base)
  );
}
const basename = (s) => (typeof s === "string" ? s.split(/[\\/]/).at(-1) : null);
function assetPermit(path) {
  if (path.length > 16384) return;
  const match = signedPath.exec(path);
  if (!match) return;
  try {
    const raw = Buffer.from(match[1], "base64url");
    if (raw.toString("base64url") !== match[1]) return;
    const claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    if (
      claims?.version !== 1 ||
      !Number.isSafeInteger(claims.expiresAt) ||
      claims.expiresAt <= Date.now() ||
      claims.renderIntent
    )
      return;
    const name = decodeURIComponent(match[3]);
    if (
      !name ||
      name === "." ||
      name === ".." ||
      /[\\/\x00-\x1f\x7f]/.test(name) ||
      /%25/i.test(match[3]) ||
      encodeURIComponent(name) !== match[3]
    )
      return;
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
    const text = textTypes.has(ext);
    const type = text ? "text/plain" : docs.get(ext);
    // Tianshu marks text attachments as downloads even when AttachmentFilePreview
    // explicitly requests inline. Permit only exact, extension-matched text files.
    if (claims.download && (!text || !["media-file-exact", "attachment"].includes(claims.kind)))
      return;
    if (text && name.startsWith(".")) return;
    switch (claims.kind) {
      // Desktop HTML URLs can otherwise name neighbouring files for page dependencies.
      case "workspace-file":
        if (type !== "text/html" || claims.entryFileName !== name) return;
        break;
      case "workspace-file-exact":
        if (basename(claims.relativePath) !== name) return;
        break;
      case "media-file-exact":
        if (basename(claims.filePath) !== name) return;
        break;
      case "attachment": {
        // The attachment store creates <thread>-<uuid>-<ext>.<ext>. Legacy
        // image IDs omit that extension suffix. Never infer text from a renamed binary.
        const id = claims.attachmentId;
        const stored = typeof id === "string" && attachmentPattern.exec(id);
        if (!stored || (claims.fileName ?? id + "." + ext) !== name) return;
        if (type && stored[1]?.toLowerCase() !== ext) return;
        if (text) {
          if (claims.mimeType && !textType(ext, claims.mimeType)) return;
        } else if (type && claims.mimeType !== type) return;
        break;
      }
      default:
        if (!imageGrants.has(claims.kind) || type) return;
    }
    // Extensionless icon and tool-image grants still need a safe upstream image MIME.
    if (
      !type &&
      !imageGrants.has(claims.kind) &&
      !["avif", "png", "gif", "jpg", "jpeg", "webp"].includes(ext)
    )
      return;
    return {
      ext,
      type,
      text,
      office: ["docx", "xlsx", "pptx"].includes(ext),
      download: claims.download === true,
    };
  } catch {
    return;
  }
}
function refuse(res, code = 403) {
  if (res.headersSent) return res.destroy();
  res.writeHead(code, {
    "Content-Length": "0",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  res.end();
}

// Reconstruct static HTML exclusively from known elements, escaped text and numeric
// table spans. No original attributes, CSS, links, scripts, forms, foreign elements or
// subresources survive. The child receives document bytes on stdin, never a path.
const plainHtml = String.raw`
from html.parser import HTMLParser
from html import escape
import sys
tags=set("p div span b strong i em u del mark sup sub small h1 h2 h3 h4 h5 h6 pre code blockquote table thead tbody tfoot caption tr th td ul ol li dl dd dt section article header footer main aside address figure figcaption br hr".split())
hidden=set("script style title template svg math object iframe noscript audio video canvas".split())
class Static(HTMLParser):
 def __init__(self):
  super().__init__(convert_charrefs=True)
  self.skip=None
  self.count=0
 def emit(self,s):
  self.count+=len(s)
  if self.count>6000000: raise ValueError()
  sys.stdout.write(s)
 def handle_starttag(self,tag,attrs):
  if self.skip:return
  if tag in hidden:self.skip=tag;return
  if tag not in tags:return
  extra=""
  if tag in ("th","td"):
   for k,v in attrs:
    if k in ("rowspan","colspan") and v and len(v)<=3 and v.isascii() and v.isdigit() and 0<int(v)<=128:
     extra+=' '+k+'="'+str(int(v))+'"'
  self.emit("<"+tag+extra+">")
 def handle_endtag(self,tag):
  if self.skip:
   if tag==self.skip:self.skip=None
   return
  if tag in tags and tag not in ("br","hr"):self.emit("</"+tag+">")
 def handle_data(self,data):
  if not self.skip:self.emit(escape(data,quote=False))
parser=Static()
parser.feed(sys.stdin.buffer.read().decode("utf-8-sig"))
parser.close()
`;
const wrapper =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<style>body{font:16px/1.7 system-ui;color:#182438;background:white;margin:16px;overflow-wrap:anywhere}h1,h2,h3{line-height:1.35}table{border-collapse:collapse;display:block;overflow:auto}td,th{padding:5px 9px;border:1px solid #cad2db}pre,code{white-space:pre-wrap}blockquote{border-left:3px solid #aac3dc;margin:1em 0;padding-left:.8em}</style></head><body>";
let cleaning = 0;
function safeHTML(bytes) {
  if (cleaning >= 3 || bytes.includes(0)) return Promise.resolve(null);
  cleaning++;
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      "/usr/bin/python3",
      ["-I", "-S", "-B", "-X", "utf8", "-c", plainHtml],
      {
        encoding: "utf8",
        timeout: 3500,
        maxBuffer: 9 * 1024 * 1024,
        env: { PATH: "/usr/bin:/bin" },
      },
      (err, text) => resolve(err ? null : Buffer.from(wrapper + text + "</body></html>")),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(bytes);
  }).finally(() => {
    cleaning--;
  });
}

// The installed Effect MIME table falls back to application/octet-stream
// for OOXML. Validate the ZIP's declared main part and type before exposing it.
// The archive is never extracted. Never expand or evaluate document contents.
const checkOffice = String.raw`
import sys,io,zipfile,xml.etree.ElementTree as ET
ext=sys.argv[1]
part,mime={
 "docx":("word/document.xml","wordprocessingml.document"),
 "xlsx":("xl/workbook.xml","spreadsheetml.sheet"),
 "pptx":("ppt/presentation.xml","presentationml.presentation")
}[ext]
def check(ok):
 if not ok:sys.exit(2)
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
 entries=z.infolist()
 check(2<=len(entries)<=12000)
 check(sum(e.file_size for e in entries)<=500*1024*1024)
 names=set()
 for entry in entries:
  name=entry.filename
  check(name not in names and not name.startswith("/") and ".." not in name.split("/") and chr(92) not in name)
  check(not name.lower().endswith("vbaproject.bin") and not entry.flag_bits&1)
  names.add(name)
 check(part in names and z.getinfo(part).file_size>0)
 check(z.getinfo("[Content_Types].xml").file_size<=2*1024*1024)
 xml=z.read("[Content_Types].xml").decode("utf-8-sig")
 check("<!DOCTYPE" not in xml.upper() and "<!ENTITY" not in xml.upper() and "macroenabled" not in xml.lower())
 root=ET.fromstring(xml)
 ns="{http://schemas.openxmlformats.org/package/2006/content-types}"
 check(root.tag==ns+"Types")
 actual=[e.get("ContentType") for e in root if e.tag==ns+"Override" and e.get("PartName")=="/"+part]
 check(actual==["application/vnd.openxmlformats-officedocument."+mime+".main+xml"])
print("ok")
`;
async function officeValid(bytes, ext) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      "/usr/bin/python3",
      ["-I", "-S", "-B", "-X", "utf8", "-c", checkOffice, ext],
      { encoding: "utf8", timeout: 5000, maxBuffer: 2048, env: { PATH: "/usr/bin:/bin" } },
      (err, out) => resolve(!err && out === "ok\n"),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(bytes);
  });
}
function sendText(req, res, body, headers) {
  // Validate the complete file before splitting a range, including ranges
  // beginning/ending mid-character. Never expose an active content type.
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) return refuse(res, 422);
  } catch {
    return refuse(res, 422);
  }
  const size = body.length;
  const range = req.headers.range;
  let status = 200;
  if (range && size) {
    const [from, to] = range.slice(6).split("-");
    const start = from ? Number(from) : Math.max(0, size - Number(to));
    const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
    if (start > end || start >= size) return refuse(res, 416);
    status = 206;
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
    body = body.subarray(start, end + 1);
  }
  headers["Content-Length"] = String(body.length);
  res.writeHead(status, headers);
  return res.end(body);
}

function validAssetRequest(req, permit) {
  if (!permit || !["GET", "HEAD"].includes(req.method)) return false;
  const h = req.headers;
  // Pipe authenticates the local origin and strips Sec-Fetch-Site. It rewrites
  // Origin to the paired HTTPS endpoint if present. Never accept opaque origins.
  if (
    !h.host ||
    (h.origin !== undefined && h.origin !== "https://" + h.host) ||
    (h["sec-fetch-site"] !== undefined && !["same-origin", "none"].includes(h["sec-fetch-site"])) ||
    h["transfer-encoding"] ||
    Number(h["content-length"] ?? 0) !== 0
  )
    return false;
  const dest = h["sec-fetch-dest"];
  if (
    dest !== undefined &&
    dest !== "empty" &&
    !(dest === "iframe" && ["text/html", "application/pdf"].includes(permit.type)) &&
    !(dest === "image" && !permit.type)
  )
    return false;
  // FilePreviewPanel appends a cache-key revision; it has no authority upstream.
  const query = req.url.slice(req.url.indexOf("?") + 1);
  if (
    req.url.includes("?") &&
    !/^(?:file|workspace)-revision=(?:[a-zA-Z0-9_.:~-]|%3[Aa]){1,320}$/.test(query)
  )
    return false;
  return !h.range || /^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/i.test(h.range);
}
async function respondAsset(req, res, r, permit) {
  const h = r.headers;
  const reject = (code) => {
    r.destroy();
    return refuse(res, code);
  };
  if (![200, 206].includes(r.statusCode))
    return reject([401, 404, 410, 416].includes(r.statusCode) ? r.statusCode : 403);
  if ((h["content-encoding"] && h["content-encoding"] !== "identity") || h.location)
    return reject();
  if (
    h["content-disposition"] &&
    !(permit.text && permit.download && /^attachment(?:;|$)/i.test(h["content-disposition"]))
  )
    return reject();
  const mime = (h["content-type"] || "").toLowerCase();
  const html = permit.type === "text/html";
  const pdf = permit.type === "application/pdf";
  if (
    html
      ? !/^text\/html(?:;\s*charset=utf-8)?$/.test(mime)
      : permit.text
        ? !textType(permit.ext, mime)
        : permit.office
          ? mime !== permit.type && mime !== "application/octet-stream"
          : permit.type
            ? mime !== permit.type
            : !imageTypes.has(mime)
  )
    return reject();
  const limit = html ? maxHtml : permit.text ? maxText : maxDocument;
  const length = h["content-length"] === undefined ? null : Number(h["content-length"]);
  if (length !== null && (!Number.isSafeInteger(length) || length < 0 || length > limit))
    return reject(413);
  const policy =
    "default-src 'none'; sandbox; script-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'" +
    (html ? "; style-src 'unsafe-inline'" : "");
  const outbound = permit.text
    ? "text/plain; charset=utf-8"
    : html
      ? "text/html; charset=utf-8"
      : permit.type || mime;
  const safe = {
    "Content-Type": outbound,
    "Content-Security-Policy": policy,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
  };
  let first = 0;
  if (r.statusCode === 206) {
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(h["content-range"] || "");
    if (!pdf || !req.headers.range || !m || req.method !== "GET") return reject();
    first = Number(m[1]);
    const end = Number(m[2]),
      total = Number(m[3]);
    if (first > end || end >= total || total > limit || length !== end - first + 1) return reject();
    safe["Content-Range"] = h["content-range"];
  } else if (h["content-range"]) return reject();
  if (pdf || permit.text) safe["Accept-Ranges"] = "bytes";
  if (req.method === "HEAD") {
    if (!html && length !== null) safe["Content-Length"] = String(length);
    res.writeHead(200, safe);
    res.end();
    r.resume();
    return;
  }
  // Keep active content and ambiguous types buffered until validation succeeds.
  // Only PDFs and the pre-existing image formats can be streamed directly.
  const chunks = [];
  let size = 0,
    started = false;
  for await (const piece of r) {
    size += piece.length;
    if (size > limit) return reject(413);
    if (!started) {
      chunks.push(piece);
      if (html || permit.text || permit.office || size < 5) continue;
      const head = chunks[0].length >= 5 ? chunks[0] : Buffer.concat(chunks, size);
      if (pdf && first === 0 && head.subarray(0, 5).toString("latin1") !== "%PDF-") return reject();
      if (length !== null) safe["Content-Length"] = String(length);
      res.writeHead(r.statusCode, safe);
      started = true;
      for (const b of chunks) res.write(b);
      chunks.length = 0;
    } else if (!res.write(piece)) {
      await new Promise((resolve) => {
        const ready = () => {
          res.off("close", ready);
          res.off("drain", ready);
          resolve();
        };
        res.once("drain", ready);
        res.once("close", ready);
      });
      if (res.destroyed) return;
    }
  }
  if (permit.text) return sendText(req, res, Buffer.concat(chunks, size), safe);
  if (permit.office) {
    const bytes = Buffer.concat(chunks, size);
    chunks.length = 0;
    if (!(await officeValid(bytes, permit.ext))) return reject();
    if (res.destroyed) return;
    safe["Content-Length"] = String(size);
    res.writeHead(200, safe);
    return res.end(bytes);
  }
  if (html) {
    const body = await safeHTML(Buffer.concat(chunks, size));
    if (!body) return reject(422);
    if (res.destroyed) return;
    safe["Content-Length"] = String(body.length);
    res.writeHead(200, safe);
    return res.end(body);
  }
  if (!started) {
    if (
      !pdf ||
      r.statusCode !== 206 ||
      (first === 0 && !Buffer.from("%PDF-").subarray(0, size).equals(Buffer.concat(chunks, size)))
    )
      return reject();
    res.writeHead(206, safe);
    for (const b of chunks) res.write(b);
  }
  res.end();
}
let inspecting = 0;
function forwardAsset(req, res, port, cookie, permit) {
  if (!cookie || !validAssetRequest(req, permit)) return refuse(res);
  if (permit.office || permit.text || permit.type === "text/html") {
    if (inspecting >= 4) return refuse(res, 429);
    inspecting++;
    res.once("close", () => {
      inspecting--;
    });
  }
  const config = opts(req, port, cookie);
  config.path = req.url.split("?")[0];
  config.headers["accept-encoding"] = "identity";
  if (permit.type !== "application/pdf") delete config.headers.range;
  const out = NodeHttp.request(config, (r) =>
    respondAsset(req, res, r, permit).catch(() => refuse(res, 502)),
  );
  out.setTimeout(40000, () => out.destroy());
  out.on("error", () => {
    if (!res.writableEnded) refuse(res, 502);
  });
  res.on("close", () => out.destroy());
  out.end();
}
