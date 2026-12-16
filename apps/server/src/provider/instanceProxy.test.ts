// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";

import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest } from "effect/http";

import { proxiedHttpClientLayer } from "./instanceProxy.ts";

const serveProxy = Effect.acquireRelease(
  Effect.callback<{
    readonly server: NodeHttp.Server;
    readonly url: string;
    readonly requests: Array<string>;
  }>((resume) => {
    const requests: Array<string> = [];
    const server = NodeHttp.createServer((request, response) => {
      requests.push(request.url ?? "");
      response.writeHead(200, { "content-type": "text/plain", connection: "close" });
      response.end("from-proxy");
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        resume(Effect.die(new Error("expected the proxy to listen on a TCP port")));
        return;
      }
      resume(Effect.succeed({ server, url: `http://127.0.0.1:${address.port}`, requests }));
    });
    return Effect.sync(() => server.close());
  }),
  ({ server }) =>
    Effect.sync(() => {
      server.closeAllConnections();
      server.close();
    }),
);

describe("proxiedHttpClientLayer", () => {
  it.live("sends the instance's requests through its proxy", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const proxy = yield* serveProxy;
        const services = yield* Layer.build(
          proxiedHttpClientLayer({
            enabled: true,
            url: proxy.url,
            // Anything but the destination, so the request is proxied.
            noProxy: "nothing.invalid",
          }),
        );
        const client = Context.get(services, HttpClient.HttpClient);

        const response = yield* client.execute(
          HttpClientRequest.get("http://example.invalid/quota"),
        );

        expect(yield* response.text).toBe("from-proxy");
        expect(proxy.requests).toEqual(["http://example.invalid/quota"]);
      }),
    ),
  );
});
