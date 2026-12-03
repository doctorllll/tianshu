import type {
  ModelSelection,
  OrchestrationLoopTarget,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";

import { defaultEffort, subSessionEffortControl } from "~/components/chat/SubSessionButton";
import { defaultSubSessionModel, rankSubSessionAgents } from "~/components/chat/subSessionPrompt";

export interface DraftMember {
  readonly key: number;
  readonly name: string;
  readonly strength: string;
  readonly target: OrchestrationLoopTarget | null;
  readonly existingThreadId?: ThreadId;
}

export interface CollabRoomPresetMember {
  readonly name: string;
  readonly strengthKey: string;
}

export interface CollabRoomPreset {
  readonly id: string;
  readonly labelKey: string;
  readonly maxHops: number;
  readonly members: ReadonlyArray<CollabRoomPresetMember>;
}

export const COLLAB_ROOM_PRESETS: ReadonlyArray<CollabRoomPreset> = [
  {
    id: "plan-build",
    labelKey: "Plan & Build",
    maxHops: 8,
    members: [
      {
        name: "Planner",
        strengthKey: "Breaks down goals, checks edge cases, and sets the plan",
      },
      {
        name: "Writer",
        strengthKey: "Implements and drafts concretely from the plan",
      },
    ],
  },
  {
    id: "cross-check",
    labelKey: "Cross-check",
    maxHops: 6,
    members: [
      {
        name: "Lead",
        strengthKey: "Proposes the main solution or analysis",
      },
      {
        name: "Reviewer",
        strengthKey: "Challenges assumptions and verifies blind spots independently",
      },
    ],
  },
  {
    id: "plan-build-review",
    labelKey: "Plan · Build · Review",
    maxHops: 12,
    members: [
      {
        name: "Planner",
        strengthKey: "Breaks down goals, checks edge cases, and sets the plan",
      },
      {
        name: "Writer",
        strengthKey: "Implements and drafts concretely from the plan",
      },
      {
        name: "Reviewer",
        strengthKey: "Challenges assumptions and verifies blind spots independently",
      },
    ],
  },
];

function toDefaultTarget(provider: ServerProvider): OrchestrationLoopTarget | null {
  const model = defaultSubSessionModel(provider);
  if (model === null) return null;
  const control = subSessionEffortControl(provider, model);
  const level = defaultEffort(control);
  return {
    providerInstanceId: provider.instanceId as ProviderInstanceId,
    model,
    options: control !== undefined && level !== null ? [{ id: control.id, value: level }] : [],
  };
}

/**
 * Picks a sensible default agent/model for a room seat, preferring distinct enabled agents
 * across seats before wrapping around when fewer agents are configured.
 */
export function defaultTargetForSeat(
  providers: ReadonlyArray<ServerProvider>,
  seatIndex: number,
  excludeInstanceIds?: ReadonlySet<string>,
): OrchestrationLoopTarget | null {
  const available = rankSubSessionAgents(providers, 0)
    .map((entry) => entry.provider)
    .filter((provider) => defaultSubSessionModel(provider) !== null);
  if (available.length === 0) return null;

  const preferred =
    excludeInstanceIds && excludeInstanceIds.size > 0
      ? available.filter((provider) => !excludeInstanceIds.has(provider.instanceId))
      : [];
  const chosen = preferred.length > 0 ? preferred[0]! : available[seatIndex % available.length]!;
  return toDefaultTarget(chosen);
}

export function targetFromModelSelection(
  selection: ModelSelection | undefined,
): OrchestrationLoopTarget | null {
  if (selection === undefined) return null;
  return {
    providerInstanceId: selection.instanceId,
    model: selection.model,
    options: selection.options ? [...selection.options] : [],
  };
}

export function buildPresetDraftMembers(input: {
  readonly preset: CollabRoomPreset;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly startKey: number;
  readonly translate: (source: string) => string;
}): ReadonlyArray<DraftMember> {
  const usedInstanceIds = new Set<string>();
  return input.preset.members.map((member, index) => {
    const target = defaultTargetForSeat(input.providers, index, usedInstanceIds);
    if (target !== null) {
      usedInstanceIds.add(target.providerInstanceId);
    }
    return {
      key: input.startKey + index,
      name: member.name,
      strength: input.translate(member.strengthKey),
      target,
    };
  });
}
