import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools, limitPoolId } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_QUOTA_PREFERENCES,
  quotaAccounts,
  createInstanceSettingsSelector,
  createQuotaAccountsSelector,
  quotaPins,
  quotaShownIds,
  quotaState,
  quotaWindow,
  quotaWindowPairs,
  quotaWindows,
  withQuotaIcons,
} from "./quotaTopbarModel";

const now = Date.parse("2026-10-24T12:00:00Z");
function provider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "private@example.invalid" },
    checkedAt: new Date(now).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "5h",
          usedPercent: 28,
          resetsAt: new Date(now + 3600000).toISOString(),
          windowDurationMins: 300,
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Week",
          usedPercent: 38,
          resetsAt: new Date(now + 86400000).toISOString(),
        },
      ],
    },
    ...overrides,
  };
}
function present(providers: readonly ServerProvider[], phase = "connected", environment = "env") {
  return new Map([
    [
      EnvironmentId.make(environment),
      { entry: { target: { label: "Test" } }, connection: { phase }, serverConfig: { providers } },
    ],
  ]);
}
describe("quota topbar data", () => {
  it("ignores provider probes/catalogs but refreshes quota, account and connection changes", () => {
    const select = createQuotaAccountsSelector();
    const original = provider();
    const first = select(present([original]));
    expect(select(present([{ ...original, checkedAt: "2026-10-24T13:00:00Z", models: [] }]))).toBe(
      first,
    );
    const limits = { ...original.usageLimits!, windows: [] };
    const changed = select(present([{ ...original, usageLimits: limits }]));
    expect(changed).not.toBe(first);
    expect(changed[0]!.limits).toBe(limits);
    const renamed = select(present([{ ...original, displayName: "Other" }]));
    expect(renamed[0]!.alias).toContain("Other");
    const disconnected = select(present([original], "disconnected"));
    expect(disconnected[0]!.connected).toBe(false);
    const unavailable = select(present([{ ...original, availability: "unavailable" }]));
    expect(unavailable).not.toBe(first);
    expect(select(present([]))).toEqual([]);
    expect(select(new Map())).toEqual([]);
  });
  it("does not hide an unreadable workspace behind another workspace on the same email", () => {
    const accounts = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("one"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "one" },
        }),
        provider({
          instanceId: ProviderInstanceId.make("two"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "two" },
          usageLimits: undefined,
        }),
      ]),
    );
    expect(accounts).toHaveLength(2);
    expect(accounts.filter((a) => !a.limits)).toHaveLength(1);
  });
  it("merges the same subscription across environments without exposing account identifiers", () => {
    const accounts = quotaAccounts(
      new Map([
        ...present([provider()], "connected", "a"),
        ...present([provider()], "connected", "b"),
      ]),
    );
    expect(accounts).toHaveLength(1);
    expect(JSON.stringify(accounts)).not.toContain("private@example.invalid");
    expect(quotaPins(DEFAULT_QUOTA_PREFERENCES, accounts)).toEqual([accounts[0]!.id]);
  });
  it("keeps separate accounts and workspaces", () => {
    const accounts = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("one"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "one" },
        }),
        provider({
          instanceId: ProviderInstanceId.make("two"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "two" },
        }),
      ]),
    );
    expect(accounts).toHaveLength(2);
    expect(new Set(accounts.map((a) => a.id)).size).toBe(2);
  });
  it("names each ACP instance by its own name, with its plan as the alias", () => {
    const acp = (id: string, name: string, plan: string, email?: string) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        driver: ProviderDriverKind.make("acpRegistry"),
        displayName: name,
        auth: { status: "unknown", label: plan, ...(email ? { email } : {}) },
      });
    const accounts = quotaAccounts(
      present([
        acp("zcode", "ZCode", "Coding Plan Pro"),
        acp("fastctx", "fastctx", "Claude · machine"),
        acp("antigravity", "Antigravity", "Google AI Pro", "someone@example.invalid"),
      ]),
    );
    expect(accounts.map((a) => [a.title, a.alias])).toEqual([
      ["ZCode", "Coding Plan Pro"],
      ["fastctx", "Claude · machine"],
      ["Antigravity", "Google AI Pro"],
    ]);
  });
  it("shows Antigravity's Gemini 5-hour and weekly windows by default, and lets you pick others", () => {
    const window = (id: string, kind: "session" | "weekly", usedPercent: number) => ({
      id,
      kind,
      label: id,
      usedPercent,
    });
    const agy = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("antigravity"),
          driver: ProviderDriverKind.make("antigravity"),
          usageLimits: {
            checkedAt: new Date(now).toISOString(),
            // The order Google returns them in: the shared Claude & GPT bucket comes first.
            windows: [
              window("3p-5h", "session", 0),
              window("gemini-5h", "session", 11),
              window("3p-weekly", "weekly", 0),
              window("gemini-weekly", "weekly", 8),
            ],
          },
        }),
      ]),
    )[0]!;
    const ids = (preferences = DEFAULT_QUOTA_PREFERENCES) =>
      quotaWindows(agy, preferences).map((w) => w.id);
    expect(ids()).toEqual(["gemini-5h", "gemini-weekly"]);
    expect(quotaWindow(agy, DEFAULT_QUOTA_PREFERENCES)?.id).toBe("gemini-weekly");
    // One window, or the Claude & GPT pair, chosen by hand.
    const choose = (key: string) => ({ ...DEFAULT_QUOTA_PREFERENCES, windows: { [agy.id]: key } });
    expect(ids(choose("weekly:3p-weekly"))).toEqual(["3p-weekly"]);
    expect(ids(choose("session:3p-5h,weekly:3p-weekly"))).toEqual(["3p-5h", "3p-weekly"]);
    expect(ids(choose("weekly:removed"))).toEqual([]);
    expect(quotaWindowPairs(agy).map((pair) => pair.map((w) => w.id))).toEqual([
      ["gemini-5h", "gemini-weekly"],
      ["3p-5h", "3p-weekly"],
    ]);
    // Other agents still show one window and offer no pairs.
    const codex = quotaAccounts(present([provider()]))[0]!;
    expect(quotaWindows(codex, DEFAULT_QUOTA_PREFERENCES)).toHaveLength(1);
    expect(quotaWindowPairs(codex)).toEqual([]);
  });
  it("preserves selected windows and never silently substitutes a missing window", () => {
    const a = quotaAccounts(present([provider()]))[0]!;
    expect(quotaWindow(a, DEFAULT_QUOTA_PREFERENCES)?.kind).toBe("weekly");
    expect(
      quotaWindow(a, { ...DEFAULT_QUOTA_PREFERENCES, windows: { [a.id]: "session:primary" } })
        ?.usedPercent,
    ).toBe(28);
    expect(
      quotaWindow(a, { ...DEFAULT_QUOTA_PREFERENCES, windows: { [a.id]: "weekly:removed" } }),
    ).toBeNull();
  });
  it("keeps cached windows after probe failure, but clears unsupported quotas", () => {
    const base = provider();
    const a = quotaAccounts(
      present([
        { ...base, usageLimits: { ...base.usageLimits!, unavailable: { reason: "probeFailed" } } },
      ]),
    )[0]!;
    expect(a.failed).toBe(true);
    expect(quotaState(a, quotaWindow(a, DEFAULT_QUOTA_PREFERENCES), now)).toEqual({
      remaining: 62,
      state: "stale",
    });
    const unsupported = quotaAccounts(
      present([
        { ...base, usageLimits: { ...base.usageLimits!, unavailable: { reason: "unsupported" } } },
      ]),
    )[0]!;
    expect(
      quotaState(unsupported, quotaWindow(unsupported, DEFAULT_QUOTA_PREFERENCES), now),
    ).toEqual({ remaining: null, state: "unknown" });
  });
  it("labels offline and old snapshots without inventing a balance", () => {
    const a = quotaAccounts(present([provider()], "disconnected"))[0]!;
    expect(quotaState(a, quotaWindow(a, DEFAULT_QUOTA_PREFERENCES), now).state).toBe("stale");
    const live = { ...a, connected: true };
    expect(quotaState(live, quotaWindow(live, DEFAULT_QUOTA_PREFERENCES), now + 660000).state).toBe(
      "stale",
    );
  });
  it("keeps expired values marked refresh-due instead of resetting to 100", () => {
    const a = quotaAccounts(present([provider()]))[0]!;
    const w = {
      ...quotaWindow(a, DEFAULT_QUOTA_PREFERENCES)!,
      resetsAt: new Date(now - 1).toISOString(),
    };
    expect(quotaState(a, w, now)).toEqual({ remaining: 62, state: "reset" });
  });
  it("keeps explicit empty pins and does not replace a temporarily missing pinned account", () => {
    const a = quotaAccounts(present([provider()]));
    expect(quotaPins({ ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [] }, a)).toEqual([]);
    expect(
      quotaPins(
        {
          ...DEFAULT_QUOTA_PREFERENCES,
          pinsEdited: true,
          pins: ["gone", "gone", "a", "b", "c", "d"],
        },
        a,
      ),
    ).toEqual(["gone", "a", "b", "c"]);
  });
  it("includes unreadable enabled channels and excludes disabled ones", () => {
    const accounts = quotaAccounts(
      present([
        provider({ usageLimits: undefined }),
        provider({ instanceId: ProviderInstanceId.make("disabled"), enabled: false }),
      ]),
    );
    expect(accounts).toHaveLength(1);
    expect(quotaState(accounts[0]!, null, now)).toEqual({ remaining: null, state: "unknown" });
  });
  it("recomputes legacy automatic pins when another provider appears", () => {
    const accounts = quotaAccounts(present([provider()]));
    const base = accounts[0]!;
    const antigravity = {
      ...base,
      id: "new-google",
      driver: ProviderDriverKind.make("antigravity"),
    };
    const legacy = { ...DEFAULT_QUOTA_PREFERENCES, pins: [base.id], showNames: false };
    expect(quotaPins(legacy, [...accounts, antigravity])).toContain("new-google");
    expect(quotaPins({ ...legacy, pinsEdited: true }, [...accounts, antigravity])).toEqual([
      base.id,
    ]);
  });
  describe("two logins of one driver", () => {
    const claude = (instance: string, email: string, displayName?: string) =>
      provider({
        instanceId: ProviderInstanceId.make(instance),
        driver: ProviderDriverKind.make("claudeAgent"),
        auth: { status: "authenticated", email },
        ...(displayName ? { displayName } : {}),
      });
    const two = present([
      claude("claude-pro2", "a@example.invalid", "Claude 小号 Pro"),
      claude("claude-pro3", "b@example.invalid", "Claude 小号 3"),
    ]);

    it("titles each login by its instance name, and a lone login by its driver", () => {
      const accounts = quotaAccounts(two);
      expect(accounts.map((a) => a.title)).toEqual(["Claude 小号 Pro", "Claude 小号 3"]);
      expect(accounts.map((a) => a.label)).toEqual(["Claude", "Claude"]);
      expect(
        quotaAccounts(present([claude("claude-pro2", "a@example.invalid", "Mine")]))[0]!.title,
      ).toBe("Claude");
      const unnamed = quotaAccounts(
        present([claude("one", "a@example.invalid"), claude("two", "b@example.invalid", "Claude")]),
      );
      expect(unnamed.map((a) => a.title)).toEqual(["Claude 1", "Claude 2"]);
    });

    it("follows the open thread's login, only while it has quota and the setting is on", () => {
      const accounts = quotaAccounts(two);
      const [pro2, pro3] = accounts as [(typeof accounts)[0], (typeof accounts)[0]];
      const pinned = { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [pro2.id] };
      const on = (instanceId: string) => ({ environmentId: "env", instanceId });
      expect(quotaShownIds(pinned, accounts, on("claude-pro3"))).toEqual({
        ids: [pro3.id, pro2.id],
        followedId: pro3.id,
      });
      expect(quotaShownIds(pinned, accounts, on("claude-pro2"))).toEqual({
        ids: [pro2.id],
        followedId: pro2.id,
      });
      for (const current of [
        null,
        on("unknown"),
        { environmentId: "other", instanceId: "claude-pro3" },
      ])
        expect(quotaShownIds(pinned, accounts, current)).toEqual({
          ids: [pro2.id],
          followedId: null,
        });
      expect(
        quotaShownIds({ ...pinned, followSession: false }, accounts, on("claude-pro3")).followedId,
      ).toBeNull();
      const noQuota = quotaAccounts(
        present([
          claude("claude-pro2", "a@example.invalid"),
          { ...claude("claude-pro3", "b@example.invalid"), usageLimits: undefined },
        ]),
      );
      expect(quotaShownIds(pinned, noQuota, on("claude-pro3")).followedId).toBeNull();
    });

    it("gives each Claude login its own limits card instead of one averaged pool", () => {
      const accounts = collectLimitAccounts(two);
      const pooled = collectLimitPools(accounts, now);
      expect(pooled).toHaveLength(1);
      expect(pooled[0]!.accounts).toHaveLength(2);
      const separate = collectLimitPools(accounts, now, {
        separateDrivers: [ProviderDriverKind.make("claudeAgent")],
      });
      expect(
        separate.flatMap((pool) => pool.accounts.map((a) => a.displayName)).toSorted(),
      ).toEqual(["Claude 小号 3", "Claude 小号 Pro"]);
      expect(separate.every((pool) => pool.accounts.length === 1)).toBe(true);
      expect(new Set(separate.map(limitPoolId)).size).toBe(2);
      const lone = collectLimitPools(
        collectLimitAccounts(present([claude("a", "a@example.invalid")])),
        now,
        {
          separateDrivers: [ProviderDriverKind.make("claudeAgent")],
        },
      );
      expect(lone.map(limitPoolId)).toEqual(["claudeAgent"]);
    });
  });

  describe("logos of ACP logins", () => {
    const settings = (command: string) => ({
      providerInstances: {
        fastctx: {
          driver: ProviderDriverKind.make("acpRegistry"),
          config: { source: "local", commandPath: "/usr/bin/python3", commandArgs: [command] },
        },
        registry: {
          driver: ProviderDriverKind.make("acpRegistry"),
          config: { agentId: " some-agent ", registryIconUrl: "https://cdn.example.invalid/a.svg" },
        },
      },
    });
    const login = (instance: string) => ({
      ...quotaAccounts(present([provider()]))[0]!,
      instances: [
        { environmentId: EnvironmentId.make("env"), instanceId: ProviderInstanceId.make(instance) },
      ],
    });

    it("gives a local agent's login its app icon and a registry agent's its registry icon", () => {
      const byEnvironment = new Map([["env", settings("/x/bin/fastctx-acp")]]);
      const [local, registry, plain, unknown] = withQuotaIcons(
        [login("fastctx"), login("registry"), login("codex"), login("ghost")],
        byEnvironment as never,
      );
      expect(local!.icon).toEqual({ acpRegistryIconUrl: "/agents/fastctx.png" });
      expect(registry!.icon).toEqual({
        acpRegistryIconUrl: "https://cdn.example.invalid/a.svg",
        acpRegistryAgentId: "some-agent",
      });
      // Logins with no instance settings, or whose command is not a known agent, keep their driver's.
      expect(plain!.icon).toBeUndefined();
      expect(unknown!.icon).toBeUndefined();
      expect(
        withQuotaIcons([login("fastctx")], new Map([["env", settings("/x/other")]]) as never)[0]!
          .icon,
      ).toBeUndefined();
    });

    it("keeps the same settings map until an instance setting changes", () => {
      const select = createInstanceSettingsSelector();
      const first = settings("/x/bin/fastctx-acp");
      const configs = (value: typeof first) => new Map([["env", { settings: value }]]);
      const a = select(configs(first) as never);
      expect(select(configs(first) as never)).toBe(a);
      // A config push that replaces the object but not the instance settings changes nothing.
      expect(select(new Map([["env", { settings: { ...first } }]]) as never)).toBe(a);
      const b = select(configs(settings("/x/bin/fastctx-acp")) as never);
      expect(b).not.toBe(a);
    });
  });
});
