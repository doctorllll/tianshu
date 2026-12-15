import type { SwarmBoardMessage, SwarmMember, SwarmSession } from "@t3tools/contracts";

const RESERVED_HANDLES = new Set(["all", "coordinator", "user", "system"]);

/**
 * Normalizes a proposed handle into a unique lowercase Swarm identifier (`[a-z0-9_-]`,
 * max 24 chars, avoiding reserved board handles).
 */
export function normalizeSwarmMemberId(raw: string, taken: ReadonlySet<string>): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "_")
    .replace(/^[^a-z0-9]+/u, "")
    .slice(0, 24);
  const base = cleaned === "" || RESERVED_HANDLES.has(cleaned) ? "worker" : cleaned;
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `worker_${taken.size + 1}`;
}

/**
 * Extracts `@handle` mentions matching `"all"`, `"coordinator"`, or known member ids
 * in appearance order (case-insensitive, deduplicated).
 */
export function parseSwarmMentions(
  text: string,
  memberIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const canonicalByLower = new Map<string, string>();
  canonicalByLower.set("all", "all");
  canonicalByLower.set("coordinator", "coordinator");
  for (const id of memberIds) {
    canonicalByLower.set(id.toLowerCase(), id);
  }
  const found: Array<string> = [];
  const seen = new Set<string>();
  const pattern = /(?:^|[\s([{"'`:,;])@([a-zA-Z0-9_-]{1,32})/gu;
  for (const match of text.matchAll(pattern)) {
    const raw = match[1]?.toLowerCase();
    if (!raw) continue;
    const canonical = canonicalByLower.get(raw);
    if (canonical !== undefined && !seen.has(canonical)) {
      seen.add(canonical);
      found.push(canonical);
    }
  }
  return found;
}

const rosterLines = (swarm: SwarmSession): string =>
  swarm.members.map((m) => `- @${m.id} (${m.label})${m.brief ? `: ${m.brief}` : ""}`).join("\n");

/** Builds the initial prompt sent when launching a swarm member session. */
export function formatSwarmKickoffPrompt(swarm: SwarmSession, member: SwarmMember): string {
  const lines = [
    `You are @${member.id} (${member.label}) in swarm "${swarm.title}" (swarmId: ${swarm.id}).`,
    swarm.goal ? `Swarm goal: ${swarm.goal}` : "",
    "",
    "Team roster:",
    rosterLines(swarm),
    "",
    member.brief ? `Your assignment:\n${member.brief}` : "Assist with the swarm goal above.",
    "",
    "Coordination:",
    '- Post progress or questions to the shared board using `swarm_board` (`action: "post"`) or simply reply here (your reply is mirrored to the shared board).',
    "- Address teammates with `@<member_id>`, everyone with `@all`, or the coordinator with `@coordinator`.",
    "- When your part is done and you need nothing else, report clearly without unnecessary `@` mentions so your session goes idle cleanly.",
  ];
  return lines.filter((line, index, arr) => !(line === "" && arr[index - 1] === "")).join("\n");
}

/** Builds the wake-up prompt delivering newly posted shared-board messages to a member. */
export function formatSwarmWakeupPrompt(
  swarm: SwarmSession,
  member: SwarmMember,
  unseen: ReadonlyArray<SwarmBoardMessage>,
): string {
  const history = unseen
    .map((msg) => `[#${msg.seq}] ${msg.authorLabel} (@${msg.authorId}): ${msg.text}`)
    .join("\n");
  return [
    `Update on shared board for swarm "${swarm.title}" (you are @${member.id}, ${member.label}):`,
    "",
    history,
    "",
    "Respond cleanly via `swarm_board` or direct reply. Use `@<member_id>` or `@coordinator` only if follow-up action is needed.",
  ].join("\n");
}

/** Builds a bounded `<swarm-report>` delivered to the parent coordinator thread. */
export function formatSwarmReport(swarm: SwarmSession, triggerNote?: string): string {
  const lines: Array<string> = [
    `<swarm-report id="${swarm.id}" title="${swarm.title.replace(/"/gu, "'")}" status="${swarm.status}">`,
  ];
  if (triggerNote) {
    lines.push(triggerNote, "");
  }
  lines.push("Members:");
  for (const m of swarm.members) {
    lines.push(
      `- @${m.id} (${m.label}) [${m.status}]${m.lastError ? ` error: ${m.lastError}` : ""}`,
    );
  }
  if (swarm.board.length > 0) {
    lines.push("", "Recent shared board messages (last 15):");
    for (const msg of swarm.board.slice(-15)) {
      const compact = msg.text.replace(/\s+/gu, " ").trim();
      const capped = compact.length > 500 ? `${compact.slice(0, 499)}…` : compact;
      lines.push(`- [#${msg.seq}] ${msg.authorLabel} (@${msg.authorId}): ${capped}`);
    }
  }
  lines.push(
    "",
    "(You can inspect details or message the team with `swarm_board`, or ask follow-ups.)",
    "</swarm-report>",
  );
  return lines.join("\n");
}
