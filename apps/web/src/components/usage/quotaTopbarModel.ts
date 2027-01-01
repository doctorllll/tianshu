import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { quotaAccounts, type QuotaAccount } from "@t3tools/shared/usageLimits";
export { quotaAccounts, type QuotaAccount } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import type { ServerSettings } from "@t3tools/contracts";

import { acpInstanceIcon } from "../../providerInstances";
import { quotaReadingStale } from "./usageQuotaPresentation";

export const QUOTA_PREFERENCES_KEY = "t3code:quota-topbar:v1";
export const QuotaPreferencesSchema = Schema.Struct({
  pins: Schema.NullOr(Schema.Array(Schema.String)),
  pinsEdited: Schema.optionalKey(Schema.Boolean),
  windows: Schema.Record(Schema.String, Schema.String),
  showNames: Schema.Boolean,
  followSession: Schema.optionalKey(Schema.Boolean),
  /** A ring per login, its service's logo in the middle; absent from older saves, which mean on. */
  compact: Schema.optionalKey(Schema.Boolean),
});
export type QuotaPreferences = typeof QuotaPreferencesSchema.Type;
export const DEFAULT_QUOTA_PREFERENCES: QuotaPreferences = {
  pins: null,
  pinsEdited: false,
  windows: {},
  showNames: true,
  followSession: true,
  compact: true,
};
export const isCompactQuotaBar = (preferences: QuotaPreferences) => preferences.compact !== false;

/** What draws an ACP login's logo: its local agent's app icon, or its registry agent's. */
export interface QuotaAccountIcon {
  readonly acpRegistryIconUrl?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
}
export type QuotaDisplayAccount = QuotaAccount & { readonly icon?: QuotaAccountIcon | undefined };
type InstanceSettings = Pick<ServerSettings, "providerInstances">;

/** Local ACP agents have no driver logo; theirs comes from the instance settings, as in the sidebar. */
export function withQuotaIcons(
  accounts: readonly QuotaAccount[],
  settingsByEnvironment: ReadonlyMap<string, InstanceSettings>,
): readonly QuotaDisplayAccount[] {
  return accounts.map((account) => {
    const ref = account.instances[0];
    const settings = ref ? settingsByEnvironment.get(ref.environmentId) : undefined;
    const icon = ref && settings ? acpInstanceIcon(settings, ref.instanceId) : undefined;
    return icon ? { ...account, icon } : account;
  });
}

/** Each environment's instance settings, the same map until one of them changes. */
export function createInstanceSettingsSelector() {
  let previous: ReadonlyMap<string, InstanceSettings> = new Map();
  return (
    configs: ReadonlyMap<string, { readonly settings: InstanceSettings }>,
  ): ReadonlyMap<string, InstanceSettings> => {
    const next = new Map([...configs].map(([id, config]) => [id, config.settings] as const));
    const same =
      next.size === previous.size &&
      [...next].every(([id, s]) => previous.get(id)?.providerInstances === s.providerInstances);
    if (same) return previous;
    previous = next;
    return next;
  };
}
export function quotaPins(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): readonly string[] {
  if (preferences.pinsEdited === true && preferences.pins !== null)
    return [...new Set(preferences.pins)].slice(0, 4);
  const drivers = new Set<string>();
  // Tianshu leads with the agents sold by subscription. ACP agents share one driver, so each
  // instance counts on its own.
  const priority = ["zcode", "fastctx", "antigravity", "grok", "codex", "claudeAgent"];
  const rank = (account: QuotaAccount) => {
    const ranks = [account.driver, ...account.instances.map((i) => i.instanceId)]
      .map((id) => priority.indexOf(id))
      .filter((index) => index >= 0);
    return ranks.length ? Math.min(...ranks) : 10;
  };
  const group = (account: QuotaAccount) =>
    account.driver === "acpRegistry" ? account.id : account.driver;
  return [...accounts]
    .sort((a, b) => rank(a) - rank(b))
    .filter((a) => {
      if (
        !a.limits?.windows.length ||
        a.limits.unavailable?.reason === "unsupported" ||
        drivers.has(group(a))
      )
        return false;
      drivers.add(group(a));
      return true;
    })
    .slice(0, 4)
    .map((a) => a.id);
}
/** The login the open thread's provider instance signs in with, when it has a quota to show. */
function followedQuotaAccount(
  accounts: readonly QuotaAccount[],
  current: { readonly environmentId: string; readonly instanceId: string } | null,
): QuotaAccount | null {
  if (current === null) return null;
  return (
    accounts.find(
      (account) =>
        account.limits?.windows.length &&
        account.limits.unavailable?.reason !== "unsupported" &&
        account.instances.some(
          (instance) =>
            instance.environmentId === current.environmentId &&
            instance.instanceId === current.instanceId,
        ),
    ) ?? null
  );
}

/**
 * Pinned accounts, plus the open thread's account first when it is not pinned and following is on.
 * The extra chip is never saved, so it leaves with the thread.
 */
