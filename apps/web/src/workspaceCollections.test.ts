import { testUiLocale } from "../test/uiLocale";
import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { buildWorkspaceCollections } from "./workspaceCollections";
import {
  buildSidebarProjectSnapshots,
  buildPhysicalToLogicalProjectKeyMap,
  getSidebarProjectSettingsKey,
  resolveSidebarProjectScopeKey,
} from "./sidebarProjectGrouping";
import { derivePhysicalProjectKey, deriveLogicalProjectKeyFromSettings } from "./logicalProject";
import { groupSidebarByProvider } from "./sidebarProviderGrouping";
import { recentProjectRecords } from "./recentProjectRecords";
import { mergeSnapshotsByProject, sidebarProjectBuildOptions } from "./sidebarProjectFirst";
import type { Project, SidebarThreadSummary } from "./types";
const env = EnvironmentId.make("local");
const settings = {
  sidebarProjectGroupingMode: "repository" as const,
  sidebarProjectGroupingOverrides: {},
};
const project = (id: string, path: string, environmentId = env): Project => ({
  id: ProjectId.make(id),
  environmentId,
  title: id,
  workspaceRoot: path,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  repositoryIdentity: null,
});
const thread = (id: string, projectId: string, date: string, title = id): SidebarThreadSummary =>
  ({
    id: ThreadId.make(id),
    environmentId: env,
    projectId: ProjectId.make(projectId),
    title,
    createdAt: date,
    updatedAt: "2026-12-30T00:00:00Z",
    latestUserMessageAt: date,
    archivedAt: null,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" },
  }) as SidebarThreadSummary;

