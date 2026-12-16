import type {
  ServerProviderUsageLimits,
  ServerProviderUsageSection,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import type { AcpRegistrySettings } from "../settings.ts";
import {
  estimateFastctxLogin,
  FASTCTX_FOOTNOTE,
  fastctxLoginSections,
  fastctxMyAccounts,
  fastctxWindows,
  parseFastctxAssists,
  parseFastctxLogins,
  shownFastctxLogins,
} from "./fastctxUsage.ts";
import { isZcodeAcpCommand } from "./zcodeAcp.ts";

/** A plan reading for the provider snapshot; `planLabel` names the subscription it was read from. */
export interface AcpPlanUsage {
  readonly usageLimits: ServerProviderUsageLimits;
  readonly planLabel?: string;
}

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const numberOf = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const stringOf = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

function kindFor(mins: number): ServerProviderUsageWindow["kind"] {
  if (mins <= DAY) return "session";
  if (mins <= WEEK) return "weekly";
  return mins <= 31 * DAY ? "monthly" : "other";
}

function durationLabel(mins: number): string {
  if (mins < DAY && mins % HOUR === 0) return `${mins / HOUR} hours`;
  const kind = kindFor(mins);
  return kind === "session" ? "Session" : kind === "weekly" ? "Weekly" : "Monthly";
}

const isoFromMillis = (millis: number | undefined) =>
  millis === undefined
    ? undefined
    : Option.getOrUndefined(Option.map(DateTime.make(millis), DateTime.formatIso));

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

// Units the monitor API reports: 3 = hours, 5 = months, 6 = weeks.
const ZCODE_UNIT_MINS: Readonly<Record<number, number>> = { 3: HOUR, 5: MONTH, 6: WEEK };

function zcodeWindowMins(unit: number | undefined, count: number | undefined) {
  const base = unit === undefined ? undefined : ZCODE_UNIT_MINS[unit];
  if (base !== undefined && count !== undefined && count > 0) return base * count;
  // Older replies carried only the count: 5 is the five-hour window, 7 the week.
  return count === 5 ? 5 * HOUR : count === 7 ? WEEK : undefined;
}

/** `data` of `GET /api/monitor/usage/quota/limit` as quota windows. */
export function zcodeQuotaWindows(data: unknown): ReadonlyArray<ServerProviderUsageWindow> {
  const limits = isRecord(data) && Array.isArray(data.limits) ? data.limits : [];
  return limits.flatMap((limit): Array<ServerProviderUsageWindow> => {
    if (!isRecord(limit)) return [];
    const mins = zcodeWindowMins(numberOf(limit.unit), numberOf(limit.number));
    const total = numberOf(limit.usage);
    const current = numberOf(limit.currentValue);
    const used =
      numberOf(limit.percentage) ??
      (total !== undefined && total > 0 && current !== undefined
        ? (current / total) * 100
        : undefined);
    if (mins === undefined || used === undefined) return [];
    const mcp = limit.type === "TIME_LIMIT" || limit.type === "MCP_LIMIT";
    const resetsAt = isoFromMillis(numberOf(limit.nextResetTime));
    return [
      {
        id: `${mcp ? "mcp" : "tokens"}-${mins}`,
        kind: kindFor(mins),
        label: mcp ? `MCP ${durationLabel(mins)}` : durationLabel(mins),
        usedPercent: clampPercent(used),
        windowDurationMins: mins,
        source: "official",
        ...(resetsAt ? { resetsAt } : {}),
      },
    ];
  });
}

const CODING_PLAN_ID = /^builtin:(zai|bigmodel)-coding-plan$/;

/** The Coding Plan key in ZCode's `v2/config.json`, as the ACP bridge and the app read it. */
export function zcodeCodingPlan(text: string): { apiKey: string; host: string } | undefined {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    return undefined;
  }
  const providers = isRecord(config) && isRecord(config.provider) ? config.provider : {};
  for (const [id, provider] of Object.entries(providers)) {
    const family = CODING_PLAN_ID.exec(id)?.[1];
    if (!family || !isRecord(provider) || provider.enabled !== true) continue;
    const options = isRecord(provider.options) ? provider.options : {};
    const apiKey = stringOf(options.apiKey);
    if (!apiKey) continue;
    const baseUrl = stringOf(options.baseURL) ?? "";
    const zai = family === "zai" || baseUrl.includes("api.z.ai");
    return { apiKey, host: zai ? "https://api.z.ai" : "https://open.bigmodel.cn" };
  }
  return undefined;
}

