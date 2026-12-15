import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type CollabRoom,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import {
  resolveRoomMentionDisplay,
  resolveThreadMentionDisplay,
  roomMentionRef,
  type ThreadMentionMetadataLookup,
} from "./threadMentionState";

const ENV_ID = EnvironmentId.make("environment-test");
const THREAD_ID = ThreadId.make("thread-test");
const PROJECT_ID = ProjectId.make("project-test");
const REF = scopeThreadRef(ENV_ID, THREAD_ID);
const NOW = "2026-12-14T12:00:00.000Z";

function makeRuntime(status: "running" | "completed") {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
    updatedAt: NOW,
  };
}

function resolve(overrides: Partial<Parameters<typeof resolveThreadMentionDisplay>[0]> = {}) {
  return resolveThreadMentionDisplay({
    ref: REF,
    shell: null,
    shellsSettled: true,
    lookup: null,
    lastVisitedAt: undefined,
    now: NOW,
    ...overrides,
  });
}

describe("resolveThreadMentionDisplay", () => {
  it("returns missing when ref is null", () => {
    expect(resolve({ ref: null })).toEqual({ state: "missing" });
  });

  it("derives live status from shell for active, settled, snoozed, unread, running, and waiting threads", () => {
    expect(resolve({ shell: makeThreadFixture({ title: "  Active thread  " }) })).toEqual({
      state: "ok",
      title: "Active thread",
      status: "idle",
      unread: false,
      parked: false,
      snoozedUntil: null,
    });

    expect(
      resolve({
        shell: makeThreadFixture({
          title: "Settled thread",
          settledOverride: "settled",
          settledAt: "2026-12-10T00:00:00.000Z",
        }),
      }),
    ).toEqual({
      state: "ok",
      title: "Settled thread",
      status: "done",
      unread: false,
      parked: true,
      snoozedUntil: null,
    });

    expect(
      resolve({
        shell: makeThreadFixture({
          title: "Running thread",
          runtime: makeRuntime("running"),
        }),
      }),
    ).toMatchObject({ state: "ok", status: "running", parked: false });

    expect(
      resolve({
        shell: makeThreadFixture({
          title: "Waiting thread",
          hasPendingApprovals: true,
        }),
      }),
    ).toMatchObject({ state: "ok", status: "waiting", parked: false });

    expect(
      resolve({
        shell: makeThreadFixture({
          title: "Snoozed thread",
          snoozedUntil: "2026-12-15T12:00:00.000Z",
          snoozedAt: "2026-12-14T10:00:00.000Z",
        }),
      }),
    ).toEqual({
      state: "ok",
      title: "Snoozed thread",
      status: "later",
      unread: false,
      parked: true,
      snoozedUntil: "2026-12-15T12:00:00.000Z",
    });

    expect(
      resolve({
        shell: makeThreadFixture({
          title: "Unread thread",
          runtime: makeRuntime("completed"),
          latestRun: {
            runId: RunId.make("run-1"),
            status: "completed",
            requestedAt: null,
            startedAt: null,
            completedAt: "2026-12-14T11:00:00.000Z",
            assistantMessageId: null,
          },
        }),
        lastVisitedAt: "2026-12-14T10:00:00.000Z",
      }),
    ).toMatchObject({ state: "ok", status: "unread", unread: true });
  });

  it("returns missing when live shell is archived or deleted", () => {
    expect(
      resolve({
        shell: makeThreadFixture({ archivedAt: "2026-12-14T10:00:00.000Z" }),
      }),
    ).toEqual({ state: "missing" });

    expect(
      resolve({
        shell: makeThreadFixture({ deletedAt: "2026-12-14T10:00:00.000Z" }),
      }),
    ).toEqual({ state: "missing" });
  });

  it("returns loading before shells settle or while off-shell metadata lookup is pending", () => {
    expect(resolve({ shellsSettled: false })).toEqual({ state: "loading" });

    const pendingLookup: ThreadMentionMetadataLookup = {
      data: null,
      error: null,
      isPending: true,
      isSuccess: false,
    };
    expect(resolve({ lookup: pendingLookup })).toEqual({ state: "loading" });
  });

  it("resolves older settled and non-settled off-shell threads from metadata", () => {
    const settledLookup: ThreadMentionMetadataLookup = {
      data: {
        [THREAD_ID]: {
          title: "  Older settled thread  ",
          projectId: PROJECT_ID,
          archived: false,
          settled: true,
        },
      },
      error: null,
      isPending: false,
      isSuccess: true,
    };
    expect(resolve({ lookup: settledLookup })).toEqual({
      state: "ok",
      title: "Older settled thread",
      status: "done",
      unread: false,
      parked: true,
      snoozedUntil: null,
    });

    const activeLookup: ThreadMentionMetadataLookup = {
      data: {
        [THREAD_ID]: {
          title: "Off-shell active thread",
          projectId: PROJECT_ID,
          archived: false,
          settled: false,
        },
      },
      error: null,
      isPending: false,
      isSuccess: true,
    };
    expect(resolve({ lookup: activeLookup })).toEqual({
      state: "ok",
      title: "Off-shell active thread",
      status: "idle",
      unread: false,
      parked: false,
      snoozedUntil: null,
    });
  });

  it("returns missing for archived, deleted, unsaved-env, or failed lookups", () => {
    expect(
      resolve({
        lookup: {
          data: {
            [THREAD_ID]: {
              title: "Archived thread",
              projectId: PROJECT_ID,
              archived: true,
              settled: false,
            },
          },
          error: null,
          isPending: false,
          isSuccess: true,
        },
      }),
    ).toEqual({ state: "missing" });

    expect(
      resolve({
        lookup: {
          data: {},
          error: null,
          isPending: false,
          isSuccess: true,
        },
      }),
    ).toEqual({ state: "missing" });

    expect(resolve({ lookup: null })).toEqual({ state: "missing" });

    expect(
      resolve({
        lookup: {
          data: null,
          error: "offline",
          isPending: false,
          isSuccess: false,
        },
      }),
    ).toEqual({ state: "missing" });
  });
});

