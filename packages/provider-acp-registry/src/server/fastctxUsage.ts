import type {
  ServerProviderUsageGauge,
  ServerProviderUsageSection,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { clampPercent } from "@t3tools/provider-core/server/usageLimits";

/**
 * fastctx-web's usage panel, ported: official readings from `agent_logins`, the ledger's estimate
 * from `agent_usage` (static/usage.js `estimate`). Several people share the plan, so the total
 * (official), your week (your share of the reckoned plate) and the others' weeks stay apart.
 */

/** Fable burns quota 2.5× faster than its price, and may use only half the weekly plate. */
const FABLE_TIMES = 2.5;
const FABLE_LINE = 50;
/** fastctx's plate when none was set. */
const DEFAULT_PLATE_USD = 3000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const numberOf = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const stringOf = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);
const micros = (value: unknown) => (numberOf(value) ?? 0) / 1e6;

const usd = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;

function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

interface Reading {
  readonly exact: number;
  readonly resetsAt: string | undefined;
  readonly reset: boolean;
}

export interface FastctxLogin {
  readonly id: string;
  readonly machine: string;
  readonly agent: "claude" | "codex";
  readonly dir: string;
  readonly workbench: boolean;
  readonly who: string;
  readonly plan: string;
  readonly five: Reading | undefined;
  readonly week: Reading | undefined;
  readonly observedAt: string | undefined;
  readonly credits: string | undefined;
  readonly unread: string | undefined;
  readonly plateUsd: number | undefined;
}

function windowOf(limits: Record<string, unknown> | undefined, minutes: number, names: string[]) {
  const value = limits?.kind === "known" && isRecord(limits.value) ? limits.value : undefined;
  const windows = listOf(value?.windows).filter(isRecord);
  return (
    windows.find((w) => w.minutes === minutes) ??
    windows.find((w) => names.includes(String(w.name)))
  );
}

function reading(window: Record<string, unknown> | undefined, now: number): Reading | undefined {
  const tenths = numberOf(window?.used_tenths);
  if (window === undefined || tenths === undefined) return undefined;
  const resetsAt = stringOf(window.resets_at);
  const at = resetsAt ? Date.parse(resetsAt) : NaN;
  return { exact: tenths / 10, resetsAt, reset: Number.isFinite(at) && at <= now };
}

/** `agent_logins`, as fastctx-web's `parseLogins` reads it. */
export function parseFastctxLogins(result: unknown, now: number): ReadonlyArray<FastctxLogin> {
  const out: FastctxLogin[] = [];
  for (const machine of listOf(isRecord(result) ? result.machines : undefined)) {
    if (!isRecord(machine) || machine.kind !== "answered" || !isRecord(machine.logins)) continue;
    const report = machine.logins;
    const machineName = stringOf(report.machine) ?? "";
    for (const agent of ["claude", "codex"] as const) {
      const group = isRecord(report[agent]) ? report[agent] : {};
      for (const login of listOf(group.listed)) {
        if (!isRecord(login)) continue;
        const identity = isRecord(login.identity) ? login.identity : {};
        const whoEntry =
          isRecord(identity.who) && identity.who.kind === "known" ? identity.who : {};
        const who = isRecord(whoEntry.value) ? whoEntry.value : undefined;
        if (who?.logged_in === false) continue;
        const limits = isRecord(login.limits) ? login.limits : undefined;
        const value = limits?.kind === "known" && isRecord(limits.value) ? limits.value : undefined;
        const credits = isRecord(value?.credits) ? value.credits : undefined;
        const dir = stringOf(login.dir) ?? "";
        const plan = stringOf(who?.plan);
        out.push({
          id: `${machineName}|${agent}|${dir}`,
          machine: machineName,
          agent,
          dir,
          workbench: login.workbench === true,
          who:
            stringOf(who?.email) ??
            (dir
              .replace(/[\\/]+$/, "")
              .split(/[\\/]/)
              .pop() ||
              dir),
          plan: plan ? plan[0]!.toUpperCase() + plan.slice(1) : "",
          five: reading(windowOf(limits, 300, ["five_hour", "primary"]), now),
          week: reading(windowOf(limits, 10080, ["seven_day", "secondary"]), now),
          observedAt: stringOf(value?.observed_at),
          credits: credits
            ? credits.unlimited === true
              ? "unlimited"
              : stringOf(credits.balance)
            : undefined,
          unread:
            limits && limits.kind !== "known"
              ? (stringOf(limits.reason) ?? "no limit reading")
              : undefined,
          plateUsd: numberOf(login.week) === undefined ? undefined : micros(login.week),
        });
      }
    }
  }
  return out;
}