const readZcodePlanUsage = Effect.fn("AcpPlanUsage.zcode")(function* (
  zcodeHome: string | undefined,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = zcodeHome?.trim() || path.join(yield* HostProcess.HomeDirectory, ".zcode");
  const plan = zcodeCodingPlan(
    yield* fileSystem.readFileString(path.join(home, "v2", "config.json")),
  );
  const checkedAt = yield* nowIso;
  if (!plan) {
    return {
      usageLimits: makeUnavailableUsageLimits({
        checkedAt,
        reason: "unsupported",
        message: "ZCode has no Coding Plan signed in.",
      }),
    } satisfies AcpPlanUsage;
  }
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const response = yield* client.execute(
    HttpClientRequest.get(`${plan.host}/api/monitor/usage/quota/limit`).pipe(
      HttpClientRequest.setHeaders({
        Accept: "application/json",
        Authorization: `Bearer ${plan.apiKey}`,
      }),
    ),
  );
  const body = yield* response.json;
  const data = isRecord(body) ? body.data : undefined;
  const windows = zcodeQuotaWindows(data);
  const level = isRecord(data) ? stringOf(data.level) : undefined;
  return {
    usageLimits: windows.length
      ? makeUsageLimits({ checkedAt, windows })
      : makeUnavailableUsageLimits({
          checkedAt,
          reason: "probeFailed",
          message: "ZCode returned no quota windows.",
        }),
    planLabel: level ? `Coding Plan ${level[0]!.toUpperCase()}${level.slice(1)}` : "Coding Plan",
  } satisfies AcpPlanUsage;
});

const FASTCTX_ACP_EXECUTABLE = /^fastctx-acp(?:\.py)?$/i;

export function isFastctxAcpCommand(
  commandPath: string,
  commandArgs: ReadonlyArray<string>,
): boolean {
  return [commandPath, ...commandArgs].some((part) =>
    FASTCTX_ACP_EXECUTABLE.test(part.split(/[\\/]/).pop() ?? ""),
  );
}

const fastctxCall = Effect.fn("AcpPlanUsage.fastctxCall")(function* (
  connection: { readonly url: string; readonly cookie: string },
  call: Record<string, unknown>,
  timeout: number,
) {
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  // The request fastctx-web's own page sends (static/app.js `post`).
  const response = yield* client.execute(
    HttpClientRequest.post(`${connection.url}/api/call`).pipe(
      HttpClientRequest.setHeaders({ "X-Fx": "1", Cookie: connection.cookie }),
      HttpClientRequest.bodyJsonUnsafe({ call, timeout }),
    ),
  );
  const body = yield* response.json;
  const reply = isRecord(body) ? body.reply : undefined;
  if (isRecord(reply) && "Err" in reply) {
    return yield* Effect.fail({ _tag: "FastctxCallRefused" as const, call: String(call.call) });
  }
  return isRecord(reply) && "Ok" in reply ? reply.Ok : reply;
});

