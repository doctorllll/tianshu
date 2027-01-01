// Tianshu f9ebf374 / orchestration protocol 2. Never access the desktop's database.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { authHeaders } from "./session.mjs";

const active = new Set(["preparing", "starting", "running", "waiting"]);
const stopped = new Set(["cancelled", "rolled_back", "interrupted"]);
const childRank = { running: 1, queued: 1, input: 2, approval: 3 };
const text = (x) => (typeof x === "string" ? x : "");
const valid = (row) => row && text(row.id) && row.archivedAt == null && row.deletedAt == null;
const invalid = (status = 502) =>
  Object.assign(new Error("天枢状态暂不可用"), { status, statusCode: status });

function timestamp(value) {
  if (value == null) return 0;
  const t = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(t) && Math.abs(t) < 8.64e15 ? t : 0;
}

function phaseOf(row) {
  const state = row.activityRunStatus ?? row.status;
  const kind = row.pendingRuntimeRequest?.kind;
  if (kind === "user_input") return "input";
  if (kind && kind !== "auth_refresh") return "approval";
  if (active.has(state)) return "running";
  if (state === "queued") return "queued";
  if (stopped.has(state) || row.latestRunStopRequested) return "stopped";
  if (state === "failed") return "failed";
  const blocks = (row.pendingBackgroundTasks ?? []).some(
    (task) =>
      task.awaited === true ||
      task.kind === "subagent" ||
      task.kind === "background_task" ||
      (task.kind === "monitor" &&
        row.latestRunBackgroundWake === true &&
        !text(task.taskId).startsWith("pull-request-watch:")),
  );
  if (blocks) return "running";
  if (row.interactionMode === "plan" && row.hasActionableProposedPlan) return "input";
  return state === "completed" ? "completed" : "idle";
}

// A shell lists sessions, including sessions attached to an existing room. Only the
// room's own turn sequence, notes and queue can tell us that the whole round ended.
const roomKey = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,240}$/.test(id);
function roomSnapshot(room, members) {
  const id = "room:" + room.id;
  const messages = Array.isArray(room.messages) ? room.messages : [];
  const start = messages.findLastIndex((m) => m?.author === "user");
  const seq = messages[start]?.seq;
  const last = messages.at(-1);
  const recent = messages.slice(start + 1);
  const attention =
    members.find((m) => m.phase === "approval") ?? members.find((m) => m.phase === "input");
  const running =
    room.status === "running" || !!room.active || room.activeTurns?.length || room.queue?.length;
  let phase = "idle",
    summary = "等待发起协作";
  if (attention) {
    phase = attention.phase;
    summary = phase === "approval" ? "有成员等待审批" : "有成员等待回复";
  } else if (running || members.some((m) => m.phase === "running" || m.phase === "queued")) {
    phase = "running";
    summary = "正在协作";
  } else if (last?.note?.code === "stopped") {
    phase = "stopped";
    summary = "本轮协作已停止";
  } else if (last?.note?.code === "hop_limit") {
    phase = "input";
    summary = "已达到自动交接上限，请决定是否继续";
  } else if (recent.some((m) => ["turn_failed", "not_started"].includes(m?.note?.code))) {
    phase = "failed";
    summary = "有成员未能完成本轮任务";
  } else if (
    room.status === "idle" &&
    last?.author === "member" &&
    start >= 0 &&
    Number.isSafeInteger(seq) &&
    seq > 0 &&
    last.seq > seq
  ) {
    phase = "completed";
    summary = "本轮协作已结束";
  } else if (room.status == null) {
    summary = "打开协作室查看最新进度";
  }
  // Distinguish two short rounds between consecutive polls, even if a room is
  // renamed. Message sequence numbers are monotonic and survive history trimming.
  const runId =
    Number.isSafeInteger(seq) && seq > 0
      ? "run:thread:" + encodeURIComponent(id) + ":ordinal:" + seq
      : "";
  const at = Math.max(
    timestamp(room.updatedAt),
    timestamp(last?.at),
    timestamp(members[0]?.updatedAt),
  );
  return {
    id,
    roomId: room.id,
    groupKind: "room",
    projectId: room.projectId,
    title: text(room.title) || "协作室",
    phase,
    summary,
    updatedAt: new Date(at).toISOString(),
    runId,
    memberCount: room.members.length,
    artifactThreadId: members[0].id,
  };
}