/** The logins the panel lists: those fastctx's workbench uses, or every one when none is marked. */
export function shownFastctxLogins(logins: ReadonlyArray<FastctxLogin>) {
  const marked = logins.filter((login) => login.workbench);
  const read = (login: FastctxLogin) => Number(Boolean(login.five ?? login.week));
  return (marked.length ? marked : logins).toSorted(
    (a, b) => read(b) - read(a) || (a.agent === b.agent ? 0 : a.agent === "claude" ? -1 : 1),
  );
}

/** The fastctx accounts this machine signs in as (`world_now` accounts → hub logins). */
export function fastctxMyAccounts(worldNow: unknown): ReadonlyArray<string> {
  const hubs = isRecord(worldNow) && isRecord(worldNow.accounts) ? worldNow.accounts.hubs : [];
  return listOf(hubs).flatMap((hub) =>
    isRecord(hub)
      ? listOf(hub.logins).flatMap((account) =>
          typeof account === "string" ? [`${String(hub.hub)}|${account}`] : [],
        )
      : [],
  );
}

/** What the hub gives an account of a login (`world_now` accounts → hub `assists`). */
export interface FastctxAssist {
  readonly hub: string;
  readonly account: string;
  /** Percent of the plan set for this account; the account that manages the login has none. */
  readonly share: number | undefined;
  readonly weeklyUsd: number | undefined;
  readonly manages: boolean;
}

/** The accounts the hub lets use this login, with the share each was given. */
export function parseFastctxAssists(
  worldNow: unknown,
  login: Pick<FastctxLogin, "machine" | "agent" | "dir">,
): ReadonlyArray<FastctxAssist> {
  const hubs = isRecord(worldNow) && isRecord(worldNow.accounts) ? worldNow.accounts.hubs : [];
  return listOf(hubs).flatMap((hub) => {
    if (!isRecord(hub)) return [];
    return listOf(hub.assists).flatMap((entry) => {
      if (
        !isRecord(entry) ||
        entry.machine !== login.machine ||
        entry.agent !== login.agent ||
        entry.home !== login.dir
      ) {
        return [];
      }
      const account = stringOf(entry.account);
      if (account === undefined) return [];
      const weekly = numberOf(entry.weekly);
      return [
        {
          hub: String(hub.hub),
          account,
          share: numberOf(entry.share),
          weeklyUsd: weekly === undefined ? undefined : weekly / 1e6,
          manages: entry.manages === true,
        },
      ];
    });
  });
}

interface Person {
  readonly name: string;
  readonly mine: boolean;
  /** Quota dollars this week, Fable counted ×2.5. */
  week: number;
  /** Fable's quota dollars this week (×2.5). */
  fable: number;
  tokens: number;
  day: number;
  dayTokens: number;
}

/** Another account on the plan: what the ledger has for it, against the share it was given. */
interface Other {
  readonly name: string;
  readonly week: number;
  readonly fable: number;
  /** Its share as the hub set it, when it did. */
  readonly sharePct: number | undefined;
  /** Dollars of the reckoned plate that share comes to. */
  readonly cap: number;
}