const readFastctxPlanUsage = Effect.fn("AcpPlanUsage.fastctx")(function* (
  environment: NodeJS.ProcessEnv,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const url = (environment.FASTCTX_WEB_URL?.trim() || "http://127.0.0.1:8765").replace(/\/+$/, "");
  const conf =
    environment.FASTCTX_WEB_CONF?.trim() ||
    path.join(yield* HostProcess.HomeDirectory, ".fastctx-web");
  const token = (yield* fileSystem.readFileString(path.join(conf, "token"))).trim();
  const port = /:(\d+)$/.exec(url)?.[1] ?? "80";
  const connection = { url, cookie: `fxk_${port}=${token}` };
  const now = yield* Clock.currentTimeMillis;
  const [loginsReply, world] = yield* Effect.all(
    [
      fastctxCall(connection, { call: "agent_logins", machine: null }, 90),
      fastctxCall(connection, { call: "world_now" }, 30).pipe(Effect.orElseSucceed(() => null)),
    ],
    { concurrency: 2 },
  );
  const shown = shownFastctxLogins(parseFastctxLogins(loginsReply, now));
  const mine = fastctxMyAccounts(world);
  const readable = shown.filter((login) => login.five ?? login.week);
  // The ledger behind the estimate, one report per login (fastctx-web loads the same).
  const reports = yield* Effect.forEach(
    readable,
    (login) =>
      fastctxCall(
        connection,
        { call: "agent_usage", machine: login.machine, agent: login.agent, dir: login.dir },
        100,
      ).pipe(
        Effect.map(
          (report) =>
            [
              login.id,
              estimateFastctxLogin(login, report, mine, parseFastctxAssists(world, login)),
            ] as const,
        ),
        Effect.option,
      ),
    { concurrency: 3 },
  );
  const estimates = new Map(
    reports.flatMap((entry) => (entry._tag === "Some" ? [entry.value] : [])),
  );
  const main = readable.find((login) => login.agent === "claude") ?? readable[0];
  const mainEstimate = main ? estimates.get(main.id) : undefined;
  // Your share of the plate fastctx reckons this week, which moves with recent weeks' readings.
  const myBudget = mainEstimate?.hasUsd ? mainEstimate.mineCap : undefined;
  const mineWeek = myBudget
    ? [...estimates.values()].reduce((sum, estimate) => sum + estimate.mineWeek, 0)
    : undefined;
  const windows = fastctxWindows(main, mineWeek, myBudget);
  const checkedAt = yield* nowIso;
  const sections = shown.flatMap((login) => fastctxLoginSections(login, estimates.get(login.id)));
  return {
    usageLimits: windows.length
      ? { ...makeUsageLimits({ checkedAt, windows }), sections, footnote: FASTCTX_FOOTNOTE }
      : makeUnavailableUsageLimits({
          checkedAt,
          reason: "probeFailed",
          message: "fastctx has no limit readings yet.",
        }),
    ...(main
      ? { planLabel: `${main.agent === "codex" ? "Codex" : "Claude"} · ${main.machine}` }
      : {}),
  } satisfies AcpPlanUsage;
});

/** The bridge to the App, or `agy-acp-skills`, the wrapper that runs `agy acp` and renames skills. */
const ANTIGRAVITY_ACP_EXECUTABLE = /^(?:antigravity-acp|agy-acp-skills)(?:\.py)?$/i;

/**
 * The bridge to the App, the skills wrapper, or the official CLI as an ACP server (`agy acp`).
 * The CLI's sign-in is the App's account, so its limits are the ones the App's language server
 * reports while it runs.
 */
export function isAntigravityAcpCommand(
  commandPath: string,
  commandArgs: ReadonlyArray<string>,
): boolean {
  const name = (part: string) => part.split(/[\\/]/).pop() ?? "";
  return (
    [commandPath, ...commandArgs].some((part) => ANTIGRAVITY_ACP_EXECUTABLE.test(name(part))) ||
    (/^agy(?:\.exe)?$/i.test(name(commandPath)) && commandArgs[0] === "acp")
  );
}

/** The ports and CSRF token the App's language server writes to `daemon/hub_<port>.json`. */
export function antigravityHub(text: string): { port: number; csrfToken: string } | undefined {
  let hub: unknown;
  try {
    hub = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(hub)) return undefined;
  const port = numberOf(hub.httpPort);
  const csrfToken = stringOf(hub.csrfToken);
  return port !== undefined && csrfToken ? { port, csrfToken } : undefined;
}

const AG_WINDOW_MINS: Readonly<Record<string, number>> = { "5h": 5 * HOUR, weekly: WEEK };

/** What the App says under its quota panel, put shortly enough to translate. */
const ANTIGRAVITY_FOOTNOTE =
  "Models in a group share one 5-hour and one weekly limit; quota is spent in proportion to the cost of the tokens.";

function antigravityGroupName(name: string): string {
  if (/^gemini models$/i.test(name)) return "Gemini";
  if (/^claude and gpt models$/i.test(name)) return "Claude & GPT";
  return name.replace(/^Gemini \d+(?:\.\d+)? /, "");
}

