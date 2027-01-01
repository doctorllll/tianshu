import { EnvironmentId, ProjectId, ThreadId, type CollabRoom } from "@t3tools/contracts";
import { makeThreadFixture } from "../../test-fixtures";
import { sidebarRoomIndex, roomsByProject } from "./sidebarRoomIndex";
import { filterSidebarOrchestrationThreads } from "../../sidebarSubtasks";
import { describe, expect, it } from "vite-plus/test";

import {
  extractRoomLastExcerpt,
  findStaleIdleRooms,
  filterRoomsForHub,
  formatRoomRelativeTime,
  isRoomArchived,
  isRoomPinned,
  selectSidebarRooms,
  sortRoomsForDisplay,
} from "./collabRoomManagement";

function makeRoom(id: string, patch: Partial<CollabRoom> = {}): CollabRoom {
  return {
    id,
    projectId: "proj-1" as never,
    title: `Room ${id}`,
    members: [
      {
        name: "Planner",
        strength: "plans carefully",
        threadId: `thread:${id}:0` as never,
        introduced: true,
        seen: 0,
      },
      {
        name: "Writer",
        strength: "drafts clearly",
        threadId: `thread:${id}:1` as never,
        introduced: true,
        seen: 0,
      },
    ],
    messages: [],
    status: "idle",
    active: null,
    queue: [],
    hops: 0,
    maxHops: 8,
    lastSpeaker: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...patch,
  };
}