export interface FastctxEstimate {
  readonly hasUsd: boolean;
  readonly people: ReadonlyArray<Person>;
  /** The weekly plate fastctx reckons from recent weeks: what 100% of the official week costs. */
  readonly plate: number;
  /** The plate as set, before fastctx's weekly reckoning adjusts it. */
  readonly basePlate: number;
  /** Your part of the reckoned plate, in dollars. */
  readonly mineCap: number;
  /** Your part as a percentage of the plate. */
  readonly myShare: number;
  /**
   * Where it comes from: the hub set it (`set`), it is what the hub left after the others' shares
   * (`remainder`), or the hub told nothing and the plan is split equally (`equal`).
   */
  readonly shareSource: "set" | "remainder" | "equal";
  /** Accounts on the plan: you and everyone else the hub or the ledger names. */
  readonly accountCount: number;
  /** The other accounts, those without ledger spend included. */
  readonly others: ReadonlyArray<Other>;
  /** Everyone's ledger dollars this week. */
  readonly week: number;
  readonly mineWeek: number;
  readonly mineFable: number;
  /** Everyone's Fable dollars this week (×2.5), against the Fable line. */
  readonly fable: number;
  /** Your ledger dollars inside the official five-hour window (the ledger keeps hours only for you). */
  readonly fiveMine: number | undefined;
  /** Your week by model: the ledger itemises only this machine's own accounts. */
  readonly models: ReadonlyArray<{
    readonly model: string;
    readonly quota: number;
    readonly tokens: number;
  }>;
  /** Everyone's ledger dollars as a share of the reckoned plate. */
  readonly weekPct: number;
  readonly fablePct: number;
  /** Official weekly percentage the ledger does not account for. */
  readonly elsewhere: number;
  /** Your last 24 hours and this week's tokens: the ledger keeps them only for you. */
  readonly day: number;
  readonly dayTokens: number;
  readonly weekTokens: number;
}

