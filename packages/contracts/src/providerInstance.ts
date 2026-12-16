import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { SecretReference } from "./secretReference.ts";

const PROVIDER_SLUG_MAX_CHARS = 64;
const PROVIDER_SLUG_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const ENVIRONMENT_VARIABLE_NAME_MAX_CHARS = 128;
const ENVIRONMENT_VARIABLE_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const slugSchema = TrimmedNonEmptyString.check(
  Schema.isMaxLength(PROVIDER_SLUG_MAX_CHARS),
  Schema.isPattern(PROVIDER_SLUG_PATTERN),
);

export const ProviderDriverKind = slugSchema.pipe(Schema.brand("ProviderDriverKind"));
export type ProviderDriverKind = typeof ProviderDriverKind.Type;

export const isProviderDriverKind = Schema.is(ProviderDriverKind);

export const ProviderInstanceId = slugSchema.pipe(Schema.brand("ProviderInstanceId"));
export type ProviderInstanceId = typeof ProviderInstanceId.Type;

export const ProviderInstanceEnvironmentVariableName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(ENVIRONMENT_VARIABLE_NAME_MAX_CHARS),
  Schema.isPattern(ENVIRONMENT_VARIABLE_NAME_PATTERN),
);
export type ProviderInstanceEnvironmentVariableName =
  typeof ProviderInstanceEnvironmentVariableName.Type;

const ProviderInstanceEnvironmentVariableValue = Schema.Struct({
  name: ProviderInstanceEnvironmentVariableName,
  value: Schema.Union([Schema.String, SecretReference]),
  sensitive: Schema.Boolean,
  valueRedacted: Schema.optionalKey(Schema.Boolean),
});

// A reference is encoded beside an empty value so older servers and clients still decode it.
const StoredProviderInstanceEnvironmentVariable = Schema.Struct({
  name: ProviderInstanceEnvironmentVariableName,
  value: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  sensitive: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  valueRedacted: Schema.optionalKey(Schema.Boolean),
  secret: Schema.optionalKey(SecretReference),
});

export const ProviderInstanceEnvironmentVariable = StoredProviderInstanceEnvironmentVariable.pipe(
  Schema.decodeTo(
    Schema.toType(ProviderInstanceEnvironmentVariableValue),
    SchemaTransformation.transform<
      typeof ProviderInstanceEnvironmentVariableValue.Type,
      typeof StoredProviderInstanceEnvironmentVariable.Type
    >({
      decode: ({ secret, ...variable }) =>
        secret === undefined ? variable : { ...variable, value: secret, sensitive: true },
      encode: ({ value, ...variable }) =>
        typeof value === "string"
          ? { ...variable, value }
          : { ...variable, value: "", secret: value },
    }),
  ),
);
export type ProviderInstanceEnvironmentVariable = typeof ProviderInstanceEnvironmentVariable.Type;

export const ProviderInstanceEnvironment = Schema.Array(ProviderInstanceEnvironmentVariable);
export type ProviderInstanceEnvironment = typeof ProviderInstanceEnvironment.Type;

/** What drivers receive: every secret reference has been read into a plain value. */
export type ResolvedProviderInstanceEnvironment = ReadonlyArray<
  Omit<ProviderInstanceEnvironmentVariable, "value"> & { readonly value: string }
>;

/**
 * A native app or service the agent only works with while it runs (Antigravity's app, fastctx-web).
 * Clients ask about it when the agent is picked and can start it in the background.
 */