function makeRoom(patch: Partial<CollabRoom> = {}): CollabRoom {
  return {
    id: "room-1",
    projectId: PROJECT_ID,
    title: "  Contract Review  ",
    members: [
      {
        name: "Planner",
        strength: "plans",
        threadId: THREAD_ID,
        introduced: true,
        seen: 1,
      },
    ],
    messages: [],
    status: "idle",
    active: null,
    queue: [],
    hops: 0,
    maxHops: 8,
    lastSpeaker: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
  };
}

describe("resolveRoomMentionDisplay", () => {
  const ref = roomMentionRef(`${ENV_ID}/room-1`);

  it("handles missing, loading, and invalid refs", () => {
    expect(
      resolveRoomMentionDisplay({ ref: null, rooms: [], isPending: false, shells: [] }),
    ).toEqual({ state: "missing" });
    expect(resolveRoomMentionDisplay({ ref, rooms: null, isPending: true, shells: [] })).toEqual({
      state: "loading",
    });
    expect(resolveRoomMentionDisplay({ ref, rooms: [], isPending: false, shells: [] })).toEqual({
      state: "missing",
    });
  });

  it("derives waiting, running, archived, and idle room statuses", () => {
    const waitingShell = makeThreadFixture({
      environmentId: ENV_ID,
      id: THREAD_ID,
      hasPendingUserInput: true,
    });
    expect(
      resolveRoomMentionDisplay({
        ref,
        rooms: [makeRoom({ status: "running" })],
        isPending: false,
        shells: [waitingShell],
      }),
    ).toEqual({ state: "ok", title: "Contract Review", status: "waiting" });

    expect(
      resolveRoomMentionDisplay({
        ref,
        rooms: [makeRoom({ status: "running" })],
        isPending: false,
        shells: [],
      }),
    ).toEqual({ state: "ok", title: "Contract Review", status: "running" });

    expect(
      resolveRoomMentionDisplay({
        ref,
        rooms: [makeRoom({ archivedAt: NOW })],
        isPending: false,
        shells: [],
      }),
    ).toEqual({ state: "ok", title: "Contract Review", status: "archived" });

    expect(
      resolveRoomMentionDisplay({
        ref,
        rooms: [makeRoom()],
        isPending: false,
        shells: [],
      }),
    ).toEqual({ state: "ok", title: "Contract Review", status: "idle" });
  });
});