/** fastctx-web's `estimate`, plus this machine's own spend and each account's share. */
export function estimateFastctxLogin(
  login: FastctxLogin,
  report: unknown,
  mine: ReadonlyArray<string>,
  assists: ReadonlyArray<FastctxAssist> = [],
): FastctxEstimate {
  const r = isRecord(report) ? report : {};
  const people = new Map<string, Person>();
  /** Indexes into `people` of your own entries, which `hours[].person` points at. */
  const mineIndexes = new Set<number>();
  let hasUsd = false;
  for (const [index, entry] of listOf(r.people).entries()) {
    if (!isRecord(entry)) continue;
    const account = isRecord(entry.account) ? entry.account : undefined;
    const isMine = !account || mine.includes(`${String(account.hub)}|${String(account.account)}`);
    if (isMine) mineIndexes.add(index);
    const name = isMine ? "Me" : (stringOf(account?.account) ?? "?");
    const week = isRecord(entry.week) ? entry.week : {};
    const fableEntry = isRecord(entry.fable) ? entry.fable : {};
    const counted = isRecord(entry.counted) ? entry.counted : {};
    const day = isRecord(entry.day) ? entry.day : {};
    if (numberOf(week.usd) !== undefined) hasUsd = true;
    const fableUsd = micros(fableEntry.usd);
    const weekQuota =
      numberOf(counted.week) !== undefined
        ? micros(counted.week)
        : micros(week.usd) + fableUsd * (FABLE_TIMES - 1);
    const fableQuota =
      numberOf(counted.fable) !== undefined ? micros(counted.fable) : fableUsd * FABLE_TIMES;
    const had = people.get(name) ?? {
      name,
      mine: isMine,
      week: 0,
      fable: 0,
      tokens: 0,
      day: 0,
      dayTokens: 0,
    };
    had.week += weekQuota;
    had.fable += fableQuota;
    had.tokens += numberOf(week.tokens) ?? 0;
    had.day += micros(day.usd);
    had.dayTokens += numberOf(day.tokens) ?? 0;
    people.set(name, had);
  }
  const sorted = [...people.values()].toSorted((a, b) => b.week - a.week || b.tokens - a.tokens);
  const reckoning = isRecord(r.reckoning) ? r.reckoning : undefined;
  const plate =
    numberOf(reckoning?.week) !== undefined
      ? micros(reckoning?.week)
      : (login.plateUsd ?? DEFAULT_PLATE_USD);
  const basePlate =
    numberOf(reckoning?.base) !== undefined ? micros(reckoning?.base) : (login.plateUsd ?? plate);
  const week = sorted.reduce((sum, p) => sum + p.week, 0);
  const fable = sorted.reduce((sum, p) => sum + p.fable, 0);
  const minePeople = sorted.filter((p) => p.mine);
  // The ledger's hours are its own accounts' (each names its person), so they tell your share of
  // the five-hour window, not the window's total: the official percentage counts everyone.
  // An hour without a person can be told apart only when every person is you.
  const hours = listOf(r.hours).filter(isRecord);
  const attributed =
    mineIndexes.size === listOf(r.people).length ||
    hours.every((hour) => numberOf(hour.person) !== undefined);
  let fiveMine: number | undefined;
  const fiveReset = login.five?.resetsAt ? Date.parse(login.five.resetsAt) : NaN;
  if (hasUsd && attributed && login.five && !login.five.reset && Number.isFinite(fiveReset)) {
    const from = fiveReset - 5 * 3_600_000;
    fiveMine = 0;
    for (const hour of hours) {
      const person = numberOf(hour.person);
      if (person !== undefined && !mineIndexes.has(person)) continue;
      const at = Date.parse(String(hour.at));
      if (at >= from) fiveMine += micros(hour.usd) + micros(hour.fable) * (FABLE_TIMES - 1);
    }
  }
  const weekReport = isRecord(r.week) ? r.week : {};
  const models = listOf(weekReport.models)
    .filter(isRecord)
    .map((m) => {
      const model = stringOf(m.model) ?? "unknown";
      return {
        model,
        quota: micros(m.usd) * (/fable/i.test(model) ? FABLE_TIMES : 1),
        tokens: numberOf(m.tokens) ?? 0,
      };
    })
    .filter((m) => m.quota > 0 || m.tokens > 0)
    .toSorted((a, b) => b.quota - a.quota || b.tokens - a.tokens);
  const weekPct = plate ? (week / plate) * 100 : 0;
  // Shares. The hub sets one per account but the one that manages the login, whose part is what
  // the others leave; when it says nothing at all, the plan is split equally.
  const isMineAssist = (a: FastctxAssist) => mine.includes(`${a.hub}|${a.account}`);
  const otherAssists = assists.filter((a) => !isMineAssist(a));
  const otherNames = new Set([
    ...sorted.filter((p) => !p.mine).map((p) => p.name),
    ...otherAssists.map((a) => a.account),
  ]);
  const accountCount = otherNames.size + 1;
  const mineSet = assists
    .filter(isMineAssist)
    .reduce<number | undefined>(
      (sum, a) => (a.share === undefined ? sum : (sum ?? 0) + a.share),
      undefined,
    );
  const everyoneElseHasAShare = [...otherNames].every((name) =>
    otherAssists.some((a) => a.account === name && a.share !== undefined),
  );
  const leftOver =
    otherNames.size > 0 && everyoneElseHasAShare
      ? 100 - otherAssists.reduce((sum, a) => sum + (a.share ?? 0), 0)
      : undefined;
  const shareSource =
    mineSet !== undefined && mineSet > 0
      ? "set"
      : leftOver !== undefined && leftOver > 0
        ? "remainder"
        : "equal";
  const myShare =
    shareSource === "set" ? mineSet! : shareSource === "remainder" ? leftOver! : 100 / accountCount;
  const others = [...otherNames]
    .map((name): Other => {
      const person = sorted.find((p) => !p.mine && p.name === name);
      const assist = otherAssists.find((a) => a.account === name);
      const sharePct = assist?.share;
      return {
        name,
        week: person?.week ?? 0,
        fable: person?.fable ?? 0,
        sharePct,
        cap:
          sharePct !== undefined
            ? (plate * sharePct) / 100
            : (assist?.weeklyUsd ?? plate / accountCount),
      };
    })
    .toSorted((a, b) => b.week - a.week || a.name.localeCompare(b.name));
  return {
    hasUsd,
    people: sorted,
    plate,
    basePlate,
    mineCap: (plate * myShare) / 100,
    myShare,
    shareSource,
    accountCount,
    others,
    week,
    mineWeek: minePeople.reduce((sum, p) => sum + p.week, 0),
    mineFable: minePeople.reduce((sum, p) => sum + p.fable, 0),
    fable,
    fiveMine,
    models,
    weekPct,
    fablePct: plate ? (fable / ((plate * FABLE_LINE) / 100)) * 100 : 0,
    elsewhere: login.week && !login.week.reset ? Math.max(0, login.week.exact - weekPct) : 0,
    day: minePeople.reduce((sum, p) => sum + p.day, 0),
    dayTokens: minePeople.reduce((sum, p) => sum + p.dayTokens, 0),
    weekTokens: minePeople.reduce((sum, p) => sum + p.tokens, 0),
  };
}

