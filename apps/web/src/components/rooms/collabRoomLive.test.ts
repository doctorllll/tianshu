import { describe, expect, it } from "vite-plus/test";
import {
  activeTurnsOf,
  addCustomPlaybook,
  buildCollabPlaybookDraft,
  buildQuoteReplyDraft,
  buildRoomTranscriptMarkdown,
  CUSTOM_PLAYBOOKS_STORAGE_KEY,
  computeTurnDurationMs,
  extractActiveMemberProgress,
  extractMemberChangedFiles,
  formatTurnDuration,
  latestMemberActivity,
  loadCustomPlaybooks,
  memberDiffRevealPath,
  memberReplyCount,
  mergeRoomChangedFiles,
  removeCustomPlaybook,
  resolveDraftRecipients,
  resolveHopLimitPending,
  saveCustomPlaybooks,
  type ActiveMemberProgressSource,
} from "./collabRoomLive";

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

describe("collabRoomLive routing and timeline helpers", () => {
  const members = [{ name: "ZCode" }, { name: "Antigravity" }, { name: "fastctx" }];

  it("previews explicit @names, @all expansion, and default fallback", () => {
    expect(resolveDraftRecipients("请看下现状", members, "Antigravity")).toEqual({
      recipients: ["Antigravity"],
      isAll: false,
      isDefault: true,
    });
    expect(resolveDraftRecipients("@all 先各自审一遍", members, null)).toEqual({
      recipients: ["ZCode", "Antigravity", "fastctx"],
      isAll: true,
      isDefault: false,
    });
    expect(resolveDraftRecipients("@fastctx 然后 @all", members, null)).toEqual({
      recipients: ["fastctx", "ZCode", "Antigravity"],
      isAll: true,
      isDefault: false,
    });
  });

  it("resolves pending members from hop_limit note or preceding message", () => {
    expect(
      resolveHopLimitPending(
        [
          {
            author: "member",
            note: null,
            to: ["fastctx"],
          },
          {
            author: "note",
            note: { code: "hop_limit", member: null, detail: "8" },
            to: [],
          },
        ],
        1,
      ),
    ).toEqual(["fastctx"]);

    expect(
      resolveHopLimitPending(
        [
          {
            author: "member",
            note: null,
            to: ["fastctx"],
          },
          {
            author: "note",
            note: {
              code: "hop_limit",
              member: null,
              detail: "8",
              pending: ["fastctx", "ZCode"],
            },
            to: [],
          },
        ],
        1,
      ),
    ).toEqual(["fastctx", "ZCode"]);
  });

  it("computes and formats turn durations", () => {
    const msgs = [
      { author: "user" as const, at: "2026-12-03T09:20:44.000Z" },
      { author: "member" as const, at: "2026-12-03T09:29:55.000Z" },
      { author: "member" as const, at: "2026-12-03T09:30:13.000Z" },
    ];
    expect(computeTurnDurationMs(msgs, 0)).toBeNull();
    expect(computeTurnDurationMs(msgs, 1)).toBe(551_000);
    expect(computeTurnDurationMs(msgs, 2)).toBe(18_000);

    expect(formatTurnDuration(18_000, true)).toBe("18 秒");
    expect(formatTurnDuration(551_000, true)).toBe("9 分 11 秒");
    expect(formatTurnDuration(3_720_000, false)).toBe("1h 02m");
  });

  it("reads activeTurns with fallback to legacy active turn", () => {
    expect(activeTurnsOf({ active: null })).toEqual([]);
    expect(activeTurnsOf({ active: { member: "A", messageId: "m1" as never } })).toEqual([
      { member: "A", messageId: "m1" },
    ]);
    expect(
      activeTurnsOf({
        active: { member: "A", messageId: "m1" as never },
        activeTurns: [
          { member: "A", messageId: "m1" as never },
          { member: "B", messageId: "m2" as never },
        ],
      }),
    ).toHaveLength(2);
  });

  it("formats room transcript markdown while skipping empty system notes", () => {
    const md = buildRoomTranscriptMarkdown(
      {
        title: "Case Review",
        members: [{ name: "ZCode" } as never, { name: "fastctx" } as never],
        messages: [
          {
            seq: 1,
            at: "2026-12-03T10:00:00.000Z",
            author: "user",
            member: null,
            text: "Check gaps",
            note: null,
            to: ["ZCode"],
          },
          {
            seq: 2,
            at: "2026-12-03T10:01:00.000Z",
            author: "note",
            member: null,
            text: "",
            note: { code: "stopped", member: null, detail: null },
            to: [],
          },
          {
            seq: 3,
            at: "2026-12-03T10:02:00.000Z",
            author: "member",
            member: "ZCode",
            text: "Found 2 items.",
            note: null,
            to: [],
          },
        ],
      },
      { userLabel: "Owner", membersLabel: "Members" },
    );
    expect(md).toContain("# Case Review");
    expect(md).toContain("Members: ZCode, fastctx");
    expect(md).toContain("## Owner (2026-12-03T10:00:00.000Z)");
    expect(md).toContain("## ZCode (2026-12-03T10:02:00.000Z)\n\nFound 2 items.");
    expect(md).not.toContain("stopped");
  });

  it("builds playbook drafts for blind review, sequential pipeline, and synthesis", () => {
    const members = [{ name: "Planner" }, { name: "Reviewer" }];
    const templates = {
      blindReview: "review independently",
      pipeline: "{first} draft then {second} check",
      synthesize: "summarize above",
    };

    expect(buildCollabPlaybookDraft("blind_review", members, null, templates)).toEqual({
      text: "@all review independently",
      parallel: true,
    });
    expect(buildCollabPlaybookDraft("pipeline", members, null, templates)).toEqual({
      text: "@Planner draft then @Reviewer check",
      parallel: false,
    });
    expect(buildCollabPlaybookDraft("synthesize", members, "Reviewer", templates)).toEqual({
      text: "@Reviewer summarize above",
      parallel: false,
    });
    expect(buildCollabPlaybookDraft("synthesize", members, null, templates)).toEqual({
      text: "@Planner summarize above",
      parallel: false,
    });
  });

  it("extracts and deduplicates member changed files newest-first, stripping cwd prefix", () => {
    const items = [
      {
        type: "file_change",
        fileName: "/repo/app/src/a.ts",
        additions: 3,
        deletions: 1,
      },
      {
        type: "command_execution",
        input: "vp test",
      },
      {
        type: "file_change",
        fileName: "/repo/app/src/b.ts",
        additions: 10,
        deletions: 0,
      },
      {
        type: "file_change",
        fileName: "/repo/app/src/a.ts",
        additions: 2,
        deletions: 4,
      },
    ] as unknown as Parameters<typeof extractMemberChangedFiles>[0];

    expect(extractMemberChangedFiles(items, "/repo/app/")).toEqual([
      {
        path: "/repo/app/src/a.ts",
        displayPath: "src/a.ts",
        additions: 5,
        deletions: 5,
        count: 2,
        runId: null,
        updatedAtMs: 0,
      },
      {
        path: "/repo/app/src/b.ts",
        displayPath: "src/b.ts",
        additions: 10,
        deletions: 0,
        count: 1,
        runId: null,
        updatedAtMs: 0,
      },
    ]);
    expect(extractMemberChangedFiles(undefined)).toEqual([]);
  });

  it("keeps the run and time of each file's latest change", () => {
    const items = [
      {
        type: "file_change",
        fileName: "/repo/a.ts",
        runId: "run-1",
        updatedAt: "2026-12-04T01:00:00.000Z",
      },
      {
        type: "file_change",
        fileName: "/repo/a.ts",
        runId: "run-2",
        updatedAt: "2026-12-04T02:00:00.000Z",
      },
    ] as unknown as Parameters<typeof extractMemberChangedFiles>[0];
    const [file] = extractMemberChangedFiles(items, "/repo");
    expect(file?.runId).toBe("run-2");
    expect(file?.updatedAtMs).toBe(Date.parse("2026-12-04T02:00:00.000Z"));
    expect(file?.count).toBe(2);
  });

  it("merges members' changed files by path, newest first, naming who changed each", () => {
    const file = (displayPath: string, runId: string, updatedAtMs: number, count = 1) => ({
      path: `/repo/${displayPath}`,
      displayPath,
      additions: 1,
      deletions: 0,
      count,
      runId: runId as never,
      updatedAtMs,
    });
    const merged = mergeRoomChangedFiles([
      {
        name: "Planner",
        files: [file("docs/outline.md", "p1", 100), file("shared.ts", "p1", 300)],
      },
      {
        name: "Writer",
        files: [file("shared.ts", "w1", 400, 2), file("drafts/one.md", "w1", 200)],
      },
    ]);
    expect(merged.map((entry) => entry.displayPath)).toEqual([
      "shared.ts",
      "drafts/one.md",
      "docs/outline.md",
    ]);
    expect(merged[0]?.members.map((member) => member.name)).toEqual(["Writer", "Planner"]);
    expect(merged[0]?.count).toBe(3);
    expect(merged[0]?.members[0]?.runId).toBe("w1");
    expect(mergeRoomChangedFiles([])).toEqual([]);
  });

  it("names what a member is doing from its latest running work item", () => {
    const items = [
      { type: "command_execution", status: "completed", title: null, input: "vp test" },
      { type: "assistant_message", status: "running" },
      { type: "dynamic_tool", status: "running", title: "Read file notes.md", toolName: "Read" },
    ];
    expect(latestMemberActivity(items)).toBe("Read file notes.md");
    expect(latestMemberActivity([items[0]!])).toBeNull();
    expect(latestMemberActivity(undefined)).toBeNull();
  });

  it("counts a member's replies, not notes about it", () => {
    const message = (author: "user" | "member" | "note", member: string | null) => ({
      seq: 1,
      at: "",
      author,
      member,
      text: "",
      note: null,
      to: [],
    });
    expect(
      memberReplyCount(
        {
          messages: [
            message("member", "Planner"),
            message("note", "Planner"),
            message("member", "Writer"),
            message("member", "Planner"),
            message("user", null),
          ],
        },
        "Planner",
      ),
    ).toBe(2);
  });

  it("formats quote-and-reply drafts cleanly across short, multi-line, and empty replies", () => {
    expect(buildQuoteReplyDraft("Planner", "")).toBe("@Planner ");
    expect(buildQuoteReplyDraft("Planner", "\n  First point  \n\n  Second point \nThird")).toBe(
      "@Planner\n> First point Second point\n\n",
    );
    const longLine = "a".repeat(200);
    const quoted = buildQuoteReplyDraft("ZCode", longLine);
    expect(quoted.startsWith("@ZCode\n> ")).toBe(true);
    expect(quoted.endsWith("...\n\n")).toBe(true);
  });

  it("keeps a quoted @name from waking that member", () => {
    const members = [{ name: "Planner" }, { name: "Coder" }];
    const draft = buildQuoteReplyDraft("Planner", "Done.\n@Coder please run the tests");
    expect(draft).toBe("@Planner\n> Done. ＠Coder please run the tests\n\n");
    expect(resolveDraftRecipients(draft, members, null).recipients).toEqual(["Planner"]);
  });

  it("defaults plain interjections to a solo active speaker", () => {
    const members = [{ name: "Planner" }, { name: "Coder" }];
    expect(resolveDraftRecipients("pause and check", members, "Coder", ["Planner"])).toEqual({
      recipients: ["Planner"],
      isAll: false,
      isDefault: true,
    });
  });

  it("loads, saves, adds, and removes custom playbooks against storage safely", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    expect(loadCustomPlaybooks(storage)).toEqual([]);
    store.set(CUSTOM_PLAYBOOKS_STORAGE_KEY, "{broken json");
    expect(loadCustomPlaybooks(storage)).toEqual([]);

    let list = addCustomPlaybook([], { title: "  ", prompt: "abc", parallel: false });
    expect(list).toEqual([]);
    list = addCustomPlaybook(list, {
      id: "pb-1",
      title: "Tri-check",
      prompt: "@all cross check",
      parallel: true,
    });
    saveCustomPlaybooks(list, storage);
    expect(loadCustomPlaybooks(storage)).toEqual([
      { id: "pb-1", title: "Tri-check", prompt: "@all cross check", parallel: true },
    ]);
    const afterRemove = removeCustomPlaybook(loadCustomPlaybooks(storage), "pb-1");
    expect(afterRemove).toEqual([]);
  });
});

describe("memberDiffRevealPath", () => {
  it("reveals a file named from the room's folder", () => {
    const [file] = extractMemberChangedFiles(
      [{ type: "file_change", fileName: "/repo/app/docs/outline.md" }],
      "/repo/app/",
    );
    expect(file?.displayPath).toBe("docs/outline.md");
    expect(memberDiffRevealPath(file!.displayPath)).toBe("docs/outline.md");
  });

  it("only opens the turn for a file outside the room's folder", () => {
    expect(memberDiffRevealPath("/elsewhere/notes.md")).toBeUndefined();
    expect(memberDiffRevealPath("C:\\elsewhere\\notes.md")).toBeUndefined();
    expect(memberDiffRevealPath("C:/elsewhere/notes.md")).toBeUndefined();
  });
});
