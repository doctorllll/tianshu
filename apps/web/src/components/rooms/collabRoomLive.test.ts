import { describe, expect, it } from "vite-plus/test";
import { extractActiveMemberProgress, type ActiveMemberProgressSource } from "./collabRoomLive";

function makeProjection(
  overrides: Partial<ActiveMemberProgressSource> = {},
): ActiveMemberProgressSource {
  return {
    runs: [],
    messages: [],
    turnItems: [],
    ...overrides,
  };
}

describe("extractActiveMemberProgress", () => {
  it("returns empty progress when projection is null or has no matching run", () => {
    expect(extractActiveMemberProgress(null, "msg-1")).toEqual({
      streamingText: null,
      activeToolTitle: null,
      completedToolCount: 0,
    });
    expect(extractActiveMemberProgress(makeProjection(), "msg-1")).toEqual({
      streamingText: null,
      activeToolTitle: null,
      completedToolCount: 0,
    });
  });

  it("extracts latest streaming reply, active tool title, and completed tool count across restart continuations", () => {
    const projection = makeProjection({
      runs: [
        {
          id: "run-1",
          userMessageId: "msg-room",
          ordinal: 1,
          status: "cancelled",
        },
        {
          id: "run-2",
          userMessageId: "msg-restart",
          restartContinuationOfRunId: "run-1",
          ordinal: 2,
          status: "running",
        },
      ] as unknown as ActiveMemberProgressSource["runs"],
      messages: [
        {
          id: "m-1",
          role: "assistant",
          runId: "run-1",
          text: "Old interrupted text",
        },
        {
          id: "m-2",
          role: "assistant",
          runId: "run-2",
          text: "Streaming answer...",
        },
      ] as unknown as ActiveMemberProgressSource["messages"],
      turnItems: [
        {
          id: "ti-msg",
          runId: "run-2",
          ordinal: 1,
          type: "assistant_message",
          status: "running",
          title: null,
        },
        {
          id: "ti-done",
          runId: "run-2",
          ordinal: 2,
          type: "file_search",
          status: "completed",
          title: "Search files",
        },
        {
          id: "ti-cmd",
          runId: "run-2",
          ordinal: 3,
          type: "command_execution",
          status: "running",
          title: null,
          input: "vp test run foo\nbar",
        },
      ] as unknown as ActiveMemberProgressSource["turnItems"],
    });

    expect(extractActiveMemberProgress(projection, "msg-room")).toEqual({
      streamingText: "Streaming answer...",
      activeToolTitle: "vp test run foo",
      completedToolCount: 1,
    });
  });
});