/** `RetrieveUserQuotaSummary` as windows (Gemini's week first) and one section per model group. */
export function antigravityQuota(reply: unknown): {
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly sections: ReadonlyArray<ServerProviderUsageSection>;
  readonly footnote?: string;
} {
  const response = isRecord(reply) && isRecord(reply.response) ? reply.response : {};
  const groups = Array.isArray(response.groups) ? response.groups.filter(isRecord) : [];
  const windows: Array<ServerProviderUsageWindow> = [];
  const sections: Array<ServerProviderUsageSection> = [];
  for (const group of groups) {
    const title = stringOf(group.displayName) ?? "Models";
    const short = antigravityGroupName(title);
    const gauges: Array<ServerProviderUsageSection["gauges"][number]> = [];
    for (const bucket of Array.isArray(group.buckets) ? group.buckets.filter(isRecord) : []) {
      const id = stringOf(bucket.bucketId);
      const mins = AG_WINDOW_MINS[stringOf(bucket.window) ?? ""];
      const remaining = numberOf(bucket.remainingFraction);
      if (!id || mins === undefined || remaining === undefined) continue;
      const usedPercent = clampPercent((1 - remaining) * 100);
      const resetsAt = stringOf(bucket.resetTime);
      const duration = mins === WEEK ? "7 days" : durationLabel(mins);
      windows.push({
        id,
        kind: kindFor(mins),
        label: `${short} · ${duration}`,
        usedPercent,
        windowDurationMins: mins,
        source: "official",
        ...(windows.length === 0 && mins === WEEK ? { primary: true } : {}),
        ...(resetsAt ? { resetsAt } : {}),
      });
      gauges.push({
        label: duration,
        usedPercent,
        source: "official",
        ...(resetsAt ? { resetsAt } : {}),
      });
    }
    if (gauges.length === 0) continue;
    const subtitle = stringOf(group.description)?.replace(/^Models within this group:\s*/i, "");
    sections.push({
      title,
      ...(subtitle ? { subtitle } : {}),
      gauges,
      facts: [],
      breakdowns: [],
    });
  }
  // The App lists Gemini's week first; a week that is not first still leads the top bar.
  if (!windows.some((window) => window.primary)) {
    const week = windows.find((window) => window.kind === "weekly");
    if (week) windows[windows.indexOf(week)] = { ...week, primary: true };
  }
  return { windows, sections, ...(sections.length ? { footnote: ANTIGRAVITY_FOOTNOTE } : {}) };
}

const LS_SERVICE = "exa.language_server_pb.LanguageServerService";

const readAntigravityPlanUsage = Effect.fn("AcpPlanUsage.antigravity")(function* (
  environment: NodeJS.ProcessEnv,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const daemon =
    environment.AG_DAEMON_DIR?.trim() ||
    path.join(yield* HostProcess.HomeDirectory, ".gemini", "antigravity", "daemon");
  const checkedAt = yield* nowIso;
  const names = (yield* fileSystem
    .readDirectory(daemon)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))).filter((name) =>
    /^hub_\d+\.json$/.test(name),
  );
  // The server writes a fresh hub file each time the App starts it; the newest is the live one.
  const dated = yield* Effect.forEach(names, (name) =>
    fileSystem.stat(path.join(daemon, name)).pipe(
      Effect.map((info) => ({
        name,
        at: Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() }),
      })),
      Effect.orElseSucceed(() => ({ name, at: 0 })),
    ),
  );
  const newest = dated.toSorted((a, b) => b.at - a.at)[0];
  const hub = newest
    ? antigravityHub(yield* fileSystem.readFileString(path.join(daemon, newest.name)))
    : undefined;
  if (!hub) {
    return {
      usageLimits: makeUnavailableUsageLimits({
        checkedAt,
        reason: "probeFailed",
        message: "Antigravity is not running.",
      }),
    } satisfies AcpPlanUsage;
  }
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  // The same call the App's quota panel makes to its own language server.
  const call = (method: string) =>
    client
      .execute(
        HttpClientRequest.post(`http://127.0.0.1:${hub.port}/${LS_SERVICE}/${method}`).pipe(
          HttpClientRequest.setHeaders({
            "Connect-Protocol-Version": "1",
            "x-codeium-csrf-token": hub.csrfToken,
          }),
          HttpClientRequest.bodyJsonUnsafe({}),
        ),
      )
      .pipe(Effect.flatMap((response) => response.json));
  const [quota, status] = yield* Effect.all(
    [
      call("RetrieveUserQuotaSummary"),
      call("GetUserStatus").pipe(Effect.orElseSucceed(() => null)),
    ],
    { concurrency: 2 },
  );
  const { windows, sections, footnote } = antigravityQuota(quota);
  const user = isRecord(status) && isRecord(status.userStatus) ? status.userStatus : {};
  const tier = isRecord(user.userTier) ? stringOf(user.userTier.name) : undefined;
  return {
    usageLimits: windows.length
      ? {
          ...makeUsageLimits({ checkedAt, windows }),
          sections,
          ...(footnote ? { footnote } : {}),
        }
      : makeUnavailableUsageLimits({
          checkedAt,
          reason: "probeFailed",
          message: "Antigravity returned no quota groups.",
        }),
    ...(tier ? { planLabel: tier } : {}),
  } satisfies AcpPlanUsage;
});