export function quotaShownIds(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
  current: { readonly environmentId: string; readonly instanceId: string } | null,
): { readonly ids: readonly string[]; readonly followedId: string | null } {
  const pins = quotaPins(preferences, accounts);
  const followed =
    preferences.followSession === false ? null : followedQuotaAccount(accounts, current);
  if (followed === null) return { ids: pins, followedId: null };
  return {
    ids: pins.includes(followed.id) ? pins : [followed.id, ...pins].slice(0, 4),
    followedId: followed.id,
  };
}
const windowKey = (w: ServerProviderUsageWindow) => `${w.kind}:${w.id}`;

/**
 * Antigravity reports Gemini and "Claude & GPT" (one shared bucket Google meters together) each
 * with a 5-hour and a weekly window. Each pair can be shown together; the first is the default.
 */
const ANTIGRAVITY_WINDOW_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["session:gemini-5h", "weekly:gemini-weekly"],
  ["session:3p-5h", "weekly:3p-weekly"],
];

const windowsByKeys = (account: QuotaAccount, keys: readonly string[]) => {
  const all = account.limits?.windows ?? [];
  return keys.flatMap((key) => all.filter((w) => windowKey(w) === key));
};

/** Pairs of windows an account can show together as one choice; none unless it reports them all. */
export function quotaWindowPairs(account: QuotaAccount): ServerProviderUsageWindow[][] {
  if (account.driver !== "antigravity") return [];
  return ANTIGRAVITY_WINDOW_PAIRS.flatMap((keys) => {
    const picked = windowsByKeys(account, keys);
    return picked.length === keys.length ? [picked] : [];
  });
}

/**
 * Every window the account's chip shows: the saved choice (one key, or several joined by a comma),
 * else for Antigravity the Gemini 5-hour and weekly pair, else the one `quotaWindow` picks.
 */
export function quotaWindows(
  account: QuotaAccount,
  preferences: QuotaPreferences,
): ServerProviderUsageWindow[] {
  if (account.limits?.unavailable?.reason === "unsupported") return [];
  const wanted = preferences.windows[account.id];
  const picked = windowsByKeys(
    account,
    wanted
      ? wanted.split(",")
      : account.driver === "antigravity"
        ? (ANTIGRAVITY_WINDOW_PAIRS[0] ?? [])
        : [],
  );
  if (picked.length > 0) return picked;
  if (wanted) return [];
  const one = quotaWindow(account, preferences);
  return one ? [one] : [];
}

export function quotaWindow(
  account: QuotaAccount,
  preferences: QuotaPreferences,
): ServerProviderUsageWindow | null {
  if (account.limits?.unavailable?.reason === "unsupported") return null;
  const wanted = preferences.windows[account.id];
  if (wanted) return windowsByKeys(account, wanted.split(","))[0] ?? null;
  return (
    (account.driver === "antigravity"
      ? account.limits?.windows.find((w) => windowKey(w) === "weekly:gemini-weekly")
      : undefined) ??
    account.limits?.windows.find((w) => w.primary === true) ??
    account.limits?.windows.find((w) => w.kind === "weekly") ??
    account.limits?.windows[0] ??
    null
  );
}
export function quotaState(
  account: QuotaAccount,
  window: ServerProviderUsageWindow | null,
  now: number,
) {
  if (!window || !Number.isFinite(window.usedPercent))
    return { remaining: null, state: "unknown" as const };
  const reset = Date.parse(window.resetsAt ?? "");
  if (Number.isFinite(reset) && reset <= now)
    return { remaining: Math.round(100 - window.usedPercent), state: "reset" as const };
  const stale = quotaReadingStale(account.limits, now, account.connected, account.failed);
  return {
    remaining: Math.round(100 - Math.max(0, Math.min(100, window.usedPercent))),
    state: stale ? ("stale" as const) : ("current" as const),
  };
}

/** Keep quota derivation and subscribers asleep for catalog/status-only pushes. */
export function createQuotaAccountsSelector() {
  let previousInputs: readonly unknown[] | undefined;
  let previous: readonly QuotaAccount[] = [];
  return (presentations: Parameters<typeof quotaAccounts>[0]): readonly QuotaAccount[] => {
    const inputs = [...presentations].flatMap(([id, p]) => [
      id,
      p.entry.target.label,
      p.connection.phase,
      p.serverConfig === null,
      p.serverConfig?.usageLimitSources,
      p.serverConfig?.providers.length,
      ...(p.serverConfig?.providers ?? []).flatMap((provider) => [
        provider.instanceId,
        provider.driver,
        provider.enabled,
        provider.installed,
        provider.availability,
        provider.displayName,
        provider.accentColor,
        provider.auth,
        provider.usageLimits,
      ]),
    ]);
    if (
      previousInputs?.length === inputs.length &&
      inputs.every((value, i) => value === previousInputs![i])
    )
      return previous;
    previousInputs = inputs;
    previous = quotaAccounts(presentations);
    return previous;
  };
}
