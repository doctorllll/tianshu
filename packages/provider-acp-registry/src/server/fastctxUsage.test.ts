import { describe, expect, it } from "@effect/vitest";

import {
  estimateFastctxLogin,
  fastctxLoginSections,
  fastctxMyAccounts,
  fastctxWindows,
  parseFastctxLogins,
  shownFastctxLogins,
} from "./fastctxUsage.ts";

const NOW = Date.parse("2026-11-22T16:40:00Z");
const HUB = "w-0123456789abcdef";

const logins = {
  machines: [
    {
      kind: "answered",
      logins: {
        machine: "mac",
        claude: {
          listed: [
            {
              dir: "/Users/a/.claude",
              identity: { who: { kind: "known", value: { logged_in: true } } },
              limits: { kind: "unavailable", reason: "not read yet" },
            },
          ],
        },
      },
    },
    {
      kind: "answered",
      logins: {
        machine: "la",
        claude: {
          listed: [
            {
              dir: "/home/user/.claude-work",
              workbench: true,
              week: 3_300_000_000,
              identity: { who: { kind: "known", value: { logged_in: true, plan: "max" } } },
              limits: {
                kind: "known",
                value: {
                  observed_at: "2026-11-22T16:30:00Z",
                  windows: [
                    {
                      name: "five_hour",
                      minutes: 300,
                      used_tenths: 130,
                      resets_at: "2026-11-22T17:10:00Z",
                    },
                    {
                      name: "seven_day",
                      minutes: 10080,
                      used_tenths: 80,
                      resets_at: "2026-11-28T18:00:00Z",
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    },
  ],
};

const report = {
  reckoning: { base: 3_300_000_000, week: 3_260_484_722 },
  people: [
    {
      account: { hub: HUB, account: "me-account" },
      counted: { week: 104_596_318, fable: 0 },
      week: { usd: 104_596_318, tokens: 301_486_666 },
      day: { usd: 122_815_066, tokens: 353_019_252 },
    },
    {
      account: { hub: HUB, account: "teammate" },
      counted: { week: 73_645_081, fable: 10_086_545 },
      week: { usd: 67_593_154 },
      fable: { usd: 4_034_618 },
    },
    {
      account: { hub: HUB, account: "friend" },
      counted: { week: 72_643_191, fable: 1_231_415 },
      week: { usd: 71_904_342 },
      fable: { usd: 492_566 },
    },
  ],
  // The ledger keeps hours for its own accounts, each naming its person (an index into people).
  hours: [
    { at: "2026-11-22T11:00:00Z", person: 0, usd: 9_000_000 },
    { at: "2026-11-22T12:30:00Z", person: 0, usd: 1_000_000 },
    { at: "2026-11-22T13:00:00Z", person: 0, usd: 20_000_000, fable: 2_000_000 },
    { at: "2026-11-22T13:30:00Z", person: 1, usd: 50_000_000 },
  ],
  week: {
    models: [
      { model: "claude-opus-5-5", usd: 97_448_933 },
      { model: "claude-sonnet-5-5", usd: 1_054_352 },
    ],
  },
};

describe("fastctx usage", () => {
  const all = parseFastctxLogins(logins, NOW);
  const shown = shownFastctxLogins(all);
  const mine = fastctxMyAccounts({ accounts: { hubs: [{ hub: HUB, logins: ["me-account"] }] } });

  it("lists the workbench logins, as fastctx-web does", () => {
    expect(all).toHaveLength(2);
    expect(shown.map((login) => login.machine)).toEqual(["la"]);
    expect(shown[0]).toMatchObject({ plan: "Max", plateUsd: 3300, five: { exact: 13 } });
  });

  it("measures your week against a third of the plate fastctx reckons, not the plate as set", () => {
    const estimate = estimateFastctxLogin(shown[0]!, report, mine);
    expect(estimate.mineWeek).toBeCloseTo(104.596, 2);
    expect(estimate.basePlate).toBe(3300);
    expect(estimate.plate).toBeCloseTo(3260.48, 1);
    expect(estimate.third).toBeCloseTo(1086.83, 1);
    expect(estimate.people.map((p) => p.name)).toEqual(["Me", "teammate", "friend"]);
    // Your hours since the five-hour window opened (12:10): 1 + 20 + 2 × 1.5 for Fable; the
    // teammate's hour is theirs, and the official percentage already counts it.
    expect(estimate.fiveMine).toBeCloseTo(24, 5);

    const [primary, five, week] = fastctxWindows(shown[0], estimate.mineWeek, estimate.third);
    expect(primary).toMatchObject({
      id: "mine-week",
      label: "Mine · This week",
      primary: true,
      source: "estimate",
      amount: "$105 / $1,087",
      resetsAt: "2026-11-28T18:00:00Z",
    });
    expect(primary!.usedPercent).toBeCloseTo(9.62, 1);
    expect(five).toMatchObject({
      id: "official-300",
      label: "Total · 5 hours",
      kind: "session",
      usedPercent: 13,
      source: "official",
    });
    expect(week).toMatchObject({
      id: "official-10080",
      label: "Total · 7 days",
      kind: "weekly",
      usedPercent: 8,
      source: "official",
    });
  });

  it("falls back to the plate as set when fastctx has not reckoned one", () => {
    const { reckoning: _, ...unreckoned } = report;
    const estimate = estimateFastctxLogin(shown[0]!, unreckoned, mine);
    expect(estimate.plate).toBe(3300);
    expect(estimate.third).toBeCloseTo(1100, 5);
  });

  it("leaves your five-hour share unknown when the ledger's hours do not name a person", () => {
    const hours = report.hours.map(({ person: _, ...hour }) => hour);
    expect(estimateFastctxLogin(shown[0]!, { ...report, hours }, mine).fiveMine).toBeUndefined();
  });

  it("keeps the total, your week and the others apart", () => {
    const estimate = estimateFastctxLogin(shown[0]!, report, mine);
    const [total, mineSection, others, ...rest] = fastctxLoginSections(shown[0]!, estimate);
    expect(rest).toEqual([]);

    expect(total!.title).toBe("Total usage (shared)");
    expect(total!.subtitle).toBe("la · .claude-work · Max · Claude");
    expect(total!.highlight).toBeUndefined();
    expect(total!.gauges.map((g) => [g.label, g.source])).toEqual([
      ["5 hours", "official"],
      ["7 days", "official"],
      ["Fable", "estimate"],
    ]);
    expect(total!.facts).toEqual([
      { label: "Weekly plate (set · reckoned)", value: "$3,300 · $3,260" },
      { label: "Ledger, everyone this week", value: "$251 · 8%" },
    ]);

    expect(mineSection!.title).toBe("My usage");
    expect(mineSection!.highlight).toBe(true);
    expect(mineSection!.gauges).toMatchObject([
      {
        label: "My week",
        source: "estimate",
        amount: "$105 / $1,087",
        resetsAt: "2026-11-28T18:00:00Z",
      },
    ]);
    expect(mineSection!.facts).toEqual([
      { label: "In this five-hour window", value: "$24" },
      { label: "Last 24 hours (API price)", value: "$123" },
      { label: "Tokens this week", value: "301.5M" },
    ]);
    expect(mineSection!.breakdowns.map((b) => b.title)).toEqual(["This week by model"]);

    expect(others!.title).toBe("Others on the plan");
    expect(others!.breakdowns[0]!.items).toEqual([
      {
        label: "teammate",
        percent: expect.closeTo(6.78, 1),
        amount: "$74 · 7%",
        detail: "Fable $10",
      },
      { label: "friend", percent: expect.closeTo(6.68, 1), amount: "$73 · 7%", detail: "Fable $1" },
    ]);
  });

  it("shows the official total alone when the ledger cannot be read", () => {
    const sections = fastctxLoginSections(shown[0]!, undefined);
    expect(sections.map((s) => s.title)).toEqual(["Total usage (shared)"]);
    expect(sections[0]!.gauges.map((g) => g.label)).toEqual(["5 hours", "7 days"]);
  });
});
