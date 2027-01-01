import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import { render } from "../../../test/render";
import { DraftMachinePicker } from "./DraftMachinePicker";

vi.mock("../../state/entities", () => ({
  useProjects: () => [
    { environmentId: "work", id: "work-only", title: "Sandbox", workspaceRoot: "/work/sandbox" },
    { environmentId: "primary", id: "local", title: "Local folder", workspaceRoot: "/local/notes" },
  ],
}));
vi.mock("../../state/session", async (load) => ({
  ...(await load<typeof import("../../state/session")>()),
  readEnvironmentScope: (id: string) => id !== "locked",
}));
vi.mock("../../state/environments", async (load) => ({
  ...(await load<typeof import("../../state/environments")>()),
  useEnvironments: () => ({
    environments: ["primary", "work", "down", "locked"].map((id) => ({
      label: id,
      environmentId: id,
      serverConfig:
        id === "down"
          ? null
          : {
              scratchWorkspaceRoot: "/scratch",
              environment: { platform: { os: "linux", machine: "desktop" } },
            },
      connection: { phase: id === "down" ? "disconnected" : "connected" },
    })),
  }),
  useEnvironmentProviders: () => new Map([["work", []]]),
}));

it("shows all hosts and requires an explicit working folder on unrelated machines", async () => {
  const onChoose = vi.fn();
  const id = EnvironmentId.make("primary");
  await using screen = await render(
    <DraftMachinePicker
      current={id}
      busy={false}
      onChoose={onChoose}
      matching={[
        {
          environmentId: id,
          label: "primary",
          isPrimary: true,
          machine: "desktop",
          projectId: null,
        },
      ]}
    />,
  );
  await screen.getByRole("button", { name: /primary/ }).click();
  await expect.element(page.getByRole("button", { name: /down/ })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: /locked/ })).toBeDisabled();
  await expect.element(page.getByText("No available model detected")).toBeVisible();
  await page.getByRole("button", { name: /No available model detected/ }).click();
  expect(onChoose).not.toHaveBeenCalled();
  await expect.element(page.getByText("Sandbox")).toBeVisible();
  await expect.element(page.getByText("Local folder")).not.toBeInTheDocument();
  await page.getByRole("button", { name: /Sandbox/ }).click();
  expect(onChoose).toHaveBeenCalledExactlyOnceWith("work", { projectId: "work-only" });
});
