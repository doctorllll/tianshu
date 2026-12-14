/**
 * A stand-in for the DeepSeek Harness App's Host API, with just enough of it for dsh-acp's tests, and no
 * dependencies: `GET /connect`, `POST /api/<method>` and the `/api/remote.mux` WebSocket with `session/follow`.
 * It prints its launch line like the App does. The test steers it over `POST /__admin/...`:
 *   drop            close every WebSocket (the link breaks while the "App" lives)
 *   push            append a session event and send it to the followers
 *   frame           send an assistant-stream frame to the followers
 *   refuse          make `/connect` answer 503 (or stop doing so)
 *   busy            a turn is running: a prompt is only queued in the inbox (target next-turn or another)
 */
import crypto from "node:crypto";
import http from "node:http";

const TOKEN = `tok-${crypto.randomBytes(6).toString("hex")}`;
const events = [];
let seq = 10; // the session already has 10 records before the turn
const clients = new Set(); // { socket, follows: Set<streamId>, buffer }
let refuse = false;
let busy = null; // { target }: a turn is running, so a prompt is only queued in the inbox
let lastCreate = null; // the request of the last session/create
let lastPrompt = null; // the content of the last session/prompt

const encode = (text) => {
  const p = Buffer.from(text);
  let h;
  if (p.length < 126) h = Buffer.from([0x81, p.length]);
  else if (p.length < 65536) {
    h = Buffer.alloc(4);
    h[0] = 0x81;
    h[1] = 126;
    h.writeUInt16BE(p.length, 2);
  } else {
    h = Buffer.alloc(10);
    h[0] = 0x81;
    h[1] = 127;
    h.writeBigUInt64BE(BigInt(p.length), 2);
  }
  return Buffer.concat([h, p]);
};
const sendTo = (c, obj) => c.socket.writable && c.socket.write(encode(JSON.stringify(obj)));
const toFollowers = (value) => {
  for (const c of clients)
    for (const id of c.follows) sendTo(c, { type: "item", streamId: id, value });
};
const push = (type, data) => {
  const event = { seq: ++seq, type, data };
  events.push(event);
  toFollowers({ type: "event", event });
};

function onClientMessage(c, text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return;
  }
  if (m.type === "open" && m.endpoint === "session/follow") {
    const max = m.payload?.args?.request?.maxMessages ?? 1;
    c.follows.add(m.streamId);
    sendTo(c, {
      type: "item",
      streamId: m.streamId,
      value: {
        type: "snapshot",
        cursor: seq,
        hasMore: false,
        records: max > 1 ? events.map((event) => ({ type: "event", event })) : [],
        projections: { values: { agentPreset: "standard" } },
      },
    });
  } else if (m.type === "cancel") {
    c.follows.delete(m.streamId);
  }
}

function onData(c, chunk) {
  c.buffer = Buffer.concat([c.buffer, chunk]);
  for (;;) {
    const b = c.buffer;
    if (b.length < 2) return;
    const op = b[0] & 0x0f;
    let len = b[1] & 0x7f;
    let at = 2;
    if (len === 126) {
      if (b.length < 4) return;
      len = b.readUInt16BE(2);
      at = 4;
    } else if (len === 127) {
      if (b.length < 10) return;
      len = Number(b.readBigUInt64BE(2));
      at = 10;
    }
    const masked = (b[1] & 0x80) !== 0;
    if (b.length < at + (masked ? 4 : 0) + len) return;
    const key = masked ? b.subarray(at, at + 4) : null;
    at += masked ? 4 : 0;
    const payload = Buffer.from(b.subarray(at, at + len));
    if (key) for (let i = 0; i < payload.length; i++) payload[i] ^= key[i % 4];
    c.buffer = b.subarray(at + len);
    if (op === 8) return c.socket.end();
    if (op === 9) c.socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]));
    if (op === 1) onClientMessage(c, payload.toString());
  }
}

const readBody = (req) =>
  new Promise((ok) => {
    let s = "";
    req.on("data", (d) => (s += d));
    req.on("end", () => ok(s));
  });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/connect") {
    if (refuse || url.searchParams.get("token") !== TOKEN) {
      res.writeHead(refuse ? 503 : 403).end();
      return;
    }
    res.writeHead(302, {
      "set-cookie": `peer=${crypto.randomBytes(8).toString("hex")}; Path=/; HttpOnly`,
      location: "/",
    });
    res.end();
    return;
  }
  const body = await readBody(req);
  if (url.pathname.startsWith("/__admin/")) {
    const arg = body ? JSON.parse(body) : {};
    const what = url.pathname.slice("/__admin/".length);
    if (what === "drop") for (const c of clients) c.socket.destroy();
    else if (what === "push") push(arg.type, arg.data);
    else if (what === "frame") toFollowers({ type: "assistant-stream", frame: arg });
    else if (what === "refuse") refuse = arg.on !== false;
    else if (what === "busy")
      busy = arg.on === false ? null : { target: arg.target || "next-turn" };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ seq, clients: clients.size, lastCreate, lastPrompt }));
    return;
  }
  if (!/peer=/.test(req.headers.cookie || "")) {
    res.writeHead(401).end();
    return;
  }
  const method = url.pathname.replace(/^\/api\//, "");
  const args = body ? JSON.parse(body)?.payload?.args : {};
  if (method === "session/prompt") lastPrompt = args?.request?.content ?? null;
  if (method === "session/prompt") {
    const inserted = [{ source: { kind: "user", rpcId: args?.request?.requestId } }];
    if (busy) {
      push("agent/inbox/spliced", { target: busy.target, inserted });
    } else {
      push("agent/inbox/spliced", { target: "next-turn", inserted });
      push("turn/start", { turn: 1 });
    }
  }
  let value = {};
  if (method === "agentPresets/list") {
    value = {
      presets: [
        { id: "standard", order: 1, isDefault: true },
        { id: "ptc", order: 2 },
      ],
    };
  } else if (method === "session/create") {
    lastCreate = args?.request ?? {};
    value = { sessionId: `session-new-${seq}`, agentPreset: lastCreate.agentPreset ?? "standard" };
  } else if (method === "agentPresets/select") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({ result: { ok: false, error: { message: "the session has started" } } }),
    );
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ result: { ok: true, value } }));
});

server.on("upgrade", (req, socket) => {
  if (!/peer=/.test(req.headers.cookie || "") || !req.url.startsWith("/api/remote.mux")) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash("sha1")
    .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const c = { socket, follows: new Set(), buffer: Buffer.alloc(0) };
  clients.add(c);
  socket.on("data", (d) => onData(c, d));
  socket.on("close", () => clients.delete(c));
  socket.on("error", () => clients.delete(c));
});

server.listen(0, "127.0.0.1", () => {
  process.stdout.write(`dsh web: http://127.0.0.1:${server.address().port}/?token=${TOKEN}\n`);
});
