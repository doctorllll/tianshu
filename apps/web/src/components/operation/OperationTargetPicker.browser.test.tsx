import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { OperationTargetPicker } from "./OperationTargetPicker";
const targets = [
  { id: "node-a", label: "Studio" },
  { id: "node-b", label: "Compute" },
];
it("offers both targets even when the host is the only model environment", async () => {
  using _locale = testUiLocale("en");
  const onChange = vi.fn();
  await using screen = await render(
    <OperationTargetPicker targets={targets} value="" onChange={onChange} />,
  );
  await screen.getByRole("button", { name: /Same as agent/ }).click();
  await expect.element(page.getByRole("button", { name: /Studio/ })).toBeVisible();
  await page.getByRole("button", { name: /Compute/ }).click();
  expect(onChange).toHaveBeenCalledExactlyOnceWith("node-b");
});
it("shows a missing target and requires an explicit return to the agent computer", async () => {
  using _locale = testUiLocale("en");
  const onChange = vi.fn();
  await using screen = await render(
    <OperationTargetPicker targets={[]} value="node-b" onChange={onChange} />,
  );
  await screen.getByRole("button", { name: /Unavailable computer/ }).click();
  expect(onChange).not.toHaveBeenCalled();
  await page.getByRole("button", { name: /Same as agent/ }).click();
  expect(onChange).toHaveBeenCalledExactlyOnceWith("");
});
it("adds no control to a host without explicit targets", async () => {
  await using screen = await render(
    <OperationTargetPicker targets={[]} value="" onChange={vi.fn()} />,
  );
  expect(screen.container.querySelector("[data-operation-machine]")).toBeNull();
});
