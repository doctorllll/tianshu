import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type DynamicWorkflowSnapshot,
  type ServerProvider,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  snapshot: null as unknown as DynamicWorkflowSnapshot,
}));

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => state.respond,
}));

vi.mock("~/state/dynamicWorkflows", () => ({
  dynamicWorkflows: {
    respondProposal: {},
    snapshot: {},
    start: {},
    stop: {},
    save: {},
    remove: {},
  },
  useDynamicWorkflowSnapshot: () => state.snapshot,
}));

import { WorkflowProposalCards } from "./WorkflowProposalCards";

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");
const PROJECT_ID = ProjectId.make("proj-1");

const PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driverKind: "claudeAgent",
    displayName: "Claude",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [
      { slug: "claude-sonnet-4-6", name: "Sonnet 4.6", isDefault: true },
      { slug: "claude-opus-4-6", name: "Opus 4.6", isDefault: false },
    ],
  } as unknown as ServerProvider,
  {
    instanceId: ProviderInstanceId.make("zcode"),
    driverKind: "acpRegistry",
    displayName: "ZCode",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "GLM-5.4", name: "GLM-5.4", isDefault: true }],
  } as unknown as ServerProvider,
];

function setup(snapshot: DynamicWorkflowSnapshot) {
  state.respond.mockReset();
  state.respond.mockResolvedValue(AsyncResult.success({ runId: "wfrun-1", savedWorkflowId: null }));
  state.snapshot = snapshot;
}

it("renders editable role slots, warns when a script-referenced slot is removed, and submits edited roles", async () => {
  setup({
    proposals: [
      {
        id: "wfprop-1",
        parentThreadId: THREAD_ID,
        projectId: PROJECT_ID,
        proposedBy: ProviderInstanceId.make("claudeAgent"),
        createdAt: "2026-12-15T00:00:00.000Z",
        title: "Audit repo",
        description: "Run parallel scans",
        script: `a = await agent("go", slot="scanner")\nb = await agent("sum", slot="reviewer")`,
        roles: [
          {
            id: "scanner",
            label: "Scanner",
            purpose: "Read files",
            providerInstanceId: ProviderInstanceId.make("zcode"),
            model: "GLM-5.4",
            options: [],
            maxConcurrency: 4,
            workspace: "inherit",
          },
          {
            id: "reviewer",
            label: "Reviewer",
            purpose: "Final audit",
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-opus-4-6",
            options: [],
            maxConcurrency: 1,
            workspace: "inherit",
          },
        ],
        args: {},
        savedWorkflowId: null,
      },
    ],
    runs: [],
    saved: [],
  });

  await using screen = await render(
    <WorkflowProposalCards environmentId={ENV_ID} threadId={THREAD_ID} providers={PROVIDERS} />,
    // router hooks are not mounted inside WorkflowProposalCards
    { router: false },
  );

  await expect.element(screen.getByText("Audit repo")).toBeVisible();
  const removeButtons = screen.getByRole("button", { name: "Remove role" }).all();
  expect(removeButtons.length).toBe(2);

  // Removing the second ("reviewer") role shows the fallback warning for the script reference.
  await removeButtons[1]!.click();
  await expect.element(screen.getByText(/removed role\(s\) \(reviewer\)/)).toBeVisible();

  await screen.getByRole("button", { name: "Confirm & run" }).click();
  expect(state.respond).toHaveBeenCalledTimes(1);
  const call = state.respond.mock.calls[0]?.[0];
  expect(call.input.decision).toBe("run");
  expect(call.input.roles).toHaveLength(1);
  expect(call.input.roles[0].id).toBe("scanner");
});