describe("collabRoomManagement", () => {
  it("groups archived members and descendants by environment, preserving forks and unrelated chats", () => {
    const local = EnvironmentId.make("local");
    const remote = EnvironmentId.make("remote");
    const projectId = ProjectId.make("same");
    const room = makeRoom("same", { projectId, archivedAt: "2026-12-06T00:00:00.000Z" });
    const root = room.members[0]!.threadId;
    const child = makeThreadFixture({
      id: ThreadId.make("scan"),
      environmentId: remote,
      projectId,
      lineage: { parentThreadId: root, rootThreadId: root, relationshipToParent: "subagent" },
    });
    const deep = {
      ...child,
      id: ThreadId.make("deep"),
      lineage: { ...child.lineage, parentThreadId: child.id },
    };
    const fork = {
      ...child,
      id: ThreadId.make("fork"),
      lineage: { ...child.lineage, relationshipToParent: "fork" as const },
    };
    const independent = {
      ...deep,
      id: ThreadId.make("independent"),
      lineage: { ...deep.lineage, parentThreadId: fork.id },
    };
    const plain = makeThreadFixture({ id: root, environmentId: local, projectId });
    const attached = { ...plain, environmentId: remote };
    const delegated = makeThreadFixture({
      id: ThreadId.make("delegated"),
      environmentId: local,
      projectId,
      delegatedFrom: { environmentId: remote, threadId: deep.id, title: "deep" },
    });
    const all = [child, deep, fork, independent, plain, attached, delegated];
    const localRoom = makeRoom("same", { projectId, members: [] });
    const index = sidebarRoomIndex(
      new Map([
        [local, [localRoom]],
        [remote, [room, room]],
      ]),
      all,
    );
    expect(filterSidebarOrchestrationThreads(all, index)).toEqual([fork, independent, plain]);
    const rows = roomsByProject(index.rooms, [
      { projectKey: "a", memberProjectRefs: [{ environmentId: local, projectId }] },
      { projectKey: "b", memberProjectRefs: [{ environmentId: remote, projectId }] },
      { projectKey: "other", memberProjectRefs: [{ environmentId: remote, projectId }] },
    ]);
    expect(rows.get("b")).toHaveLength(1);
    expect(rows.get("a")?.[0]?.room).toBe(localRoom);
    expect(rows.has("other")).toBe(false);
    expect(rows.get("b")?.[0]?.children.map((item) => item.id)).toEqual([
      child.id,
      deep.id,
      delegated.id,
    ]);
    const merged = roomsByProject(index.rooms, [
      {
        projectKey: "merged",
        memberProjectRefs: [
          { environmentId: remote, projectId },
          { environmentId: local, projectId },
        ],
      },
    ]);
    expect(merged.get("merged")).toHaveLength(2);
    const removed = makeThreadFixture({
      environmentId: remote,
      id: ThreadId.make("thread:room:removed:0"),
    });
    expect(
      filterSidebarOrchestrationThreads(
        [removed],
        sidebarRoomIndex(new Map([[remote, null]]), [removed]),
      ),
    ).toEqual([]);
    expect(
      filterSidebarOrchestrationThreads(
        [removed],
        sidebarRoomIndex(new Map([[remote, []]]), [removed]),
      ),
    ).toEqual([removed]);
  });
  it("tracks pinned and archived flags cleanly", () => {
    const plain = makeRoom("plain");
    const pinned = makeRoom("pinned", { pinnedAt: "2026-12-05T00:00:00.000Z" });
    const archivedAndPinned = makeRoom("archived", {
      pinnedAt: "2026-12-05T00:00:00.000Z",
      archivedAt: "2026-12-06T00:00:00.000Z",
    });
    expect(isRoomPinned(plain)).toBe(false);
    expect(isRoomArchived(plain)).toBe(false);
    expect(isRoomPinned(pinned)).toBe(true);
    expect(isRoomArchived(archivedAndPinned)).toBe(true);
    expect(isRoomPinned(archivedAndPinned)).toBe(false);
  });

  it("sorts active rooms by attention > running > pinned > recent idle", () => {
    const attention = makeRoom("a", { updatedAt: "2026-12-02T00:00:00.000Z" });
    const running = makeRoom("b", { status: "running", updatedAt: "2026-12-03T00:00:00.000Z" });
    const pinned = makeRoom("c", {
      pinnedAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    const newerIdle = makeRoom("d", { updatedAt: "2026-12-08T00:00:00.000Z" });
    const olderIdle = makeRoom("e", { updatedAt: "2026-12-05T00:00:00.000Z" });

    const ordered = sortRoomsForDisplay(
      [olderIdle, newerIdle, pinned, running, attention],
      new Set(["a"]),
    );
    expect(ordered.map((r) => r.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("selects sidebar rooms excluding archived while always keeping active, running, and attention rooms", () => {
    const rooms = [
      makeRoom("idle-old-1", { updatedAt: "2026-12-01T00:00:00.000Z" }),
      makeRoom("idle-old-2", { updatedAt: "2026-12-02T00:00:00.000Z" }),
      makeRoom("idle-old-3", { updatedAt: "2026-12-03T00:00:00.000Z" }),
      makeRoom("idle-new", { updatedAt: "2026-12-09T00:00:00.000Z" }),
      makeRoom("pinned", { pinnedAt: "2026-12-04T00:00:00.000Z" }),
      makeRoom("running", { status: "running", updatedAt: "2026-12-05T00:00:00.000Z" }),
      makeRoom("attention", { updatedAt: "2026-12-06T00:00:00.000Z" }),
      makeRoom("archived", { archivedAt: "2026-12-09T10:00:00.000Z" }),
    ];

    const selection = selectSidebarRooms(rooms, {
      attentionIds: new Set(["attention"]),
      activeRoomId: "idle-old-1",
      limit: 5,
    });
    expect(selection.totalActiveCount).toBe(7);
    expect(selection.archivedCount).toBe(1);
    expect(selection.attentionCount).toBe(1);
    expect(selection.runningCount).toBe(1);
    expect(selection.hiddenActiveCount).toBe(2);
    expect(selection.visible.map((r) => r.id)).toEqual([
      "attention",
      "running",
      "pinned",
      "idle-new",
      "idle-old-1",
    ]);
  });

  it("filters hub rooms by tab, project, and query across title/project/member/excerpt", () => {
    const projectTitles = new Map([
      ["proj-1", "Tianshu App"],
      ["proj-2", "Legal RAG"],
    ]);
    const r1 = makeRoom("1", {
      title: "Architecture Audit",
      projectId: "proj-1" as never,
      messages: [
        {
          seq: 1,
          at: "2026-12-08T10:00:00.000Z",
          author: "member",
          member: "Planner",
          text: "Check token budget next",
          note: null,
          to: [],
        },
      ],
    });
    const r2 = makeRoom("2", {
      title: "Retrieval Pipeline",
      projectId: "proj-2" as never,
      pinnedAt: "2026-12-08T00:00:00.000Z",
      status: "running",
    });
    const r3 = makeRoom("3", {
      title: "Old Draft",
      projectId: "proj-1" as never,
      archivedAt: "2026-12-07T00:00:00.000Z",
    });
    const all = [r1, r2, r3];

    expect(
      filterRoomsForHub(all, {
        tab: "active",
        projectId: "all",
        query: "token budget",
        attentionIds: new Set(),
        projectTitlesById: projectTitles,
      }).map((r) => r.id),
    ).toEqual(["1"]);

    expect(
      filterRoomsForHub(all, {
        tab: "active",
        projectId: "all",
        query: "legal rag",
        attentionIds: new Set(),
        projectTitlesById: projectTitles,
      }).map((r) => r.id),
    ).toEqual(["2"]);

    expect(
      filterRoomsForHub(all, {
        tab: "archived",
        projectId: "proj-1",
        query: "",
        attentionIds: new Set(),
        projectTitlesById: projectTitles,
      }).map((r) => r.id),
    ).toEqual(["3"]);

    expect(
      filterRoomsForHub(all, {
        tab: "pinned",
        projectId: "all",
        query: "",
        attentionIds: new Set(),
        projectTitlesById: projectTitles,
      }).map((r) => r.id),
    ).toEqual(["2"]);
  });

  it("extracts last excerpt skipping notes and formatting attachments + long whitespace", () => {
    const room = makeRoom("excerpt", {
      messages: [
        {
          seq: 1,
          at: "2026-12-08T00:00:00.000Z",
          author: "user",
          member: null,
          text: "",
          attachments: [
            {
              type: "image",
              id: "room-1-00000000-0000-4000-8000-000000000001" as never,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 100,
            },
          ],
          note: null,
          to: ["Planner"],
        },
        {
          seq: 2,
          at: "2026-12-08T01:00:00.000Z",
          author: "note",
          member: "Planner",
          text: "",
          note: { code: "stopped", member: "Planner", detail: null },
          to: [],
        },
      ],
    });
    expect(extractRoomLastExcerpt(room)).toEqual({
      author: "user",
      name: null,
      text: "screen.png",
    });

    const longRoom = makeRoom("long", {
      messages: [
        {
          seq: 1,
          at: "2026-12-08T00:00:00.000Z",
          author: "member",
          member: "Writer",
          text: `  ${"a".repeat(160)}\n\nmore  `,
          note: null,
          to: [],
        },
      ],
    });
    const excerpt = extractRoomLastExcerpt(longRoom);
    expect(excerpt?.text.length).toBe(140);
    expect(excerpt?.text.endsWith("…")).toBe(true);
  });

  it("formats relative times and identifies stale idle unpinned rooms", () => {
    const now = Date.parse("2026-12-09T12:00:00.000Z");
    expect(formatRoomRelativeTime("2026-12-09T11:59:40.000Z", undefined, now)).toBe("Just now");
    expect(formatRoomRelativeTime("2026-12-09T11:30:00.000Z", undefined, now)).toBe("30m");
    expect(formatRoomRelativeTime("2026-12-09T09:00:00.000Z", undefined, now)).toBe("3h");
    expect(formatRoomRelativeTime("2026-12-08T10:00:00.000Z", undefined, now)).toBe("1d");
    expect(formatRoomRelativeTime("2026-12-05T12:00:00.000Z", undefined, now)).toBe("4d");
    expect(formatRoomRelativeTime("2026-11-20T12:00:00.000Z", undefined, now)).toBe("11/20");
    expect(formatRoomRelativeTime("2026-12-09T11:59:40.000Z", () => "custom-now", now)).toBe(
      "custom-now",
    );

    const stale = makeRoom("stale", { updatedAt: "2026-11-25T00:00:00.000Z" });
    const pinnedOld = makeRoom("pinned-old", {
      updatedAt: "2026-11-25T00:00:00.000Z",
      pinnedAt: "2026-11-26T00:00:00.000Z",
    });
    const attentionOld = makeRoom("att-old", { updatedAt: "2026-11-25T00:00:00.000Z" });
    const fresh = makeRoom("fresh", { updatedAt: "2026-12-08T00:00:00.000Z" });

    expect(
      findStaleIdleRooms([stale, pinnedOld, attentionOld, fresh], {
        nowMs: now,
        staleDays: 7,
        attentionIds: new Set(["att-old"]),
      }).map((r) => r.id),
    ).toEqual(["stale"]);
  });
});
