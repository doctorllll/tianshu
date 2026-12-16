import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  activeProviderInstanceProxy,
  DEFAULT_PROVIDER_PROXY_NO_PROXY,
  ProviderInstanceConfig,
  ProviderInstanceProxy,
  providerInstanceProxyEnvironment,
} from "./providerInstance.ts";

const URL = "http://127.0.0.1:8080";

describe("provider instance proxy", () => {
  it("adds nothing unless the proxy is switched on", () => {
    expect(providerInstanceProxyEnvironment(undefined)).toEqual([]);
    expect(providerInstanceProxyEnvironment({ url: URL })).toEqual([]);
    expect(providerInstanceProxyEnvironment({ url: URL, enabled: false })).toEqual([]);
    expect(activeProviderInstanceProxy({ url: URL, enabled: false })).toBeUndefined();
  });

  it("sends the agent's traffic through the proxy, but not this machine's", () => {
    const env = Object.fromEntries(
      providerInstanceProxyEnvironment({ url: URL, enabled: true }).map((v) => [v.name, v.value]),
    );
    for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "https_proxy", "http_proxy"]) {
      expect(env[name]).toBe(URL);
    }
    expect(env.NO_PROXY).toBe(DEFAULT_PROVIDER_PROXY_NO_PROXY);
    expect(env.NODE_USE_ENV_PROXY).toBe("1");
  });

  it("takes the instance's own bypass list", () => {
    const env = Object.fromEntries(
      providerInstanceProxyEnvironment({ url: URL, enabled: true, noProxy: "a.test,b.test" }).map(
        (v) => [v.name, v.value],
      ),
    );
    expect(env.NO_PROXY).toBe("a.test,b.test");
    expect(env.no_proxy).toBe("a.test,b.test");
  });

  it("accepts http and https addresses only", () => {
    const decode = Schema.decodeUnknownSync(ProviderInstanceProxy);
    expect(decode({ url: URL, enabled: true }).url).toBe(URL);
    expect(() => decode({ url: "socks5://127.0.0.1:1080" })).toThrow();
    expect(() => decode({ url: "127.0.0.1:8080" })).toThrow();
    expect(() => decode({ url: "" })).toThrow();
  });

  it("round-trips on an instance and stays optional", () => {
    const decode = Schema.decodeUnknownSync(ProviderInstanceConfig);
    expect(decode({ driver: "antigravity" }).proxy).toBeUndefined();
    expect(decode({ driver: "antigravity", proxy: { url: URL, enabled: true } }).proxy).toEqual({
      url: URL,
      enabled: true,
    });
  });
});
