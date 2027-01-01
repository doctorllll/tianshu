// Android-only, authenticated transport to a pinned Pocket gateway. The phone
// speaks a second TLS connection inside the stream and checks the peer's CA.
// Never forward the outer request, bearer, cookies or headers.
import * as NodeCrypto from "node:crypto";
const { createHash } = NodeCrypto;
import * as NodeNet from "node:net";
const { createConnection } = NodeNet;
import { phoneEnrollment } from "./machines.mjs";
import { permits } from "./trust.mjs";

const upgrade = "tianshu-peer-v1";

export function resolvePeer(req, session, shared, directory, policy) {
  const h = req.headers;
  if (
    req.method !== "GET" ||
    h.upgrade?.toLowerCase() !== upgrade ||
    h.connection?.trim().toLowerCase() !== "upgrade" ||
    h.origin !== undefined ||
    h["sec-fetch-site"] !== undefined ||
    h.cookie !== undefined ||
    h["content-length"] !== undefined ||
    h["transfer-encoding"] !== undefined ||
    h["sec-websocket-key"] !== undefined
  )
    return;
  const key = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(h.authorization ?? "")?.[1];
  if (!permits(session, key)) return;
  const id = /^\/pocket\/peer\/([A-Za-z0-9_-]{43})$/.exec(req.url)?.[1];
  if (!id) return;
  const targets = phoneEnrollment(session, shared, directory, policy).filter(
    (row) => createHash("sha256").update(row.direct).digest("base64url") === id,
  );
  if (targets.length !== 1) return;
  return {
    host: new URL(targets[0].direct).hostname,
    until: key === session.token ? session.until : session.previousUntil,
  };
}

export function createPeerChannels(resolve, dial = createConnection) {
  const clients = new Map();
  function accept(req, socket, head) {
    if (head.length || clients.size >= 32) return socket.destroy();
    const target = resolve(req);
    if (!target || !(target.until > Date.now())) return socket.destroy();
    const stop = () => socket.destroy();
    const deadline = setTimeout(stop, target.until - Date.now()).unref();
    let peer;
    socket.on("error", stop).once("close", () => {
      clearTimeout(deadline);
      clients.delete(socket);
      peer?.destroy();
    });
    clients.set(socket, () => {
      const current = resolve(req);
      return (
        current?.host === target.host &&
        current.until === target.until &&
        current.until > Date.now()
      );
    });
    socket.pause();
    try {
      peer = dial({ host: target.host, port: 43774, family: 4 });
      peer.setTimeout(4800, stop);
      peer.once("error", stop).once("close", stop);
      peer.once("connect", () => {
        if (socket.destroyed || !clients.get(socket)?.()) {
          peer.destroy();
          return stop();
        }
        peer.setTimeout(0);
        socket.setTimeout(0);
        socket.setKeepAlive(true, 20000);
        peer.setKeepAlive(true, 20000);
        socket.write(
          "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: " +
            upgrade +
            "\r\n\r\n",
        );
        socket.pipe(peer);
        peer.pipe(socket);
      });
    } catch {
      stop();
    }
  }
  function prune() {
    for (const [socket, valid] of clients) if (!valid()) socket.destroy();
  }
  function close() {
    for (const socket of clients.keys()) socket.destroy();
  }
  return { accept, prune, close };
}