const MCODE_EXECUTABLE = /^mcode(?:\.exe|\.cmd)?$/i;

/** MiniMax Code as an ACP server (`mcode acp`), launched directly or through `env`. */
export function isMcodeAcpCommand(
  commandPath: string,
  commandArgs: ReadonlyArray<string>,
): boolean {
  const parts = [commandPath, ...commandArgs];
  const at = parts.findIndex((part) => MCODE_EXECUTABLE.test(part.split(/[\\/]/).pop() ?? ""));
  return at >= 0 && parts[at + 1] === "acp";
}

/** Where MiniMax Code reads its quota, by the region its sign-in belongs to. */
const MINIMAX_QUOTA_HOSTS: Readonly<Record<string, string>> = {
  cn: "https://www.minimaxi.com",
  en: "https://platform.minimax.io",
};

/** The region MiniMax Code signed in to, from `preferences/mcode-region.json`. */
export function minimaxRegion(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const preferences: unknown = JSON.parse(text);
    const regions =
      isRecord(preferences) && isRecord(preferences.regions) ? preferences.regions : {};
    const region = stringOf(regions.prod);
    return region !== undefined && region in MINIMAX_QUOTA_HOSTS ? region : undefined;
  } catch {
    return undefined;
  }
}

/** The newest access token of MiniMax Code's sign-in (`auth.json`), with when it expires. */
export function minimaxSignIn(
  text: string,
): { readonly accessToken: string; readonly expiresAtMs: number | undefined } | undefined {
  let auth: unknown;
  try {
    auth = JSON.parse(text);
  } catch {
    return undefined;
  }
  const records = isRecord(auth) && isRecord(auth.records) ? Object.values(auth.records) : [];
  return records
    .filter(isRecord)
    .flatMap((record) => {
      const accessToken = stringOf(record.accessToken);
      return accessToken ? [{ accessToken, expiresAtMs: numberOf(record.expiresAtMs) }] : [];
    })
    .toSorted((a, b) => (b.expiresAtMs ?? 0) - (a.expiresAtMs ?? 0))[0];
}

/** One limit of a `model_remains` entry: `usage_count` is what is left, as MiniMax Code reads it. */
function minimaxLimit(entry: Record<string, unknown>, period: "interval" | "weekly") {
  const prefix = period === "interval" ? "current_interval" : "current_weekly";
  // Status 3 is a limit the plan does not count.
  if (numberOf(entry[`${prefix}_status`]) === 3) return undefined;
  const total = numberOf(entry[`${prefix}_total_count`]);
  const left = numberOf(entry[`${prefix}_usage_count`]);
  const remainingPercent =
    numberOf(entry[`${prefix}_remaining_percent`]) ??
    (total !== undefined && total > 0 && left !== undefined ? (left / total) * 100 : undefined);
  if (remainingPercent === undefined) return undefined;
  const start = numberOf(entry[period === "interval" ? "start_time" : "weekly_start_time"]);
  const end = numberOf(entry[period === "interval" ? "end_time" : "weekly_end_time"]);
  const spanMins =
    start !== undefined && end !== undefined && end > start
      ? Math.round((end - start) / 60_000)
      : undefined;
  const resetsAt = end !== undefined && end > 0 ? isoFromMillis(end) : undefined;
  return {
    usedPercent: clampPercent(100 - remainingPercent),
    mins: spanMins ?? (period === "interval" ? 5 * HOUR : WEEK),
    ...(resetsAt ? { resetsAt } : {}),
    ...(total !== undefined && total > 0 && left !== undefined
      ? { amount: `${Math.max(0, left)} / ${total}` }
      : {}),
  };
}