// The desktop atomically replaces this JSON file. Read only from the configured
// desktop home, never a client-supplied path. Do not access the conversation database.
// The raw document, names, message bodies and paths never leave this process.
async function roomList(base) {
  if (!base) return null;
  let file;
  try {
    file = await NodeFSP.open(
      NodePath.join(base, "userdata", "collab-rooms.json"),
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
    );
    const info = await file.stat();
    if (!info.isFile() || info.size > 32 * 1024 * 1024) return null;
    const rooms = JSON.parse(await file.readFile("utf8"));
    return Array.isArray(rooms) ? rooms : null;
  } catch {
    // During startup or a store failure, keep authenticated shell data available.
    return null;
  } finally {
    await file?.close().catch(() => {});
  }
}

function combineRooms(threads, rooms, projectIds) {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const hidden = new Set(),
    seen = new Set(),
    grouped = [];
  if (!Array.isArray(rooms)) {
    // Name-based guesses can merge unrelated projects. Only use the reserved ID
    // format when the room store is unavailable; never claim completion from it.
    const fallback = new Map();
    for (const t of threads) {
      const id = /^thread:room:(room-[a-zA-Z0-9_-]+):[a-zA-Z0-9_-]+$/.exec(t.id)?.[1];
      if (!id || !roomKey(id)) continue;
      if (!fallback.has(id))
        fallback.set(id, { id, projectId: t.projectId, members: [], title: "协作室" });
      fallback.get(id).members.push({ threadId: t.id });
    }
    rooms = [...fallback.values()];
  }
  for (const room of rooms) {
    if (
      !roomKey(room?.id) ||
      !Array.isArray(room.members) ||
      seen.has(room.id) ||
      !projectIds.has(room.projectId)
    )
      continue;
    seen.add(room.id);
    // Never publish a room based only on the local file. Intersect with visible
    // sessions in its authorized project, including any pre-existing session IDs.
    const members = room.members
      .map((m) => byId.get(m?.threadId))
      .filter((t) => t && t.projectId === room.projectId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!members.length) continue;
    for (const m of members) hidden.add(m.id);
    if (valid(room)) grouped.push(roomSnapshot(room, members));
  }
  return threads
    .filter((t) => !hidden.has(t.id))
    .concat(grouped)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function summarizeShell(shell, environmentId, rooms = null, scratch = []) {
  if (!Array.isArray(shell?.projects) || !Array.isArray(shell?.threads) || !text(environmentId))
    throw invalid();
  const projects = shell.projects.filter(valid).map((p) => ({
    id: p.id,
    title: text(p.title) || "未命名项目",
    ...(p.isScratch === true || (p.workspaceRoot && scratch.includes(p.workspaceRoot))
      ? { scratch: true }
      : {}),
  }));
  const projectIds = new Set(projects.map((p) => p.id));
  const rows = shell.threads.filter((row) => valid(row) && projectIds.has(row.projectId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const subagents = new Map();
  for (const row of rows) {
    if (row.lineage?.relationshipToParent !== "subagent" || row.lineage.sideChat) continue;
    let parent = row;
    const seen = new Set();
    while (parent?.lineage?.relationshipToParent === "subagent" && !seen.has(parent.id)) {
      seen.add(parent.id);
      parent = byId.get(parent.lineage.parentThreadId);
    }
    if (!parent || seen.has(parent.id)) continue;
    let phase = phaseOf(row);
    if (
      phase === "queued" ||
      ((phase === "approval" || phase === "input") &&
        (row.creationSource === "provider" ||
          !row.activityRunStatus ||
          (phase === "input" && !row.pendingRuntimeRequest?.userOnly)))
    )
      phase = "running";
    if (!childRank[phase]) continue;
    const current = subagents.get(parent.id);
    const at = Math.max(timestamp(row.updatedAt), current?.at ?? 0);
    if (current && childRank[current.phase] > childRank[phase]) phase = current.phase;
    subagents.set(parent.id, { phase, at });
  }

  const threads = [];
  for (const row of rows) {
    if (row.lineage?.relationshipToParent === "subagent" || row.lineage?.sideChat) continue;
    const groupKind = /^thread:(room|wf|swarm):/.exec(row.id)?.[1];
    const child = subagents.get(row.id);
    let phase = phaseOf(row);
    let summary;
    if (phase === "input" && !row.pendingRuntimeRequest) summary = "计划待确认";
    if (phase === "failed" && row.lastErrorClass === "usage_limit") summary = "额度受限";
    if (child && !["approval", "input", "failed", "stopped"].includes(phase)) {
      phase = child.phase;
      summary =
        phase === "input" ? "子任务待答复" : phase === "approval" ? "子任务待批准" : "子任务进行中";
    }
    if (!summary && groupKind)
      summary = { room: "协作室成员", wf: "工作流步骤", swarm: "团队成员" }[groupKind];
    threads.push({
      id: row.id,
      projectId: row.projectId,
      title: text(row.title) || "未命名对话",
      phase,
      updatedAt: new Date(
        Math.max(child?.at ?? 0, timestamp(row.updatedAt) || timestamp(row.createdAt)),
      ).toISOString(),
      runId: text(row.activeRunId) || text(row.latestRunId),
      agent: text(row.modelSelection?.instanceId) || text(row.providerInstanceId),
      model: text(row.modelSelection?.model),
      ...(summary ? { summary } : {}),
      ...(groupKind ? { groupKind } : {}),
    });
  }
  return { environmentId, projects, threads: combineRooms(threads, rooms, projectIds) };
}

async function fetchJson(url, headers) {
  const res = await fetch(url, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) {
    await res.body?.cancel();
    throw invalid([401, 403].includes(res.status) ? res.status : 502);
  }
  return res.json();
}

export async function readStatus(origin, cookie, baseDir) {
  const base = new URL(origin);
  if (
    base.protocol !== "http:" ||
    !["127.0.0.1", "[::1]", "localhost"].includes(base.hostname) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.search ||
    base.hash
  )
    throw invalid(400);
  if (!text(cookie).trim() || /[\r\n]/.test(cookie)) throw invalid(401);
  const [shell, meta] = await Promise.all([
    fetchJson(new URL("/api/orchestration/shell?omitIdleSubagents=1", base), {
      ...authHeaders(cookie),
      "x-t3-orchestration-protocol": "2",
      accept: "application/json",
    }),
    fetchJson(new URL("/.well-known/t3/environment", base), { accept: "application/json" }),
  ]);
  return scopedSummary(shell, meta?.environmentId, baseDir);
}
async function scopedSummary(shell, id, baseDir) {
  const scratch = baseDir ? [NodePath.resolve(baseDir, "scratch")] : [];
  if (scratch.length)
    try {
      scratch.push(await NodeFSP.realpath(scratch[0]));
    } catch {}
  return summarizeShell(shell, id, await roomList(baseDir), scratch);
}
// Only the gateway calls this with its locally configured, identity-checked backend.
export async function peerSummary(origin, cookie, env, baseDir) {
  const u = new URL(origin);
  if (
    !env ||
    !cookie ||
    u.protocol !== "http:" ||
    u.port !== "43773" ||
    u.username ||
    u.password ||
    u.origin !== origin
  )
    throw invalid();
  const shell = await fetchJson(new URL("/api/orchestration/shell?omitIdleSubagents=1", u), {
    ...authHeaders(cookie),
    "x-t3-orchestration-protocol": "2",
    accept: "application/json",
  });
  return scopedSummary(shell, env, baseDir);
}
