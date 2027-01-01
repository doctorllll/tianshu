import * as NodeTest from "node:test";
const { test } = NodeTest;
import * as NodeAssert from "node:assert/strict";
const assert = NodeAssert.default;
import * as NodeCrypto from "node:crypto";
const { createHash, randomBytes } = NodeCrypto;
import * as NodeHttp from "node:http";
const { createServer, request } = NodeHttp;
import * as NodeEvents from "node:events";
const { once } = NodeEvents;
import * as NodeNet from "node:net";
const { createConnection, createServer: makePeer } = NodeNet;
import { resolvePeer, createPeerChannels } from "./peer-channel.mjs";

function fixture(context) {
  const now = 1700000000000;
  context.mock.timers.enable({ apis: ["Date"], now });
  const host = "192.168.5.20",
    site = "https://" + host + ":43774";
  const session = {
    id: "pair",
    cookie: "fixture",
    desktop: { expires: now + 60000 },
    token: randomBytes(32).toString("base64url"),
    until: now + 50000,
  };
  const mach = { origin: "http://" + host + ":43773", name: "电脑 A" };
  const policy = {
    phone: session.id,
    nodes: [
      { origin: mach.origin, cert: "Z".repeat(280), secret: randomBytes(32).toString("base64url") },
    ],
  };
  const path = "/pocket/peer/" + createHash("sha256").update(site).digest("base64url");
  const req = {
    method: "GET",
    headers: {
      authorization: "Bearer " + session.token,
      connection: "Upgrade",
      upgrade: "tianshu-peer-v1",
    },
    url: path,
  };
  return { session, mach, policy, path, req, host };
}
test("only the active native access and the local allowlist together can reach a peer", (context) => {
  const { session, mach, policy, req, host } = fixture(context);
  const check = (candidate) => resolvePeer(candidate, session, session.id, [mach], policy);
  assert.equal(check(req).host, host);
  for (const headers of [
    { origin: "https://example.invalid" },
    { cookie: "a=b" },
    { authorization: undefined },
    { authorization: "Bearer " + randomBytes(32).toString("base64url") },
    { upgrade: "websocket" },
    { "sec-fetch-site": "same-origin" },
    { "content-length": "1" },
  ]) {
    assert.equal(check({ ...req, headers: { ...req.headers, ...headers } }), undefined);
  }
  for (const url of [req.url + "?test", req.url + "/", "/pocket/peer/127.0.0.1:9000", "/ws"]) {
    assert.equal(check({ ...req, url }), undefined);
  }
  assert.equal(check({ ...req, method: "POST" }), undefined);
  assert.equal(resolvePeer(req, session, null, [mach], policy), undefined);
  assert.equal(resolvePeer(req, session, session.id, [], policy), undefined);
  assert.equal(
    resolvePeer(req, session, session.id, [mach], { ...policy, phone: "other" }),
    undefined,
  );
  session.until = 0;
  assert.equal(check(req), undefined);
});
test("only stream bytes pass the gateway, and revoking access terminates existing connections", async (context) => {
  const { session, mach, policy, req, host } = fixture(context);
  const peer = makePeer((sock) => {
    sock.on("error", () => {});
    sock.pipe(sock);
  });
  let allowed = session.id;
  const inbound = createServer();
  const channels = createPeerChannels(
    (msg) => resolvePeer(msg, session, allowed, [mach], policy),
    (options) => {
      assert.deepEqual(options, { host, port: 43774, family: 4 });
      return createConnection(peer.address().port, "127.0.0.1");
    },
  );
  inbound.on("upgrade", channels.accept);
  let client, socket;
  try {
    peer.listen(0, "127.0.0.1");
    await once(peer, "listening");
    inbound.listen(0, "127.0.0.1");
    await once(inbound, "listening");
    client = request({
      host: "127.0.0.1",
      port: inbound.address().port,
      headers: req.headers,
      path: req.url,
      agent: false,
    });
    const opened = once(client, "upgrade");
    client.end();
    const [res, s, head] = await opened;
    socket = s;
    assert.equal(res.statusCode, 101);
    assert.equal(head.length, 0);
    const response = once(s, "data"),
      payload = randomBytes(96);
    s.write(payload);
    assert.deepEqual((await response)[0], payload);
    const closed = once(s, "close");
    allowed = null;
    channels.prune();
    await closed;
  } finally {
    socket?.destroy();
    client?.destroy();
    channels.close();
    inbound.close();
    peer.close();
  }
});