/**
 * `GET /v1/api/openplatform/coding_plan/remains` as quota windows: the plan's own five-hour and
 * weekly limits, and video generation (counted in tasks) as a section of its own. A card with
 * sections shows only them, so the model limits get a section too.
 */
export function minimaxQuota(reply: unknown): {
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly sections: ReadonlyArray<ServerProviderUsageSection>;
} {
  const entries =
    isRecord(reply) && Array.isArray(reply.model_remains)
      ? reply.model_remains.filter(isRecord)
      : [];
  const general =
    entries.find((entry) => (stringOf(entry.model_name) ?? "").toLowerCase() === "general") ??
    entries.find((entry) => !/video/i.test(stringOf(entry.model_name) ?? "")) ??
    entries[0];
  const windows: Array<ServerProviderUsageWindow> = [];
  for (const period of ["interval", "weekly"] as const) {
    const limit = general ? minimaxLimit(general, period) : undefined;
    if (!limit) continue;
    windows.push({
      id: `general-${limit.mins}`,
      kind: kindFor(limit.mins),
      label: limit.mins === WEEK ? "Weekly" : durationLabel(limit.mins),
      usedPercent: limit.usedPercent,
      windowDurationMins: limit.mins,
      source: "official",
      ...(limit.resetsAt ? { resetsAt: limit.resetsAt } : {}),
    });
  }
  const video = entries.find(
    (entry) =>
      /video/i.test(stringOf(entry.model_name) ?? "") &&
      (numberOf(entry.current_interval_total_count) ?? 0) > 0,
  );
  const gauges = (["interval", "weekly"] as const).flatMap((period) => {
    const limit = video ? minimaxLimit(video, period) : undefined;
    if (!limit) return [];
    return [
      {
        label:
          limit.mins === WEEK ? "Weekly" : limit.mins === DAY ? "Daily" : durationLabel(limit.mins),
        usedPercent: limit.usedPercent,
        source: "official" as const,
        hint: "Videos left / total",
        ...(limit.amount ? { amount: limit.amount } : {}),
        ...(limit.resetsAt ? { resetsAt: limit.resetsAt } : {}),
      },
    ];
  });
  if (gauges.length === 0) return { windows, sections: [] };
  const models: ServerProviderUsageSection = {
    title: "Models",
    gauges: windows.map((window) => ({
      label: window.label,
      usedPercent: window.usedPercent,
      source: "official" as const,
      ...(window.resetsAt ? { resetsAt: window.resetsAt } : {}),
    })),
    facts: [],
    breakdowns: [],
  };
  return {
    windows,
    sections: [
      ...(models.gauges.length ? [models] : []),
      { title: "Video generation", gauges, facts: [], breakdowns: [] },
    ],
  };
}