describe("workspace collections and recent projects", () => {
  it("migrates saved physical filters and opens settings for the selected workspace", () => {
    using _locale = testUiLocale("zh-CN");
    const projects = [
      project("root", "/Users/a/Documents/Codex"),
      project("dated", "/Users/a/Documents/Codex/2026-10-12/task"),
    ];
    const groups = buildSidebarProjectSnapshots({
      workspaceCollections: true,
      projects,
      settings,
      primaryEnvironmentId: env,
      resolveEnvironmentLabel: () => null,
    });
    const key = derivePhysicalProjectKey(projects[1]!);
    expect(
      resolveSidebarProjectScopeKey({ groups, key, settings, canClearMissingScope: true }),
    ).toBe(groups[0]?.projectKey);
    expect(
      getSidebarProjectSettingsKey(groups[0]!, settings, projects, {
        environmentId: env,
        projectId: projects[1]!.id,
      }),
    ).toBe(key);
    const scratchGroups = buildSidebarProjectSnapshots({
      workspaceCollections: true,
      projects: projects.map((p) => ({ ...p, isScratch: true })),
      settings,
      primaryEnvironmentId: env,
      resolveEnvironmentLabel: () => null,
    });
    expect(
      resolveSidebarProjectScopeKey({
        groups: scratchGroups,
        key: "removed",
        canClearMissingScope: true,
      }),
    ).toBeNull();
  });
  it("does not choose a machine when an old repository filter matches two collections", () => {
    using _locale = testUiLocale("zh-CN");
    const repositoryIdentity = {
      canonicalKey: "github.com/example/shared",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example/shared.git",
      },
    };
    const projects = [
      { ...project("local", "/Users/a/Documents/Codex"), repositoryIdentity },
      {
        ...project("remote", "/Users/b/Documents/Codex", EnvironmentId.make("remote")),
        repositoryIdentity,
      },
    ];
    const physicalSettings = { ...settings, sidebarProjectGroupingMode: "separate" as const };
    const groups = buildSidebarProjectSnapshots({
      workspaceCollections: true,
      projects,
      settings: physicalSettings,
      primaryEnvironmentId: env,
      resolveEnvironmentLabel: () => null,
    });
    const key = deriveLogicalProjectKeyFromSettings(projects[0]!, settings);
    expect(groups).toHaveLength(2);
    expect(
      resolveSidebarProjectScopeKey({ groups, key, settings, canClearMissingScope: true }),
    ).toBeNull();
    expect(
      resolveSidebarProjectScopeKey({
        groups,
        key: derivePhysicalProjectKey(projects[1]!),
        settings,
      }),
    ).toBe(groups[1]?.projectKey);
  });
  it("keeps every workspace identity while collecting dated folders and preserving machine boundaries", () => {
    using _locale = testUiLocale("zh-CN");
    const projects = [
      project("root", "/Users/a/Documents/Codex"),
      project("n", "/Users/a/Documents/Codex/2026-09-27/n"),
      project("new", "/Users/a/Documents/Codex/2026-10-02/new-chat"),
      project("remote", "/Users/b/Documents/Codex", EnvironmentId.make("remote")),
    ];
    const groups = buildWorkspaceCollections({ projects, settings });
    expect(groups).toHaveLength(2);
    expect(groups[0]?.representative.id).toBe("root");
    expect(groups[0]?.memberProjectRefs).toHaveLength(3);
    expect(groups.flatMap((g) => g.memberProjectRefs)).toHaveLength(4);
    const mapping = buildPhysicalToLogicalProjectKeyMap({
      workspaceCollections: true,
      projects,
      settings,
      primaryEnvironmentId: env,
    });
    expect(new Set(mapping.values()).size).toBe(2);
    // Changing defaults in settings must still target the actual workspace.
    const physical = buildSidebarProjectSnapshots({
      projects,
      settings,
      primaryEnvironmentId: env,
      resolveEnvironmentLabel: () => null,
      workspaceCollections: false,
    });
    expect(physical).toHaveLength(4);
    expect(physical.every((g) => g.memberProjects.length === 1)).toBe(true);
    expect(physical.find((g) => g.id === "n")?.displayName).toBe("n");
  });
  it("collects automation from business projects into one provider bucket without losing or duplicating threads", () => {
    using _locale = testUiLocale("zh-CN");
    const projects = [
      project("trade", "/Users/a/Documents/交易"),
      project("work", "/Users/a/Documents/Codex"),
    ];
    const threads = [
      thread("research", "trade", "2026-10-03T00:00:00Z", "market research"),
      thread("job1", "trade", "2026-10-04T00:00:00Z", "自动审批记录"),
      thread("job2", "work", "2026-10-04T00:00:00Z", "自动化测试"),
    ];
    const groups = groupSidebarByProvider(
      buildSidebarProjectSnapshots({
        workspaceCollections: true,
        projects,
        settings,
        primaryEnvironmentId: env,
        resolveEnvironmentLabel: () => null,
      }),
      threads,
      new Map(),
    );
    const automation = groups.filter((g) => g.displayName === "自动化与测试");
    expect(automation).toHaveLength(1);
    expect(automation[0]?.providerThreadKeys?.size).toBe(2);
    const all = groups.flatMap((g) => [...g.providerThreadKeys!]);
    expect(all).toHaveLength(3);
    expect(new Set(all).size).toBe(3);
    expect(recentProjectRecords(groups, threads).map((r) => r.thread.id)).toEqual(["research"]);
  });
  it("uses actual conversations for recent projects, not rename/import timestamps, with one entry per collection", () => {
    using _locale = testUiLocale("zh-CN");
    const projects = [
      project("content", "/Users/a/Documents/自媒体"),
      project("notes", "/Users/a/Documents/自媒体/notes"),
      project("work", "/Users/a/Documents/Codex"),
    ];
    const threads = [
      thread("old", "content", "2026-01-01T00:00:00Z"),
      thread("recent", "notes", "2026-10-03T00:00:00Z"),
      thread("now", "work", "2026-10-04T00:00:00Z"),
    ];
    const groups = groupSidebarByProvider(
      buildSidebarProjectSnapshots({
        workspaceCollections: true,
        projects,
        settings,
        primaryEnvironmentId: env,
        resolveEnvironmentLabel: () => null,
      }),
      threads,
      new Map(),
    );
    expect(recentProjectRecords(groups, threads).map((r) => r.thread.id)).toEqual([
      "now",
      "recent",
    ]);
    expect(recentProjectRecords(groups, threads)[1]?.project.memberProjectRefs).toHaveLength(2);
  });
});