function officialGauge(label: string, read: Reading | undefined): ServerProviderUsageGauge[] {
  if (!read) return [];
  return [
    {
      label,
      usedPercent: read.reset ? 0 : clampPercent(read.exact),
      source: "official",
      ...(read.resetsAt && !read.reset ? { resetsAt: read.resetsAt } : {}),
    },
  ];
}

/** The login a total is read from: machine, account, plan and agent. */
function loginName(login: FastctxLogin) {
  return [login.machine, login.who, login.plan, login.agent === "codex" ? "Codex" : "Claude"]
    .filter(Boolean)
    .join(" · ");
}

const share = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);

const percentText = (value: number) =>
  Number.isInteger(Math.round(value * 10) / 10)
    ? String(Math.round(value))
    : (Math.round(value * 10) / 10).toFixed(1);

/**
 * One login's module, in three parts kept apart: the total, which the official readings give for
 * everyone on the shared plan; your week, your ledger dollars against your share of the plate
 * fastctx reckons; and the others' weeks, each against its own share, as the ledger reads them.
 */
export function fastctxLoginSections(
  login: FastctxLogin,
  estimate: FastctxEstimate | undefined,
): ReadonlyArray<ServerProviderUsageSection> {
  const ledger = estimate?.hasUsd ? estimate : undefined;
  const weekReset = login.week?.resetsAt && !login.week.reset ? login.week.resetsAt : undefined;

  const totalGauges: ServerProviderUsageGauge[] = [
    ...officialGauge("5 hours", login.five),
    ...officialGauge("7 days", login.week),
  ];
  if (ledger && login.agent === "claude" && (ledger.fable > 0 || ledger.fablePct > 0)) {
    totalGauges.push({
      label: "Fable",
      usedPercent: clampPercent(ledger.fablePct),
      source: "estimate",
      amount: `${usd(ledger.fable)} / ${usd((ledger.plate * FABLE_LINE) / 100)}`,
      hint: "Fable may use half the weekly plate; there is no official reading.",
    });
  }
  const totalFacts: Array<{ label: string; value: string }> = [];
  if (ledger) {
    totalFacts.push({
      label: "Weekly plate (set · reckoned)",
      value: `${usd(ledger.basePlate)} · ${usd(ledger.plate)}`,
    });
    totalFacts.push({
      label: "Ledger, everyone this week",
      value: `${usd(ledger.week)} · ${Math.round(ledger.weekPct)}%`,
    });
    totalFacts.push({ label: "Accounts on this plan", value: String(ledger.accountCount) });
    if (ledger.elsewhere >= 1) {
      totalFacts.push({ label: "Outside the ledger", value: `≈${Math.round(ledger.elsewhere)}%` });
    }
  }
  if (login.credits) totalFacts.push({ label: "Credits past the limit", value: login.credits });
  const sections: ServerProviderUsageSection[] = [
    {
      title: "Total usage (shared)",
      subtitle: loginName(login),
      ...(login.observedAt ? { observedAt: login.observedAt } : {}),
      gauges: totalGauges,
      facts: totalFacts,
      breakdowns: [],
      ...(login.unread && !login.five && !login.week ? { note: login.unread } : {}),
    },
  ];
  if (!estimate) return sections;

  if (ledger) {
    const facts: Array<{ label: string; value: string }> = [];
    if (ledger.fiveMine !== undefined) {
      facts.push({ label: "In this five-hour window", value: usd(ledger.fiveMine) });
    }
    if (ledger.mineFable > 0) {
      facts.push({ label: "Of which Fable (×2.5)", value: usd(ledger.mineFable) });
    }
    facts.unshift({
      label: "My share of the plan",
      value: `${percentText(ledger.myShare)}% · ${usd(ledger.mineCap)}`,
    });
    facts.push({ label: "Last 24 hours (API price)", value: usd(ledger.day) });
    if (ledger.weekTokens)
      facts.push({ label: "Tokens this week", value: tokens(ledger.weekTokens) });
    const total = ledger.models.reduce((sum, m) => sum + m.quota, 0) || 1;
    sections.push({
      title: "My usage",
      subtitle: "Your share of the reckoned weekly plate",
      highlight: true,
      gauges: [
        {
          label: "My week",
          usedPercent: clampPercent(share(ledger.mineWeek, ledger.mineCap)),
          source: "estimate",
          amount: `${usd(ledger.mineWeek)} / ${usd(ledger.mineCap)}`,
          ...(weekReset ? { resetsAt: weekReset } : {}),
          hint: "Your ledger dollars this week (Fable ×2.5) against your share of the weekly plate fastctx reckons from recent weeks. Your share is the one the hub gives you, else what it leaves after the others' shares, else an equal split.",
        },
      ],
      facts,
      breakdowns: ledger.models.length
        ? [
            {
              title: "This week by model",
              items: ledger.models.slice(0, 5).map((m) => ({
                label: m.model.replace(/^claude-/, ""),
                percent: clampPercent((m.quota / total) * 100),
                amount: usd(m.quota),
              })),
            },
          ]
        : [],
    });
    if (ledger.others.length) {
      sections.push({
        title: "Others on the plan",
        subtitle: "Shown as read",
        gauges: [],
        facts: [],
        breakdowns: [
          {
            title: "This week, each against its own share (share after the name)",
            items: ledger.others.map((o) => {
              const percent = share(o.week, o.cap);
              return {
                label:
                  o.sharePct === undefined ? o.name : `${o.name} · ${percentText(o.sharePct)}%`,
                percent: clampPercent(percent),
                amount: `${usd(o.week)} · ${Math.round(percent)}%`,
                ...(o.fable >= 0.5 ? { detail: `Fable ${usd(o.fable)}` } : {}),
              };
            }),
          },
        ],
      });
    }
  } else if (estimate.weekTokens || estimate.dayTokens) {
    sections.push({
      title: "My usage",
      highlight: true,
      gauges: [],
      facts: [
        { label: "Tokens this week", value: tokens(estimate.weekTokens) },
        { label: "Tokens in the last 24 hours", value: tokens(estimate.dayTokens) },
      ],
      breakdowns: [],
    });
  }
  return sections;
}

