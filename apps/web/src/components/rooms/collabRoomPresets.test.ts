import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildPresetDraftMembers,
  COLLAB_ROOM_PRESETS,
  defaultTargetForSeat,
} from "./collabRoomPresets";

function makeProvider(instanceId: string, modelSlug: string): ServerProvider {
  return {
    instanceId,
    driver: "codex",
    displayName: instanceId,
    enabled: true,
    installed: true,
    status: "ready",
    models: [
      {
        slug: modelSlug,
        name: modelSlug,
        isDefault: true,
      },
    ],
  } as unknown as ServerProvider;
}

describe("collabRoomPresets", () => {
  it("picks distinct agents across seats and falls back gracefully with a single agent", () => {
    const codex = makeProvider("codex", "gpt-5");
    const claude = makeProvider("claude", "sonnet");
    const agy = makeProvider("agy", "gemini-pro");

    const first = defaultTargetForSeat([codex, claude, agy], 0);
    const second = defaultTargetForSeat(
      [codex, claude, agy],
      1,
      new Set([first!.providerInstanceId]),
    );
    const third = defaultTargetForSeat(
      [codex, claude, agy],
      2,
      new Set([first!.providerInstanceId, second!.providerInstanceId]),
    );
    expect([
      first?.providerInstanceId,
      second?.providerInstanceId,
      third?.providerInstanceId,
    ]).toEqual(["codex", "claude", "agy"]);

    // With only one configured agent, every seat wraps back to it.
    expect(defaultTargetForSeat([codex], 0)?.providerInstanceId).toBe("codex");
    expect(defaultTargetForSeat([codex], 1, new Set(["codex"]))?.providerInstanceId).toBe("codex");
  });

  it("builds translated preset members with distinct provider targets", () => {
    const providers = [makeProvider("codex", "gpt-5"), makeProvider("claude", "sonnet")];
    const preset = COLLAB_ROOM_PRESETS.find((item) => item.id === "plan-build-review")!;
    const members = buildPresetDraftMembers({
      preset,
      providers,
      startKey: 10,
      translate: (key) => `[zh]${key}`,
    });

    expect(members).toHaveLength(3);
    expect(members.map((member) => [member.key, member.name])).toEqual([
      [10, "Planner"],
      [11, "Writer"],
      [12, "Reviewer"],
    ]);
    expect(members[0]?.strength).toBe(
      "[zh]Breaks down goals, checks edge cases, and sets the plan",
    );
    expect(members.map((member) => member.target?.providerInstanceId)).toEqual([
      "codex",
      "claude",
      "codex",
    ]);
  });
});
