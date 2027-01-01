import { RuntimeRequestId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { TaskTrailDecision } from "./TaskTrailDecision";

it("shows translated questions but sends explicit values and fallback labels verbatim", async () => {
  using _locale = testUiLocale("zh-CN");
  const onSelect = vi.fn();
  await using screen = await render(
    <TaskTrailDecision
      input={{
        requestId: "resume",
        question: {
          id: "q",
          header: "Question",
          question: "How would you like to proceed?",
          multiSelect: true,
          options: [
            {
              label: "Compact and continue",
              description: "Resume with a summary and use fewer tokens.",
            },
            {
              label: "Keep full history",
              value: "keep-history",
              description: "Resume without changing the conversation.",
            },
          ],
        },
        selectedValues: [],
        disabled: false,
        canAdvance: true,
        onSelect,
        onAdvance: vi.fn(),
        onFocus: vi.fn(),
      }}
    />,
  );
  await expect.element(screen.getByText("你希望接下来怎么做？")).toBeVisible();
  await screen.getByText("压缩并继续").click();
  expect(onSelect).toHaveBeenLastCalledWith("q", "Compact and continue");
  await screen.getByText("保留完整历史").click();
  expect(onSelect).toHaveBeenLastCalledWith("q", "keep-history");
});

it("translates provider approval actions and warnings while sending the original decision", async () => {
  using _locale = testUiLocale("zh-CN");
  const requestId = RuntimeRequestId.make("localization-test");
  const onRespondToApproval = vi.fn(async () => undefined);
  await using screen = await render(
    <ComposerPendingApprovalActions
      requestId={requestId}
      canRespond
      isResponding={false}
      options={[{ decision: "accept", label: "Allow once", warning: "Applies to future requests" }]}
      onRespondToApproval={onRespondToApproval}
    />,
  );
  const button = screen.getByRole("button", { name: "仅允许本次" });
  await expect.element(button).toHaveAttribute("aria-description", "也适用于今后的请求");
  await button.click();
  expect(onRespondToApproval).toHaveBeenCalledWith(requestId, "accept");
});
