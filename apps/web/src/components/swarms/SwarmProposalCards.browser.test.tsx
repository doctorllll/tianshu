import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ServerProvider,
  type SwarmSnapshot,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  snapshot: null as unknown as SwarmSnapshot,
}));

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => state.respond,
}));

vi.mock("~/state/swarms", () => ({
  swarms: {
    respondProposal: {},
    snapshot: {},
    start: {},
    postMessage: {},
    stopMember: {},
    stop: {},
  },
  useSwarmSnapshot: () => state.snapshot,
}));

import { SwarmProposalCards } from "./SwarmProposalCards";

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
    models: [{ slug: "claude-sonnet-4-6", name: "Sonnet 4.6", isDefault: true }],
  } as unknown as ServerProvider,
  {
    instanceId: ProviderInstanceId.make("codex"),
    driverKind: "codex",
    displayName: "Codex",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "gpt-5.4", name: "GPT-5.4", isDefault: true }],
  } as unknown as ServerProvider,
];

it("renders editable swarm proposal card without concurrency selector and submits edited title/members", async () => {
  state.respond.mockReset();
  state.respond.mockResolvedValue(AsyncResult.success({ swarmId: "swarm-1" }));
  state.snapshot = {
    proposals: [
      {
        id: "swprop-1",
        parentThreadId: THREAD_ID,
        projectId: PROJECT_ID,
        proposedBy: ProviderInstanceId.make("claudeAgent"),
        createdAt: "2026-12-15T00:00:00Z",
        title: "UI + Audit Swarm",
        goal: "Ship and audit together",
        members: [
          {
            id: "builder",
            label: "Builder",
            purpose: "Implement UI",
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-4-6",
            options: [],
            maxConcurrency: 1,
            workspace: "inherit",
          },
          {
            id: "reviewer",
            label: "Reviewer",
            purpose: "Audit edge cases",
            providerInstanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4",
            options: [],
            maxConcurrency: 1,
            workspace: "worktree",
          },
        ],
      },
    ],
    swarms: [],
  };

  await using screen = await render(
    <SwarmProposalCards environmentId={ENV_ID} threadId={THREAD_ID} providers={PROVIDERS} />,
    { router: false }, // Pure proposal card unit test outside router navigation.
  );

  await expect.element(screen.getByText("Claude proposed a swarm team")).toBeVisible();
  expect(screen.container.textContent).not.toContain("Max concurrency");

  const nameInput = screen.getByLabelText("Swarm name");
  await nameInput.fill("Edited Swarm Team");

  await screen.getByRole("button", { name: "Launch swarm" }).click();

  expect(state.respond).toHaveBeenCalledTimes(1);
  const call = state.respond.mock.calls[0]?.[0] as {
    readonly input: {
      readonly decision: string;
      readonly title?: string;
      readonly members?: ReadonlyArray<unknown>;
    };
  };
  expect(call.input.decision).toBe("launch");
  expect(call.input.title).toBe("Edited Swarm Team");
  expect(call.input.members).toHaveLength(2);
});
