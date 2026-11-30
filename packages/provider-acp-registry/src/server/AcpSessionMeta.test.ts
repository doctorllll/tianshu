import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as AcpSessionMeta from "./AcpSessionMeta.ts";

describe("wantsProjectProfile", () => {
  it("is true only when the agent asked for it in initialize", () => {
    const asked = { agentCapabilities: { _meta: { tianshu: { projectProfile: true } } } };
    expect(AcpSessionMeta.wantsProjectProfile(asked)).toBe(true);
    expect(
      AcpSessionMeta.wantsProjectProfile({
        agentCapabilities: { _meta: { tianshu: { projectProfile: { version: 1 } } } },
      }),
    ).toBe(true);
  });

  it("is false for an agent that never mentioned it", () => {
    for (const result of [
      {},
      { agentCapabilities: null },
      { agentCapabilities: {} },
      { agentCapabilities: { _meta: "x" } },
      { agentCapabilities: { _meta: { other: {} } } },
      { agentCapabilities: { _meta: { tianshu: null } } },
      { agentCapabilities: { _meta: { tianshu: {} } } },
      { agentCapabilities: { _meta: { tianshu: { projectProfile: false } } } },
    ]) {
      expect(AcpSessionMeta.wantsProjectProfile(result), JSON.stringify(result)).toBe(false);
    }
  });
});

describe("AcpSessionMeta", () => {
  it.effect("has nothing to add until the app sets a source", () =>
    Effect.gen(function* () {
      const meta = yield* AcpSessionMeta.make;
      expect(yield* meta.forNewSession({ cwd: "/work/a" })).toBeUndefined();
      yield* meta.setSource(({ cwd }) => Effect.succeed({ tianshu: { folder: cwd } }));
      expect(yield* meta.forNewSession({ cwd: "/work/a" })).toEqual({
        tianshu: { folder: "/work/a" },
      });
    }),
  );
});
