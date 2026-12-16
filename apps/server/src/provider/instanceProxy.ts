import * as NodeModule from "node:module";

import { DEFAULT_PROVIDER_PROXY_NO_PROXY, type ProviderInstanceProxy } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient, HttpClient } from "effect/http";
import type * as Undici from "undici";

// undici is external to the CLI bundle; Node single-executables can load it from disk only with require.
const requireUndici = NodeModule.createRequire(import.meta.url);

const dispatchers = new Map<string, unknown>();
// A slow proxy node can outlast undici's 10 second connect default.
const PROXY_CONNECT_TIMEOUT_MS = 30_000;

/**
 * A `fetch` that goes through the instance's proxy. Node's built-in `fetch` refuses the npm
 * undici dispatcher (UND_ERR_INVALID_ARG), so the same undici's own `fetch` carries it.
 */
function makeProxiedFetch(proxy: ProviderInstanceProxy): typeof globalThis.fetch {
  const undici = requireUndici("undici") as typeof Undici;
  const noProxy = proxy.noProxy?.trim() || DEFAULT_PROVIDER_PROXY_NO_PROXY;
  const key = `${proxy.url}\n${noProxy}`;
  let dispatcher = dispatchers.get(key) as Undici.Dispatcher | undefined;
  if (!dispatcher) {
    dispatcher = new undici.EnvHttpProxyAgent({
      httpProxy: proxy.url,
      httpsProxy: proxy.url,
      noProxy,
      allowH2: false,
      connectTimeout: PROXY_CONNECT_TIMEOUT_MS,
      // ProxyAgent's connector forces h2 and ignores allowH2; replace it for HTTPS proxies.
      clientFactory: (origin) =>
        new undici.Pool(origin, { allowH2: false, connectTimeout: PROXY_CONNECT_TIMEOUT_MS }),
    });
    dispatchers.set(key, dispatcher);
  }
  const chosen = dispatcher;
  return ((input: unknown, init?: unknown) =>
    undici.fetch(input as Parameters<typeof undici.fetch>[0], {
      ...(init as Parameters<typeof undici.fetch>[1]),
      dispatcher: chosen,
    })) as unknown as typeof globalThis.fetch;
}

/**
 * The HTTP client an instance with a proxy runs on, in place of the server's direct one. The
 * client reads which `fetch` to use when each request runs, not when it is built, and later
 * requests (quota reads on a timer) run outside the scope that built it; so the proxied `fetch`
 * is provided inside every request.
 */
export const proxiedHttpClientLayer = (proxy: ProviderInstanceProxy) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const base = yield* HttpClient.HttpClient;
      const proxiedFetch = makeProxiedFetch(proxy);
      return HttpClient.transform(base, (response) =>
        Effect.provideService(response, FetchHttpClient.Fetch, proxiedFetch),
      );
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
