import * as NodeFS from "node:fs";
const fs = NodeFS.default;
import { phonePage } from "./proxy.mjs";
const index = new URL("../mobile/index.html", import.meta.url);
const client = fs.existsSync(index) ? Buffer.from(phonePage(fs.readFileSync(index, "utf8"))) : null;
const types = {
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
  woff2: "font/woff2",
  woff: "font/woff",
  wasm: "application/wasm",
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  avif: "image/avif",
};
// Only after authentication and the gateway's existing route allowlist.
// Do not replace the desktop app's renderer or publish arbitrary local files.
export function serveMobile(req, res, path) {
  if (!client || req.method !== "GET") return false;
  const asset = /^\/assets\/([a-zA-Z0-9_$~.-]+-[\w-]{8}\.(\w+))$/.exec(path);
  if (asset && Object.hasOwn(types, asset[2])) {
    const file = new URL("../mobile/assets/" + asset[1], import.meta.url);
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) return false;
    res.writeHead(200, {
      "Content-Type": types[asset[2]],
      "Content-Length": fs.statSync(file).size,
      "Cache-Control": "private, max-age=31536000, immutable",
    });
    fs.createReadStream(file)
      .on("error", () => res.destroy())
      .pipe(res);
    return true;
  }
  if (
    !/^\/(?:$|rooms(?:\/[^/]+)?\/?$|draft\/[^/]+$|settings(?:\/.+)?$|[A-Za-z0-9_~-]+\/[A-Za-z0-9_:.%~-]+$)/.test(
      path,
    ) ||
    /^\/(?:assets|api|pocket|auth|mcp|hooks|oauth|ws)(?:\/|$)/.test(path)
  )
    return false;
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": client.length,
    "Content-Security-Policy":
      "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  res.end(client);
  return true;
}
