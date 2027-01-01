import appCss from "../../index.css?inline";
import workbenchCss from "../../alma/workbench.css?inline";
import goCss from "../../alma/go.css?inline";
import { goDesign } from "../../alma/goDesign";
import { EnvironmentId, ProjectId, ThreadId, type CollabRoom } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { makeThreadFixture } from "../../test-fixtures";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { useCollabRooms, useSidebarRoomSnapshots } from "../../state/collabRooms";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useUiStateStore } from "../../uiStateStore";
import LegacySidebar from "../LegacySidebar";
import { Sidebar, SidebarProvider } from "../ui/sidebar";
import { CommandDialog } from "../ui/command";
import { AlmaLayoutContext } from "../../workbenchMode";

vi.mock("../../state/entities", { spy: true });
vi.mock("../../state/environments", { spy: true });
vi.mock("../../state/collabRooms", { spy: true });
vi.mock("../../lib/archivedThreadsState", () => ({
  useArchivedThreadSnapshots: () => ({ snapshots: [] }),
  refreshArchivedThreadsForEnvironment: vi.fn(),
}));
vi.mock(import("../../sidebarProjectFirst"), async (original) => ({
  ...(await original()),
  useSidebarGrouping: () => "project" as const,
}));
vi.mock("../sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

it.each(
  (["classic", "alma", "go"] as const).flatMap((layout) => [
    { layout, measure: false },
    { layout, measure: true },
  ]),
)("$layout groups archived rooms, measure=$measure", async ({ layout, measure }) => {
  using _locale = testUiLocale("en");
  const environmentId = EnvironmentId.make("fixture-machine");
  const projectId = ProjectId.make("fiction");
  const at = "2099-12-06T00:00:00Z";
  const room: CollabRoom = {
    id: "review",
    projectId,
    title: "Review together",
    archivedAt: at,
    members: ["attached", "thread:room:review:1"].map((id) => ({
      name: id,
      threadId: ThreadId.make(id),
      strength: "",
      introduced: true,
      seen: 0,
    })),
    status: "idle",
    active: null,
    queue: [],
    messages: [],
    hops: 0,
    maxHops: 8,
    lastSpeaker: null,
    createdAt: at,
    updatedAt: at,
  };
  const children = [0, 1, 2, 3].map((i) => {
    const parent = room.members[i % 2]!.threadId;
    return makeThreadFixture({
      environmentId,
      projectId,
      id: ThreadId.make("child-" + i),
      title: "Child " + i,
      lineage: { relationshipToParent: "subagent", parentThreadId: parent, rootThreadId: parent },
    });
  });
  const plain = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("plain"),
    title: "Independent chat",
  });
  using stack = new DisposableStack();
  const initial = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(initial, true));
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(environmentId);
  vi.mocked(useProjects).mockReturnValue([
    {
      environmentId,
      id: projectId,
      title: "Fixture folder",
      workspaceRoot: "/fiction/project",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: at,
      updatedAt: at,
      scripts: [],
    },
  ]);
  const rooms =
    layout === "go" ? [room, { ...room, id: "other", title: "Other review", members: [] }] : [room];
  if (!measure) {
    const active = { ...room, id: "live", title: "Active review", members: [] };
    delete active.archivedAt;
    rooms.push(active);
  }
  vi.mocked(useQuietThreadShells).mockReturnValue(
    measure
      ? [
          plain,
          {
            ...plain,
            id: ThreadId.make("pending"),
            title: "Pending request",
            hasPendingApprovals: true,
          },
          ...children,
        ]
      : layout === "classic"
        ? [plain, ...children]
        : children,
  );
  vi.mocked(useCollabRooms).mockReturnValue(rooms);
  vi.mocked(useSidebarRoomSnapshots).mockReturnValue(new Map([[environmentId, rooms]]));
  await using screen = await render(
    <CommandDialog>
      <SidebarProvider
        data-alma={layout !== "classic" ? "" : undefined}
        data-alma-go={layout === "go" ? "" : undefined}
      >
        <style>{appCss}</style>
        <style>{workbenchCss}</style>
        <style>{goCss}</style>
        {layout === "go" ? <style>{goDesign}</style> : null}
        <Sidebar data-app-sidebar="" collapsible="none" className="h-screen">
          <AlmaLayoutContext value={layout}>
            <LegacySidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </AlmaLayoutContext>
        </Sidebar>
      </SidebarProvider>
    </CommandDialog>,
  );
  const topItems = () => screen.container.querySelectorAll("[data-collab-rooms-item]");
  expect(topItems()).toHaveLength(measure ? 0 : 1);
  await screen.getByRole("button", { name: /^Fixture folder/ }).click();
  if (!measure) {
    const toggle = screen.container.querySelector<HTMLButtonElement>("[data-collab-rooms-toggle]")!;
    const projectRow = screen.container.querySelector('[data-project-room="live"]');
    expect(projectRow).not.toBeNull();
    expect(topItems()[0]?.getAttribute("data-collab-rooms-item")).toBe("live");
    toggle.click();
    await vi.waitFor(() => expect(topItems()).toHaveLength(0));
    expect(projectRow?.isConnected).toBe(true);
    toggle.click();
    await vi.waitFor(() => expect(topItems()).toHaveLength(1));
  }
  if (layout === "classic")
    await expect.element(screen.getByTestId("thread-title-plain")).toBeVisible();
  if (layout === "go") {
    await expect.element(screen.getByText(room.title)).not.toBeInTheDocument();
    await screen.getByRole("button", { name: /Rooms .*Archived/ }).click();
  }
  await expect.element(screen.getByText("No conversations yet")).not.toBeInTheDocument();
  await expect.element(screen.getByText(room.title)).toBeVisible();
  expect(screen.container.querySelectorAll("[data-project-room]")).toHaveLength(rooms.length);
  expect(screen.container.querySelectorAll('[data-testid^="thread-title-child-"]')).toHaveLength(0);
  expect(screen.container.querySelectorAll("[data-project-room-child]")).toHaveLength(0);
  await screen.getByRole("button", { name: /subtasks/ }).click();
  expect(screen.container.querySelectorAll("[data-project-room-child]")).toHaveLength(4);
  if (measure) {
    const pane = screen.container.querySelector<HTMLElement>("[data-app-sidebar]")!;
    const measureAt = (width: number) => {
      pane.style.width = width + "px";
      const bounds = pane.getBoundingClientRect();
      const rect = (selector: string) =>
        pane.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      const project = screen
        .getByText("Fixture folder", { exact: true })
        .element()
        .getBoundingClientRect();
      const plain = rect('[data-testid="thread-title-plain"]');
      const active = rect('[data-testid="thread-title-pending"]');
      const row = rect('[data-testid="thread-row-plain"]');
      const title = rect(
        '[data-project-room="review"] button:first-child > span > span:first-child',
      );
      const detail = rect(
        '[data-project-room="review"] button:first-child > span > span:last-child',
      );
      const icon = rect('[data-project-room="review"] button:first-child > svg');
      const child = rect('[data-project-room-child="child-1"] > span');
      const roomRow = rect('[data-project-room="review"] > div:first-child');
      const control = rect('[data-project-room-subtasks="review"]');
      const status = rect('[data-testid="thread-row-pending"] [data-thread-marks]');
      expect(
        Math.abs((status.left + status.right) / 2 - (icon.left + icon.right) / 2),
      ).toBeLessThan(1);
      expect(
        Math.abs((control.top + control.bottom) / 2 - (roomRow.top + roomRow.bottom) / 2),
      ).toBeLessThan(1);
      const x = (r: DOMRect) => +(r.left - bounds.left).toFixed(1);
      expect(Math.abs(x(plain) - x(project))).toBeLessThan(1);
      expect(status.left).toBeGreaterThanOrEqual(row.left);
      expect(status.right).toBeLessThan(active.left);
      expect(icon.left).toBeGreaterThanOrEqual(roomRow.left);
      expect(Math.abs(x(plain) - x(title))).toBeLessThan(1);
      expect(Math.abs(x(detail) - x(title))).toBeLessThan(1);
      expect(Math.abs(x(active) - x(title))).toBeLessThan(1);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      expect(Math.abs(x(child) - x(title) - rem)).toBeLessThan(1);
      expect(Math.abs(x(row) - x(roomRow))).toBeLessThan(1);
      expect(Math.abs(row.right - roomRow.right)).toBeLessThan(1);
      expect(icon.right).toBeLessThan(title.left);
      expect(title.right).toBeLessThanOrEqual(control.left);
      expect(control.right).toBeLessThanOrEqual(bounds.right);
      expect(plain.width).toBeGreaterThan(30);
      expect(title.width).toBeGreaterThan(40);
    };
    for (const width of [300, 256, 250, 208]) measureAt(width);
    return;
  }
  if (layout === "alma") {
    await screen.getByText("Child 1").click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe("/fixture-machine/child-1"),
    );
    return;
  }
  if (layout === "go") {
    (topItems()[0] as HTMLButtonElement).click();
  } else {
    await screen.getByText(room.title).click();
  }
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe(
      layout === "go" ? "/rooms/live" : "/rooms/review",
    ),
  );
  expect(screen.router?.state.location.search).toMatchObject({
    roomEnvironmentId: environmentId,
  });
});