const readMinimaxPlanUsage = Effect.fn("AcpPlanUsage.minimax")(function* (
  environment: NodeJS.ProcessEnv,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dataDir =
    environment.MINIMAX_DATA_DIR?.trim() || path.join(yield* HostProcess.HomeDirectory, ".minimax");
  const checkedAt = yield* nowIso;
  const readText = (file: string) =>
    fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));
  const preferred = minimaxRegion(
    yield* readText(path.join(dataDir, "preferences", "mcode-region.json")),
  );
  const regions = preferred ? [preferred] : Object.keys(MINIMAX_QUOTA_HOSTS);
  let found: { region: string; signIn: NonNullable<ReturnType<typeof minimaxSignIn>> } | undefined;
  for (const region of regions) {
    const text = yield* readText(
      path.join(dataDir, "auth", "prod", region, "mcode-public", "auth.json"),
    );
    const signIn = text === undefined ? undefined : minimaxSignIn(text);
    if (signIn) {
      found = { region, signIn };
      break;
    }
  }
  if (!found) {
    return {
      usageLimits: makeUnavailableUsageLimits({
        checkedAt,
        reason: "unsupported",
        message: "MiniMax Code is not signed in to a MiniMax account.",
      }),
    } satisfies AcpPlanUsage;
  }
  // MiniMax Code renews its own sign-in; renewing it here would rotate the token under it.
  const nowMs = yield* Clock.currentTimeMillis;
  if (found.signIn.expiresAtMs !== undefined && found.signIn.expiresAtMs <= nowMs) {
    return {
      usageLimits: makeUnavailableUsageLimits({
        checkedAt,
        reason: "probeFailed",
        message: "MiniMax Code's sign-in has expired; open MiniMax Code to renew it.",
      }),
    } satisfies AcpPlanUsage;
  }
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  // The request MiniMax Code makes for its own quota line.
  const url = new URL(
    "/v1/api/openplatform/coding_plan/remains",
    MINIMAX_QUOTA_HOSTS[found.region],
  );
  url.searchParams.set("business", "Agent");
  url.searchParams.set("device_platform", "mcode");
  const response = yield* client.execute(
    HttpClientRequest.get(url.toString()).pipe(
      HttpClientRequest.setHeaders({
        Accept: "application/json",
        Authorization: `Bearer ${found.signIn.accessToken}`,
      }),
    ),
  );
  const body = yield* response.json;
  const status =
    isRecord(body) && isRecord(body.base_resp) ? numberOf(body.base_resp.status_code) : 0;
  const { windows, sections } = status === 0 ? minimaxQuota(body) : { windows: [], sections: [] };
  return {
    usageLimits: windows.length
      ? { ...makeUsageLimits({ checkedAt, windows }), sections }
      : makeUnavailableUsageLimits({
          checkedAt,
          reason: "probeFailed",
          message:
            status === 0
              ? "MiniMax returned no plan quota for this account."
              : "MiniMax refused the quota reading; sign in to MiniMax Code again.",
        }),
  } satisfies AcpPlanUsage;
});

const unreadable = (message: string) =>
  Effect.map(nowIso, (checkedAt): AcpPlanUsage => ({
    usageLimits: makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed", message }),
  }));

/** The plan-usage reader for agents sold by subscription, or undefined for the rest. */
export function acpPlanUsageReader(
  settings: AcpRegistrySettings,
  environment: NodeJS.ProcessEnv,
): Effect.Effect<AcpPlanUsage, never, FileSystem.FileSystem | Path.Path> | undefined {
  if (settings.source !== "local") return undefined;
  if (isZcodeAcpCommand(settings.commandPath, settings.commandArgs)) {
    return readZcodePlanUsage(environment.ZCODE_HOME).pipe(
      Effect.timeout("15 seconds"),
      Effect.provide(FetchHttpClient.layer),
      Effect.catch(() => unreadable("Could not read the ZCode Coding Plan quota.")),
    );
  }
  if (isFastctxAcpCommand(settings.commandPath, settings.commandArgs)) {
    return readFastctxPlanUsage(environment).pipe(
      Effect.timeout("20 seconds"),
      Effect.provide(FetchHttpClient.layer),
      Effect.catch(() => unreadable("Could not reach fastctx-web for limit readings.")),
    );
  }
  if (isAntigravityAcpCommand(settings.commandPath, settings.commandArgs)) {
    return readAntigravityPlanUsage(environment).pipe(
      Effect.timeout("15 seconds"),
      Effect.provide(FetchHttpClient.layer),
      Effect.catch(() => unreadable("Could not read Antigravity's quota from the App.")),
    );
  }
  if (isMcodeAcpCommand(settings.commandPath, settings.commandArgs)) {
    return readMinimaxPlanUsage(environment).pipe(
      Effect.timeout("15 seconds"),
      Effect.provide(FetchHttpClient.layer),
      Effect.catch(() => unreadable("Could not read the MiniMax plan quota.")),
    );
  }
  return undefined;
}
