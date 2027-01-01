import "~/index.css";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { deriveLogicalProjectKeyFromSettings } from "@t3tools/client-runtime/state/project-grouping";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import type { Project } from "../../types";
import { DraftWorkspaceNotice } from "./DraftWorkspaceNotice";

// The store captures storage at import time and may persist after a test unmounts.
// Keep these simulated drafts out of the browser shared with other test files.
vi.hoisted(async () => {
  const { createMemoryStorage } = await import("../../lib/storage");
  vi.stubGlobal("localStorage", createMemoryStorage());
});
vi.unstubAllGlobals();

const fixture = vi.hoisted(() => ({
  projects: [] as Project[],
  scratch: true,
  openScratch: vi.fn(),
  openDraft: vi.fn(),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => fixture.projects,
  useThreadShells: () => [],
}));
vi.mock("../../state/environments", async (load) => ({
  ...(await load<typeof import("../../state/environments")>()),
  useEnvironments: () => ({
    environments: ["desktop", "remote"].map((environmentId) => ({
      environmentId,
      label: environmentId,
      serverConfig: { scratchWorkspaceRoot: "/scratch" },
    })),
  }),
}));
vi.mock("../../hooks/useSidebarCategories", () => ({
  useSidebarCategories: () => ({ overrides: {}, categories: [], groups: [] }),
}));
vi.mock("../../hooks/useSettings", async (load) => ({
  ...(await load<typeof import("../../hooks/useSettings")>()),
  useClientSettings: () => DEFAULT_UNIFIED_SETTINGS,
}));
vi.mock("../../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => fixture.openDraft }));
vi.mock("../../hooks/useScratchProject", () => ({
  useScratchProject: () => ({
    scratchEnvironmentId: () => "desktop",
    scratchWorkspaceRootFor: (id: string) =>
      id === "desktop" || fixture.scratch ? "/scratch" : null,
    openScratchProject: fixture.openScratch,
  }),
}));
vi.mock("../../hooks/useProjectGroupUpdate", () => ({
  useProjectPin: () => ({ canPinProjectGroup: () => false }),
}));
vi.mock("../CommandPaletteLookups", () => ({ useSortedProjectGroups: () => [] }));

function project(host: string, name: string): Project {
  return {
    environmentId: EnvironmentId.make(host),
    id: ProjectId.make(name),
    title: name,
    workspaceRoot: "/" + name,
    scripts: [],
    defaultModelSelection: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}
const current = project("remote", "Active");
const other = project("remote", "Other");
const from = DraftId.make("folder-source");
const to = DraftId.make("folder-other");
const key = (p: Project) => deriveLogicalProjectKeyFromSettings(p, DEFAULT_UNIFIED_SETTINGS);
const ref = (p: Project) => scopeProjectRef(p.environmentId, p.id);
const notice = () => (
  <DraftWorkspaceNotice
    draftId={from}
    project={current}
    workspacePath={current.workspaceRoot}
    canChange={() => true}
  />
);
function setup() {
  fixture.projects = [current, other, project("desktop", "Excluded")];
  fixture.scratch = true;
  fixture.openDraft.mockReset();
  fixture.openScratch.mockReset();
  const store = useComposerDraftStore.getState();
  store.clearDraftThread(from);
  store.clearDraftThread(to);
  store.setLogicalProjectDraftThreadId(key(current), ref(current), from, {
    environmentSelection: "manual",
  });
  return {
    [Symbol.dispose]() {
      store.clearDraftThread(from);
      store.clearDraftThread(to);
    },
  };
}

it("keeps the temporary folder on the chosen computer", async () => {
  using _draft = setup();
  fixture.openScratch.mockResolvedValue(project("remote", "scratch"));
  await using screen = await render(notice());
  await screen.getByRole("button", { name: /Active/ }).click();
  await page.getByRole("option", { name: /Temporary conversation/ }).click();
  expect(fixture.openScratch).toHaveBeenCalledExactlyOnceWith("remote");
  await vi.waitFor(() =>
    expect(fixture.openDraft).toHaveBeenCalledExactlyOnceWith(ref(project("remote", "scratch"))),
  );
});

it("offers no desktop fallback in temporary or search results", async () => {
  using _draft = setup();
  fixture.scratch = false;
  await using screen = await render(notice());
  await screen.getByRole("button", { name: /Active/ }).click();
  await expect.element(page.getByRole("option", { name: /Other/ })).toBeVisible();
  await expect.element(page.getByText("Temporary conversation")).not.toBeInTheDocument();
  await userEvent.fill(page.getByRole("textbox", { name: "Search folders" }), "Excluded");
  await expect.element(page.getByText("No matching folders")).toBeVisible();
});

it.each([true, false])(
  "preserves the existing folder draft when source has text %s",
  async (filled) => {
    using _draft = setup();
    const store = useComposerDraftStore.getState();
    store.setLogicalProjectDraftThreadId(key(other), ref(other), to);
    store.setPrompt(to, "Existing text");
    if (filled) store.setPrompt(from, "Unsent text");
    await using screen = await render(notice());
    await screen.getByRole("button", { name: /Active/ }).click();
    await page.getByRole("option", { name: /Other/ }).click();
    expect(store.getDraftSessionByLogicalProjectKey(key(other))?.draftId).toBe(to);
    expect(store.getComposerDraft(to)?.prompt).toBe("Existing text");
    if (filled) {
      expect(fixture.openDraft).not.toHaveBeenCalled();
      expect(store.getComposerDraft(from)?.prompt).toBe("Unsent text");
    } else {
      expect(fixture.openDraft).toHaveBeenCalledExactlyOnceWith(ref(other));
    }
  },
);