/**
 * The windows the quota bar and picker read: your week first, then the official readings of the
 * whole plan. The labels' " · " groups them as "Mine" and "Total" in the bar's popover; the ids stay
 * as they were, since chosen windows are saved by id.
 */
export function fastctxWindows(
  main: FastctxLogin | undefined,
  mineWeek: number | undefined,
  myBudget: number | undefined,
): ReadonlyArray<ServerProviderUsageWindow> {
  const windows: ServerProviderUsageWindow[] = [];
  if (mineWeek !== undefined && myBudget) {
    windows.push({
      id: "mine-week",
      kind: "weekly",
      label: "Mine · This week",
      usedPercent: clampPercent((mineWeek / myBudget) * 100),
      windowDurationMins: 10080,
      primary: true,
      source: "estimate",
      amount: `${usd(mineWeek)} / ${usd(myBudget)}`,
      ...(main?.week?.resetsAt && !main.week.reset ? { resetsAt: main.week.resetsAt } : {}),
    });
  }
  const official = (id: string, label: string, mins: number, read: Reading | undefined) => {
    if (!read) return;
    windows.push({
      id,
      kind: mins === 300 ? "session" : "weekly",
      label,
      usedPercent: read.reset ? 0 : clampPercent(read.exact),
      windowDurationMins: mins,
      source: "official",
      ...(read.resetsAt && !read.reset ? { resetsAt: read.resetsAt } : {}),
    });
  };
  official("official-300", "Total · 5 hours", 300, main?.five);
  official("official-10080", "Total · 7 days", 10080, main?.week);
  return windows;
}

export const FASTCTX_FOOTNOTE =
  "Total: the official percentages, which count everyone on the shared plan. My usage: your ledger dollars (Fable ×2.5) against your share of the weekly plate fastctx reckons from recent weeks, an estimate rather than an official figure. Others: their ledger dollars against their own shares, as read.";
