/**
 * What the app adds to `session/new` for an agent that asked for it. An agent asks in `initialize`
 * (`agentCapabilities._meta.tianshu.projectProfile`), so one that does not know the key never sees
 * it. The source is set once the app is up, so this package does not depend on the app.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";

export type SessionMeta = { readonly [key: string]: Schema.Json };

export type AcpSessionMetaSource = (input: {
  readonly cwd: string;
}) => Effect.Effect<SessionMeta | undefined>;

export class AcpSessionMeta extends Context.Service<
  AcpSessionMeta,
  {
    readonly setSource: (source: AcpSessionMetaSource) => Effect.Effect<void>;
    readonly forNewSession: (input: {
      readonly cwd: string;
    }) => Effect.Effect<SessionMeta | undefined>;
  }
>()("@t3tools/provider-acp-registry/server/AcpSessionMeta") {}

export const make = Effect.gen(function* () {
  const source = yield* Ref.make<AcpSessionMetaSource | undefined>(undefined);
  return AcpSessionMeta.of({
    setSource: Effect.fn("AcpSessionMeta.setSource")(function* (next) {
      yield* Ref.set(source, next);
    }),
    forNewSession: Effect.fn("AcpSessionMeta.forNewSession")(function* (input) {
      const current = yield* Ref.get(source);
      return current === undefined ? undefined : yield* current(input);
    }),
  });
});

export const layer = Layer.effect(AcpSessionMeta, make);

/** Whether the agent said, in `initialize`, that it wants the app's notes on the folder. */
export function wantsProjectProfile(initializeResult: {
  readonly agentCapabilities?: { readonly _meta?: unknown } | null;
}): boolean {
  const meta = initializeResult.agentCapabilities?._meta;
  if (typeof meta !== "object" || meta === null) return false;
  const tianshu = (meta as Record<string, unknown>)["tianshu"];
  return (
    typeof tianshu === "object" &&
    tianshu !== null &&
    (tianshu as Record<string, unknown>)["projectProfile"] != null &&
    (tianshu as Record<string, unknown>)["projectProfile"] !== false
  );
}