export const ProviderNativeHostConfig = Schema.Struct({
  label: TrimmedNonEmptyString,
  /** Running when this URL answers at all, whatever the status. */
  probeUrl: Schema.optionalKey(TrimmedNonEmptyString),
  /** Running when a process with exactly this name exists. */
  processName: Schema.optionalKey(TrimmedNonEmptyString),
  /** argv that starts it without bringing a window forward. */
  start: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ProviderNativeHostConfig = typeof ProviderNativeHostConfig.Type;

export const ProviderNativeHostStatus = Schema.Struct({
  label: TrimmedNonEmptyString,
  running: Schema.Boolean,
  canStart: Schema.Boolean,
});
export type ProviderNativeHostStatus = typeof ProviderNativeHostStatus.Type;

/**
 * Sends this agent's traffic through an HTTP proxy: the agent process gets the proxy variables,
 * and the server's own requests for the instance (quota, models) go through it too. Off unless
 * `enabled` is true.
 */
export const ProviderInstanceProxy = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  url: TrimmedNonEmptyString.check(Schema.isMaxLength(2048), Schema.isPattern(/^https?:\/\/\S+$/i)),
  /** Comma-separated hosts that skip the proxy. Defaults to this machine. */
  noProxy: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
});
export type ProviderInstanceProxy = typeof ProviderInstanceProxy.Type;

export const DEFAULT_PROVIDER_PROXY_NO_PROXY = "localhost,127.0.0.1,::1";

/** The proxy that applies, or undefined when the instance has none or has it switched off. */
export const activeProviderInstanceProxy = (
  proxy: ProviderInstanceProxy | undefined,
): ProviderInstanceProxy | undefined => (proxy?.enabled === true && proxy.url ? proxy : undefined);

/** The variables that send a CLI agent's own traffic through the proxy. */
export const providerInstanceProxyEnvironment = (
  proxy: ProviderInstanceProxy | undefined,
): ResolvedProviderInstanceEnvironment => {
  const active = activeProviderInstanceProxy(proxy);
  if (!active) return [];
  const noProxy = active.noProxy?.trim() || DEFAULT_PROVIDER_PROXY_NO_PROXY;
  const entries: ReadonlyArray<readonly [string, string]> = [
    ["HTTPS_PROXY", active.url],
    ["HTTP_PROXY", active.url],
    ["ALL_PROXY", active.url],
    ["https_proxy", active.url],
    ["http_proxy", active.url],
    ["all_proxy", active.url],
    ["NO_PROXY", noProxy],
    ["no_proxy", noProxy],
    // Node and Electron read the variables above only when asked to.
    ["NODE_USE_ENV_PROXY", "1"],
  ];
  return entries.map(([name, value]) => ({ name, value, sensitive: false }));
};

/** Drivers decode their own config; unknown-driver envelopes round-trip verbatim across versions. */
export const ProviderInstanceConfig = Schema.Struct({
  driver: ProviderDriverKind,
  displayName: Schema.optional(TrimmedNonEmptyString),
  accentColor: Schema.optional(TrimmedNonEmptyString),
  billingMode: Schema.optionalKey(Schema.Literals(["subscription", "metered"])),
  environment: Schema.optionalKey(ProviderInstanceEnvironment),
  enabled: Schema.optionalKey(Schema.Boolean),
  config: Schema.optionalKey(Schema.Unknown),
  nativeHost: Schema.optionalKey(ProviderNativeHostConfig),
  proxy: Schema.optionalKey(ProviderInstanceProxy),
});
export type ProviderInstanceConfig = typeof ProviderInstanceConfig.Type;

export const ProviderInstanceMutation = Schema.Union([
  Schema.Struct({
    operation: Schema.Literal("create"),
    instanceId: ProviderInstanceId,
    instance: ProviderInstanceConfig,
  }),
  Schema.Struct({
    operation: Schema.Literal("upsert"),
    instanceId: ProviderInstanceId,
    instance: ProviderInstanceConfig,
  }),
  Schema.Struct({
    operation: Schema.Literal("remove"),
    instanceId: ProviderInstanceId,
  }),
]);
export type ProviderInstanceMutation = typeof ProviderInstanceMutation.Type;

export const ProviderInstanceConfigMap = Schema.Record(ProviderInstanceId, ProviderInstanceConfig);
export type ProviderInstanceConfigMap = typeof ProviderInstanceConfigMap.Type;

/** Driver-kind ids keep stored selections routable without migration. */
export const defaultInstanceIdForDriver = (driver: ProviderDriverKind): ProviderInstanceId =>
  ProviderInstanceId.make(driver);