describe("the by-project and by-model views list real projects", () => {
  // Folders outside the fixed collection layout, like most checkouts.
  const projects = [
    project("alpha", "/Users/a/code/alpha"),
    project("beta", "/Users/a/code/beta"),
    project("gamma", "/Users/a/Documents/公司管理/gamma"),
    { ...project("home", "/Users/a/.app/scratch"), title: "No project", isScratch: true as const },
    {
      ...project("home2", "/Users/a/.app/scratch/2"),
      title: "No project",
      isScratch: true as const,
    },
  ];
  const threads = [
    thread("t-alpha", "alpha", "2026-10-03T00:00:00Z"),
    thread("t-beta", "beta", "2026-10-04T00:00:00Z"),
    thread("t-gamma", "gamma", "2026-10-05T00:00:00Z"),
    thread("t-home", "home", "2026-10-06T00:00:00Z"),
    thread("t-home2", "home2", "2026-10-07T00:00:00Z"),
  ];
  const rows = (grouping: "category" | "project" | "model") => {
    const input = {
      projects,
      settings,
      primaryEnvironmentId: env,
      resolveEnvironmentLabel: () => null,
      ...sidebarProjectBuildOptions(grouping),
    };
    const snapshots = buildSidebarProjectSnapshots(input);
    return {
      snapshots,
      physicalToLogical: buildPhysicalToLogicalProjectKeyMap(input),
      merged: mergeSnapshotsByProject(groupSidebarByProvider(snapshots, threads, new Map())),
    };
  };
  const threadIds = (row: { providerThreadKeys?: ReadonlySet<string> }) =>
    [...(row.providerThreadKeys ?? [])]
      .map((key) => key.split(":").at(-1))
      .toSorted()
      .join(",");

  it("gives every project its own row instead of one catch-all", () => {
    using _locale = testUiLocale("zh-CN");
    const { merged } = rows("project");
    const byName = new Map(merged.map((row) => [row.displayName, threadIds(row)]));
    expect(byName.get("alpha")).toBe("t-alpha");
    expect(byName.get("beta")).toBe("t-beta");
    expect(byName.get("gamma")).toBe("t-gamma");
    expect(byName.has("其他项目")).toBe(false);
    // Folder-less conversations still share one row, under the name they are stored with.
    expect([...byName.entries()].filter(([name]) => name === "No project")).toEqual([
      ["No project", "t-home,t-home2"],
    ]);
  });

  it("lists real projects in the by-model view too", () => {
    using _locale = testUiLocale("zh-CN");
    const names = rows("model").merged.map((row) => row.displayName);
    expect(names).toEqual(expect.arrayContaining(["alpha", "beta", "gamma"]));
    expect(names).not.toContain("其他项目");
  });

  it("keeps the by-category view on the collection rows", () => {
    using _locale = testUiLocale("zh-CN");
    const { merged } = rows("category");
    const names = merged.map((row) => row.displayName);
    expect(names).toContain("其他项目");
    expect(names).toContain("公司管理");
    expect(names).not.toContain("alpha");
  });

  it("maps every project onto a row key the snapshots really have", () => {
    using _locale = testUiLocale("zh-CN");
    for (const grouping of ["category", "project", "model"] as const) {
      const { snapshots, physicalToLogical } = rows(grouping);
      const keys = new Set(snapshots.map((row) => row.projectKey));
      expect(physicalToLogical.size).toBe(projects.length);
      for (const key of physicalToLogical.values()) expect(keys.has(key)).toBe(true);
    }
  });
});
