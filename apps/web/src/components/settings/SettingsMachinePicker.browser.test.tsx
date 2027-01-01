import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { EnvironmentPresentation } from "../../state/environments";
import { SettingsMachinePicker } from "./SettingsMachinePicker";

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("primary"),
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentSessionState: ((id: string) => ({
    data: {
      authenticated: true,
      scopes: ["orchestration:operate"],
      permissions:
        id === "limited"
          ? ["orchestration:read", "orchestration:operate", "filesystem:read"]
          : id === "configured"
            ? ["providers:manage"]
            : ["providers:manage", "settings:write"],
    },
    hasError: false,
    isPending: false,
  })) as never,
}));
vi.mock(import("./AddEnvironmentDialog"), () => ({
  AddEnvironmentDialog: (({ renewal }: { renewal: { label: string } }) => (
    <button type="button">Pair again on {renewal.label}</button>
  )) as never,
}));

const environments = ["primary", "limited", "configured", "offline"].map((id) => ({
  label: id,
  environmentId: EnvironmentId.make(id),
  displayUrl: "https://" + id + ".example.test",
  connection: { phase: id === "offline" ? "disconnected" : "connected" },
  entry: {
    target: {
      _tag: id === "primary" ? "PrimaryConnectionTarget" : "BearerConnectionTarget",
      connectionId: id,
    },
  },
  serverConfig:
    id === "offline"
      ? null
      : {
          settings: { linkedEnvironmentsEnabled: id === "primary" },
          environment: { platform: { machine: "server" } },
        },
})) as unknown as EnvironmentPresentation[];

it("shows access for the selected machine, preserving read-only and offline selections", async () => {
  const change = vi.fn();
  const view = (machine: string) => (
    <SettingsMachinePicker
      page="providers"
      value={{ machine }}
      group={undefined}
      environments={environments}
      onChange={change}
    />
  );
  await using screen = await render(view("limited"));
  await expect.element(screen.getByText("Read-only")).toBeVisible();
  await expect.element(screen.getByText(/providers:manage, settings:write/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Pair again on limited" })).toBeVisible();
  await screen.getByRole("button", { name: /^configured/ }).click();
  expect(change).toHaveBeenCalledExactlyOnceWith({ machine: "configured" });
  await screen.rerender(view("configured"));
  await expect.element(screen.getByText("Limited permissions")).toBeVisible();
  await expect.element(screen.getByText(/providers:manage/)).not.toBeInTheDocument();
  await screen.rerender(view("offline"));
  await expect
    .element(screen.getByRole("button", { name: /^offline/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByRole("button", { name: /Pair again/ })).not.toBeInTheDocument();
  await screen.rerender(view("removed"));
  expect(screen.container.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
  expect(change).toHaveBeenCalledTimes(1);
});

it("shows each lab switch separately and narrows choices to project members", async () => {
  const change = vi.fn();
  const group = {
    memberProjects: [{ environmentId: "primary" }, { environmentId: "limited" }],
  } as unknown as SidebarProjectSnapshot;
  await using screen = await render(
    <SettingsMachinePicker
      page="labs"
      group={group}
      environments={environments}
      value={{ machine: "primary", project: "project", checkout: "old" }}
      onChange={change}
    />,
  );
  await expect
    .element(screen.getByRole("button", { name: /primary.*Linked environments.*On/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^configured/ })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /limited.*Linked environments.*Off/ }).click();
  expect(change).toHaveBeenCalledExactlyOnceWith({ project: "project", machine: "limited" });
});
