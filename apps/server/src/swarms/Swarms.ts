/**
 * Swarms: coordinator-proposed (or user-launched) agent teams with editable role slots,
 * independent member sessions (optional git worktrees), and a shared message board with
 * @member, @all, and @coordinator wakeups.
 */
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import {
  NonNegativeInt,
  PositiveInt,
  type ProjectId,
  type PostSwarmMessageInput,
  type PostSwarmMessageResult,
  type ProviderInstanceId,
  type RespondSwarmProposalInput,
  type RespondSwarmProposalResult,
  type StartSwarmInput,
  type StartSwarmResult,
  type StopSwarmInput,
  type StopSwarmMemberInput,
  SWARM_MAX_MEMBERS,
  type SwarmAckResult,
  type SwarmBoardMessage,
  type SwarmBoardMessageAuthorType,
  SwarmError,
  type SwarmMember,
  type SwarmProposal,
  type SwarmSession,
  type SwarmSnapshot,
  type ThreadId,
  type WorkflowRoleSlot,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import {
  formatSwarmKickoffPrompt,
  formatSwarmReport,
  formatSwarmWakeupPrompt,
  normalizeSwarmMemberId,
  parseSwarmMentions,
} from "./swarmMentions.ts";

export interface SwarmCreatedMemberThread {
  readonly threadId: ThreadId;
  readonly branch: string | null;
  readonly worktreePath: string | null;
}

export interface SwarmTurnResult {
  readonly text: string;
  readonly ok: boolean;
  readonly error: string | null;
}

export interface SwarmRunner {
  readonly createMemberThread: (input: {
    readonly swarmId: string;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly member: WorkflowRoleSlot;
  }) => Effect.Effect<SwarmCreatedMemberThread, { readonly message: string }>;
  readonly runMemberTurn: (input: {
    readonly swarmId: string;
    readonly projectId: ProjectId;
    readonly member: SwarmMember;
    readonly text: string;
  }) => Effect.Effect<SwarmTurnResult, { readonly message: string }>;
  readonly stopThread: (threadId: ThreadId) => Effect.Effect<void>;
  readonly wakeParent: (input: {
    readonly parentThreadId: ThreadId;
    readonly projectId: ProjectId;
    readonly reportText: string;
  }) => Effect.Effect<void>;
}

export interface ProposeSwarmRequest {
  readonly parentThreadId: ThreadId;
  readonly projectId: ProjectId;
  readonly proposedBy: ProviderInstanceId;
  readonly title: string;
  readonly goal: string;
  readonly members: ReadonlyArray<WorkflowRoleSlot>;
}

export interface PostSwarmBoardRequest {
  readonly swarmId: string;
  readonly authorType: SwarmBoardMessageAuthorType;
  readonly authorId: string;
  readonly authorLabel: string;
  readonly text: string;
}

const MAX_FINISHED_SWARMS = 40;
const MAX_BOARD_MESSAGES = 250;
const MAX_AUTO_HOPS_WITHOUT_HUMAN = 24;

const encodeJson = (value: unknown, indent?: number): string => JSON.stringify(value, null, indent);

const decodeSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      proposals: Schema.Array(Schema.Unknown),
      swarms: Schema.Array(Schema.Unknown),
    }),
  ),
);

export interface SwarmStore {
  readonly load: Effect.Effect<SwarmSnapshot>;
  readonly save: (snapshot: SwarmSnapshot) => Effect.Effect<void>;
}

export class Swarms extends Context.Service<
  Swarms,
  {
    readonly changes: Stream.Stream<SwarmSnapshot>;
    readonly getSnapshot: () => Effect.Effect<SwarmSnapshot>;
    readonly getSwarm: (swarmId: string) => Effect.Effect<SwarmSession | undefined>;
    readonly findSwarmForCaller: (input: {
      readonly threadId: ThreadId;
      readonly swarmId?: string;
    }) => Effect.Effect<
      { readonly swarm: SwarmSession; readonly callerMember: SwarmMember | undefined },
      SwarmError
    >;
    readonly propose: (
      request: ProposeSwarmRequest,
    ) => Effect.Effect<{ readonly proposalId: string; readonly message: string }, SwarmError>;
    readonly respondProposal: (
      input: RespondSwarmProposalInput,
    ) => Effect.Effect<RespondSwarmProposalResult, SwarmError>;
    readonly start: (input: StartSwarmInput) => Effect.Effect<StartSwarmResult, SwarmError>;
    readonly postMessage: (
      input: PostSwarmMessageInput,
    ) => Effect.Effect<PostSwarmMessageResult, SwarmError>;
    readonly postBoardMessage: (
      request: PostSwarmBoardRequest,
    ) => Effect.Effect<PostSwarmMessageResult, SwarmError>;
    readonly stopMember: (input: StopSwarmMemberInput) => Effect.Effect<SwarmAckResult, SwarmError>;
    readonly stop: (input: StopSwarmInput) => Effect.Effect<SwarmAckResult, SwarmError>;
    readonly setRunner: (runner: SwarmRunner) => Effect.Effect<void>;
  }
>()("t3/swarms/Swarms") {}

const EMPTY_SNAPSHOT: SwarmSnapshot = {
  proposals: [],
  swarms: [],
};

const toIsoNow = DateTime.now.pipe(Effect.map(DateTime.formatIso));

const capSwarms = (swarms: ReadonlyArray<SwarmSession>): ReadonlyArray<SwarmSession> => {
  const active = swarms.filter((s) => s.status === "active");
  const finished = swarms.filter((s) => s.status !== "active").slice(-MAX_FINISHED_SWARMS);
  return [...active, ...finished];
};

const normalizeMemberRoles = (
  roles: ReadonlyArray<WorkflowRoleSlot>,
): ReadonlyArray<WorkflowRoleSlot> => {
  const taken = new Set<string>();
  return roles.map((role) => {
    const id = normalizeSwarmMemberId(role.id || role.label || "worker", taken);
    taken.add(id);
    return {
      ...role,
      id,
      maxConcurrency: 1,
    };
  });
};

export const makeWith = Effect.fn("Swarms.makeWith")(function* (store: SwarmStore | undefined) {
  const initialRaw = store === undefined ? EMPTY_SNAPSHOT : yield* store.load;
  const startupAt = yield* toIsoNow;
  const initial: SwarmSnapshot = {
    proposals: initialRaw.proposals,
    swarms: initialRaw.swarms.map((swarm) => ({
      ...swarm,
      members: swarm.members.map((m) =>
        m.status === "working" ? { ...m, status: "waiting" as const, updatedAt: startupAt } : m,
      ),
    })),
  };

  const state = yield* SubscriptionRef.make<SwarmSnapshot>(initial);
  const runnerRef = yield* Ref.make<SwarmRunner | undefined>(undefined);
  const saveLock = yield* Semaphore.make(1);
  const autoHops = new Map<string, number>();
  const waveReported = new Set<string>();

  const persist =
    store === undefined
      ? Effect.void
      : saveLock.withPermits(1)(
          SubscriptionRef.get(state).pipe(Effect.flatMap((snap) => store.save(snap))),
        );

  const updateSwarm = (
    swarmId: string,
    updater: (swarm: SwarmSession) => SwarmSession,
  ): Effect.Effect<SwarmSession | undefined> =>
    SubscriptionRef.modify(state, (current) => {
      const idx = current.swarms.findIndex((s) => s.id === swarmId);
      if (idx === -1) return [undefined, current] as const;
      const nextSwarm = updater(current.swarms[idx]!);
      const nextSwarms = [...current.swarms];
      nextSwarms[idx] = nextSwarm;
      return [nextSwarm, { ...current, swarms: capSwarms(nextSwarms) }] as const;
    }).pipe(Effect.tap(() => persist));

  const appendBoard = (
    swarm: SwarmSession,
    at: string,
    msg: {
      readonly authorType: SwarmBoardMessageAuthorType;
      readonly authorId: string;
      readonly authorLabel: string;
      readonly text: string;
    },
  ): { readonly swarm: SwarmSession; readonly entry: SwarmBoardMessage } => {
    const memberIds = swarm.members.map((m) => m.id);
    const mentions = parseSwarmMentions(msg.text, memberIds);
    const prevSeq = swarm.board.at(-1)?.seq ?? 0;
    const seq = PositiveInt.make(prevSeq + 1);
    const entry: SwarmBoardMessage = {
      seq,
      at,
      authorType: msg.authorType,
      authorId: msg.authorId,
      authorLabel: msg.authorLabel,
      text: msg.text,
      mentions,
    };
    const nextBoard = [...swarm.board, entry].slice(-MAX_BOARD_MESSAGES);
    return {
      swarm: {
        ...swarm,
        board: nextBoard,
        updatedAt: at,
      },
      entry,
    };
  };

  const resolveTargets = (swarm: SwarmSession, mentions: ReadonlyArray<string>): Array<string> => {
    if (mentions.includes("all")) {
      return swarm.members.filter((m) => m.status === "waiting").map((m) => m.id);
    }
    const targets: Array<string> = [];
    for (const mention of mentions) {
      const member = swarm.members.find((m) => m.id === mention && m.status === "waiting");
      if (member) targets.push(member.id);
    }
    return targets;
  };

  const runMemberTurnAndRoute: (
    swarmId: string,
    memberId: string,
    promptText: string,
    seqAnchor: number,
  ) => Effect.Effect<void> = Effect.fn("Swarms.runMemberTurnAndRoute")(
    function* (swarmId: string, memberId: string, promptText: string, seqAnchor: number) {
      const runner = yield* Ref.get(runnerRef);
      if (runner === undefined) return;
      const currentSnap = yield* SubscriptionRef.get(state);
      const currentSwarm = currentSnap.swarms.find((s) => s.id === swarmId);
      const currentMember = currentSwarm?.members.find((m) => m.id === memberId);
      if (!currentSwarm || currentSwarm.status !== "active" || !currentMember) return;

      const latestSeqAtStart = currentSwarm.board.at(-1)?.seq ?? seqAnchor;
      const startedAt = yield* toIsoNow;
      yield* updateSwarm(swarmId, (s) => ({
        ...s,
        updatedAt: startedAt,
        members: s.members.map((m) =>
          m.id === memberId
            ? { ...m, status: "working" as const, lastError: null, updatedAt: startedAt }
            : m,
        ),
      }));

      const turnResult = yield* runner
        .runMemberTurn({
          swarmId,
          projectId: currentSwarm.projectId,
          member: currentMember,
          text: promptText,
        })
        .pipe(
          Effect.catch((err) =>
            Effect.succeed<SwarmTurnResult>({
              text: "",
              ok: false,
              error: err.message,
            }),
          ),
        );

      const finishedAt = yield* toIsoNow;
      let postedSeq: number | null = null;
      let postedMentions: ReadonlyArray<string> = [];

      const afterTurnSwarm = yield* updateSwarm(swarmId, (s) => {
        const existingMember = s.members.find((m) => m.id === memberId);
        if (!existingMember || s.status !== "active") {
          return s;
        }
        const memberPostedDuringTurn = s.board.some(
          (msg) => msg.seq > latestSeqAtStart && msg.authorId === memberId,
        );
        let nextSwarm = s;
        if (!memberPostedDuringTurn && turnResult.ok && turnResult.text.trim() !== "") {
          const appended = appendBoard(s, finishedAt, {
            authorType: "member",
            authorId: memberId,
            authorLabel: existingMember.label,
            text: turnResult.text.trim(),
          });
          nextSwarm = appended.swarm;
          postedSeq = appended.entry.seq;
          postedMentions = appended.entry.mentions;
        }
        const nextStatus =
          existingMember.status === "stopped"
            ? ("stopped" as const)
            : turnResult.ok
              ? ("waiting" as const)
              : ("failed" as const);
        return {
          ...nextSwarm,
          updatedAt: finishedAt,
          members: nextSwarm.members.map((m) =>
            m.id === memberId
              ? {
                  ...m,
                  status: nextStatus,
                  seenSeq: NonNegativeInt.make(Math.max(m.seenSeq, latestSeqAtStart)),
                  lastError: turnResult.ok ? null : (turnResult.error ?? "Member turn failed."),
                  updatedAt: finishedAt,
                }
              : m,
          ),
        };
      });

      if (!afterTurnSwarm || afterTurnSwarm.status !== "active") return;

      const updatedSelf = afterTurnSwarm.members.find((m) => m.id === memberId);
      const pendingUnseenForSelf =
        updatedSelf?.status === "waiting"
          ? afterTurnSwarm.board.filter(
              (msg) =>
                msg.seq > updatedSelf.seenSeq &&
                msg.authorId !== memberId &&
                (msg.mentions.includes(memberId) || msg.mentions.includes("all")),
            )
          : [];

      // Wake mentioned teammates if auto-hop budget permits.
      const boardMentionsToWake =
        postedSeq !== null ? postedMentions.filter((id) => id !== memberId) : [];
      const mentionTargets = resolveTargets(afterTurnSwarm, boardMentionsToWake);
      const wakeQueue: Array<{
        readonly targetId: string;
        readonly prompt: string;
        readonly anchorSeq: number;
      }> = [];

      if (pendingUnseenForSelf.length > 0 && updatedSelf) {
        wakeQueue.push({
          targetId: memberId,
          prompt: formatSwarmWakeupPrompt(afterTurnSwarm, updatedSelf, pendingUnseenForSelf),
          anchorSeq: afterTurnSwarm.board.at(-1)?.seq ?? 0,
        });
      }

      for (const targetId of mentionTargets) {
        if (targetId === memberId) continue;
        const targetMember = afterTurnSwarm.members.find((m) => m.id === targetId);
        if (!targetMember) continue;
        const unseen = afterTurnSwarm.board.filter(
          (m) => m.seq > targetMember.seenSeq && m.authorId !== targetMember.id,
        );
        wakeQueue.push({
          targetId,
          prompt: formatSwarmWakeupPrompt(
            afterTurnSwarm,
            targetMember,
            unseen.length > 0 ? unseen : afterTurnSwarm.board.slice(-5),
          ),
          anchorSeq: afterTurnSwarm.board.at(-1)?.seq ?? 0,
        });
      }

      if (wakeQueue.length > 0) {
        const usedHops = (autoHops.get(swarmId) ?? 0) + wakeQueue.length;
        if (usedHops > MAX_AUTO_HOPS_WITHOUT_HUMAN) {
          const noteAt = yield* toIsoNow;
          yield* updateSwarm(
            swarmId,
            (s) =>
              appendBoard(s, noteAt, {
                authorType: "system",
                authorId: "system",
                authorLabel: "Swarm",
                text: `Paused automatic @mentions after ${MAX_AUTO_HOPS_WITHOUT_HUMAN} member hops; post on the board or @coordinator to continue.`,
              }).swarm,
          );
          yield* runner.wakeParent({
            parentThreadId: afterTurnSwarm.parentThreadId,
            projectId: afterTurnSwarm.projectId,
            reportText: formatSwarmReport(
              afterTurnSwarm,
              `Swarm auto-hop limit (${MAX_AUTO_HOPS_WITHOUT_HUMAN}) reached.`,
            ),
          });
          return;
        }
        autoHops.set(swarmId, usedHops);
        waveReported.delete(swarmId);
        for (const job of wakeQueue) {
          yield* Effect.forkDetach(
            runMemberTurnAndRoute(swarmId, job.targetId, job.prompt, job.anchorSeq),
          );
        }
        return;
      }

      // Wake parent coordinator if @coordinator was mentioned or the whole team settled.
      const mentionsCoordinator = postedSeq !== null && postedMentions.includes("coordinator");
      const anyStillWorking = afterTurnSwarm.members.some((m) => m.status === "working");
      if (mentionsCoordinator || (!anyStillWorking && !waveReported.has(swarmId))) {
        waveReported.add(swarmId);
        const note = mentionsCoordinator
          ? `@${memberId} mentioned @coordinator on the board.`
          : "All swarm members finished their current turns and are now waiting on the board.";
        yield* runner.wakeParent({
          parentThreadId: afterTurnSwarm.parentThreadId,
          projectId: afterTurnSwarm.projectId,
          reportText: formatSwarmReport(afterTurnSwarm, note),
        });
      }
    },
    (effect, swarmId, memberId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Swarms member turn error", { swarmId, memberId, cause }),
        ),
      ),
  );

  const launchSwarm = Effect.fn("Swarms.launchSwarm")(function* (input: {
    readonly parentThreadId: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly goal: string;
    readonly members: ReadonlyArray<WorkflowRoleSlot>;
  }) {
    const runner = yield* Ref.get(runnerRef);
    if (runner === undefined) {
      return yield* new SwarmError({ message: "Swarm runner is not ready yet." });
    }
    const normalizedRoles = normalizeMemberRoles(input.members);
    if (normalizedRoles.length === 0) {
      return yield* new SwarmError({ message: "Swarm requires at least one member." });
    }
    if (normalizedRoles.length > SWARM_MAX_MEMBERS) {
      return yield* new SwarmError({
        message: `Swarm allows at most ${SWARM_MAX_MEMBERS} members.`,
      });
    }

    const swarmId = `swarm-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const now = yield* toIsoNow;

    const createdMembers: Array<SwarmMember> = [];
    for (const role of normalizedRoles) {
      const created = yield* runner
        .createMemberThread({
          swarmId,
          projectId: input.projectId,
          title: `${input.title} · @${role.id}`,
          member: role,
        })
        .pipe(Effect.mapError((err) => new SwarmError({ message: err.message })));
      createdMembers.push({
        id: role.id,
        label: role.label,
        brief: role.purpose,
        providerInstanceId: role.providerInstanceId,
        model: role.model,
        options: role.options,
        workspace: role.workspace,
        worktreePath: created.worktreePath,
        branch: created.branch,
        threadId: created.threadId,
        status: "waiting",
        seenSeq: NonNegativeInt.make(0),
        lastError: null,
        updatedAt: now,
      });
    }

    const rosterSummary = createdMembers
      .map((m) => `@${m.id} (${m.label})${m.brief ? `: ${m.brief}` : ""}`)
      .join("\n");
    const initialMsg: SwarmBoardMessage = {
      seq: PositiveInt.make(1),
      at: now,
      authorType: "coordinator",
      authorId: "coordinator",
      authorLabel: "Coordinator",
      text: `${input.goal ? `${input.goal}\n\n` : ""}Team launched:\n${rosterSummary}`,
      mentions: createdMembers.map((m) => m.id),
    };

    const swarm: SwarmSession = {
      id: swarmId,
      parentThreadId: input.parentThreadId,
      projectId: input.projectId,
      title: input.title.trim(),
      goal: input.goal.trim(),
      status: "active",
      members: createdMembers.map((m) => ({ ...m, status: "working" as const })),
      board: [initialMsg],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      swarms: capSwarms([...current.swarms, swarm]),
    }));
    yield* persist;
    autoHops.set(swarmId, 0);
    waveReported.delete(swarmId);

    for (const member of swarm.members) {
      const prompt = formatSwarmKickoffPrompt(swarm, member);
      yield* Effect.forkDetach(runMemberTurnAndRoute(swarmId, member.id, prompt, initialMsg.seq));
    }

    return swarmId;
  });

  const propose = Effect.fn("Swarms.propose")(function* (request: ProposeSwarmRequest) {
    const normalized = normalizeMemberRoles(request.members);
    if (normalized.length === 0) {
      return yield* new SwarmError({ message: "Swarm proposal requires at least one member." });
    }
    if (normalized.length > SWARM_MAX_MEMBERS) {
      return yield* new SwarmError({
        message: `Swarm allows at most ${SWARM_MAX_MEMBERS} members.`,
      });
    }
    const proposalId = `swprop-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const at = yield* toIsoNow;
    const proposal: SwarmProposal = {
      id: proposalId,
      parentThreadId: request.parentThreadId,
      projectId: request.projectId,
      proposedBy: request.proposedBy,
      createdAt: at,
      title: request.title.trim(),
      goal: request.goal.trim(),
      members: normalized,
    };
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      proposals: [
        ...current.proposals.filter(
          (p) => p.parentThreadId !== request.parentThreadId || p.title !== proposal.title,
        ),
        proposal,
      ],
    }));
    yield* persist;
    return {
      proposalId,
      message: `Swarm team card "${proposal.title}" (${normalized.length} members) is waiting for user review above the composer.`,
    };
  });

  const respondProposal = Effect.fn("Swarms.respondProposal")(function* (
    input: RespondSwarmProposalInput,
  ) {
    const snap = yield* SubscriptionRef.get(state);
    const proposal = snap.proposals.find((p) => p.id === input.proposalId);
    if (proposal === undefined) {
      return yield* new SwarmError({
        message: `Swarm proposal "${input.proposalId}" was not found.`,
      });
    }
    if (input.decision === "decline") {
      yield* SubscriptionRef.update(state, (current) => ({
        ...current,
        proposals: current.proposals.filter((p) => p.id !== input.proposalId),
      }));
      yield* persist;
      return { swarmId: null } satisfies RespondSwarmProposalResult;
    }

    const editedMembers = input.members ?? proposal.members;
    const swarmId = yield* launchSwarm({
      parentThreadId: proposal.parentThreadId,
      projectId: proposal.projectId,
      title: input.title ?? proposal.title,
      goal: input.goal ?? proposal.goal,
      members: editedMembers,
    });
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      proposals: current.proposals.filter((p) => p.id !== input.proposalId),
    }));
    yield* persist;
    return { swarmId } satisfies RespondSwarmProposalResult;
  });

  const postBoardMessage = Effect.fn("Swarms.postBoardMessage")(function* (
    request: PostSwarmBoardRequest,
  ) {
    const snap = yield* SubscriptionRef.get(state);
    const existing = snap.swarms.find((s) => s.id === request.swarmId);
    if (existing === undefined) {
      return yield* new SwarmError({ message: `Swarm "${request.swarmId}" was not found.` });
    }
    if (existing.status !== "active") {
      return yield* new SwarmError({ message: `Swarm "${request.swarmId}" is already closed.` });
    }
    const text = request.text.trim();
    if (text === "") {
      return yield* new SwarmError({ message: "Message cannot be empty." });
    }

    const at = yield* toIsoNow;
    let postedEntry: SwarmBoardMessage | undefined;
    const updated = yield* updateSwarm(request.swarmId, (s) => {
      const appended = appendBoard(s, at, {
        authorType: request.authorType,
        authorId: request.authorId,
        authorLabel: request.authorLabel,
        text,
      });
      postedEntry = appended.entry;
      return appended.swarm;
    });
    if (!updated || !postedEntry) {
      return yield* new SwarmError({ message: `Swarm "${request.swarmId}" disappeared.` });
    }

    if (request.authorType === "user" || request.authorType === "coordinator") {
      autoHops.set(request.swarmId, 0);
    }

    const runner = yield* Ref.get(runnerRef);
    const targets = resolveTargets(
      updated,
      postedEntry.mentions.filter((id) => id !== request.authorId),
    );
    if (targets.length > 0 && runner !== undefined) {
      let allowWake = true;
      if (request.authorType === "member") {
        const usedHops = (autoHops.get(request.swarmId) ?? 0) + targets.length;
        if (usedHops > MAX_AUTO_HOPS_WITHOUT_HUMAN) {
          allowWake = false;
        } else {
          autoHops.set(request.swarmId, usedHops);
        }
      }
      if (allowWake) {
        waveReported.delete(request.swarmId);
        for (const targetId of targets) {
          const targetMember = updated.members.find((m) => m.id === targetId);
          if (!targetMember) continue;
          const unseen = updated.board.filter(
            (m) => m.seq > targetMember.seenSeq && m.authorId !== targetMember.id,
          );
          const wakeupPrompt = formatSwarmWakeupPrompt(
            updated,
            targetMember,
            unseen.length > 0 ? unseen : [postedEntry],
          );
          yield* Effect.forkDetach(
            runMemberTurnAndRoute(request.swarmId, targetId, wakeupPrompt, postedEntry.seq),
          );
        }
      }
    }

    if (
      postedEntry.mentions.includes("coordinator") &&
      request.authorType !== "coordinator" &&
      runner !== undefined
    ) {
      waveReported.add(request.swarmId);
      yield* runner.wakeParent({
        parentThreadId: updated.parentThreadId,
        projectId: updated.projectId,
        reportText: formatSwarmReport(
          updated,
          `${request.authorLabel} mentioned @coordinator on the board.`,
        ),
      });
    }

    return { seq: postedEntry.seq } satisfies PostSwarmMessageResult;
  });

  const stopMember = Effect.fn("Swarms.stopMember")(function* (input: StopSwarmMemberInput) {
    const snap = yield* SubscriptionRef.get(state);
    const swarm = snap.swarms.find((s) => s.id === input.swarmId);
    const member = swarm?.members.find((m) => m.id === input.memberId);
    if (!swarm || !member) {
      return yield* new SwarmError({
        message: `Member "${input.memberId}" in swarm "${input.swarmId}" was not found.`,
      });
    }
    const runner = yield* Ref.get(runnerRef);
    if (runner !== undefined && member.status === "working") {
      yield* runner.stopThread(member.threadId);
    }
    const at = yield* toIsoNow;
    yield* updateSwarm(input.swarmId, (s) => {
      const withNote = appendBoard(s, at, {
        authorType: "system",
        authorId: "system",
        authorLabel: "Swarm",
        text: `Stopped @${member.id} (${member.label}).`,
      }).swarm;
      return {
        ...withNote,
        members: withNote.members.map((m) =>
          m.id === input.memberId ? { ...m, status: "stopped" as const, updatedAt: at } : m,
        ),
      };
    });
    return { ok: true } satisfies SwarmAckResult;
  });

  const stop = Effect.fn("Swarms.stop")(function* (input: StopSwarmInput) {
    const snap = yield* SubscriptionRef.get(state);
    const swarm = snap.swarms.find((s) => s.id === input.swarmId);
    if (!swarm) {
      return yield* new SwarmError({ message: `Swarm "${input.swarmId}" was not found.` });
    }
    const runner = yield* Ref.get(runnerRef);
    if (runner !== undefined) {
      for (const m of swarm.members) {
        if (m.status === "working") {
          yield* runner.stopThread(m.threadId);
        }
      }
    }
    const at = yield* toIsoNow;
    const summaryText = input.summary?.trim() ?? "";
    const finalStatus = summaryText !== "" ? ("completed" as const) : ("stopped" as const);
    const finalSwarm = yield* updateSwarm(input.swarmId, (s) => {
      const appended = appendBoard(s, at, {
        authorType: summaryText !== "" ? "coordinator" : "system",
        authorId: summaryText !== "" ? "coordinator" : "system",
        authorLabel: summaryText !== "" ? "Coordinator" : "Swarm",
        text: summaryText !== "" ? summaryText : "Swarm stopped by user.",
      }).swarm;
      return {
        ...appended,
        status: finalStatus,
        completedAt: at,
        updatedAt: at,
        members: appended.members.map((m) =>
          m.status === "working" ? { ...m, status: "stopped" as const, updatedAt: at } : m,
        ),
      };
    });
    if (finalSwarm && runner !== undefined && summaryText === "") {
      yield* runner.wakeParent({
        parentThreadId: finalSwarm.parentThreadId,
        projectId: finalSwarm.projectId,
        reportText: formatSwarmReport(finalSwarm, "Swarm stopped by user."),
      });
    }
    return { ok: true } satisfies SwarmAckResult;
  });

  const findSwarmForCaller = Effect.fn("Swarms.findSwarmForCaller")(function* (input: {
    readonly threadId: ThreadId;
    readonly swarmId?: string;
  }) {
    const snap = yield* SubscriptionRef.get(state);
    const swarm =
      input.swarmId !== undefined
        ? snap.swarms.find((s) => s.id === input.swarmId)
        : (snap.swarms.findLast(
            (s) =>
              s.status === "active" &&
              (s.parentThreadId === input.threadId ||
                s.members.some((m) => m.threadId === input.threadId)),
          ) ??
          snap.swarms.findLast(
            (s) =>
              s.parentThreadId === input.threadId ||
              s.members.some((m) => m.threadId === input.threadId),
          ));
    if (swarm === undefined) {
      return yield* new SwarmError({
        message: input.swarmId
          ? `Swarm "${input.swarmId}" was not found.`
          : "No swarm found for this session.",
      });
    }
    const callerMember = swarm.members.find((m) => m.threadId === input.threadId);
    return { swarm, callerMember };
  });

  return Swarms.of({
    changes: SubscriptionRef.changes(state),
    getSnapshot: Effect.fn("Swarms.getSnapshot")(function* () {
      return yield* SubscriptionRef.get(state);
    }),
    getSwarm: Effect.fn("Swarms.getSwarm")(function* (swarmId: string) {
      return (yield* SubscriptionRef.get(state)).swarms.find((s) => s.id === swarmId);
    }),
    findSwarmForCaller,
    propose,
    respondProposal,
    start: Effect.fn("Swarms.start")(function* (input: StartSwarmInput) {
      const swarmId = yield* launchSwarm({
        parentThreadId: input.parentThreadId,
        projectId: input.projectId,
        title: input.title,
        goal: input.goal,
        members: input.members,
      });
      return { swarmId } satisfies StartSwarmResult;
    }),
    postMessage: Effect.fn("Swarms.postMessage")(function* (input: PostSwarmMessageInput) {
      return yield* postBoardMessage({
        swarmId: input.swarmId,
        authorType: "user",
        authorId: "user",
        authorLabel: "You",
        text: input.text,
      });
    }),
    postBoardMessage,
    stopMember,
    stop,
    setRunner: Effect.fn("Swarms.setRunner")(function* (runner: SwarmRunner) {
      yield* Ref.set(runnerRef, runner);
    }),
  });
});

export const make = makeWith(undefined);

export const fileStore = Effect.fn("Swarms.fileStore")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(stateDir, "swarms.json");

  const load = fs.readFileString(file).pipe(
    Effect.flatMap((text) => decodeSnapshot(text)),
    Effect.map((raw) => raw as unknown as SwarmSnapshot),
    Effect.catch((error) =>
      PlatformError.isPlatformError(error) && error.reason._tag === "NotFound"
        ? Effect.succeed(EMPTY_SNAPSHOT)
        : Effect.logWarning("Could not read swarms state", error).pipe(Effect.as(EMPTY_SNAPSHOT)),
    ),
  );

  const save = Effect.fn("Swarms.save")(
    function* (snapshot: SwarmSnapshot) {
      const text = encodeJson(snapshot, 2);
      const temp = `${file}.tmp-${NodeCrypto.randomUUID()}`;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(temp, text);
      yield* fs.rename(temp, file);
    },
    Effect.catch((error) => Effect.logWarning("Could not save swarms state", error)),
  );

  return { load, save } satisfies SwarmStore;
});

export const layer = Layer.effect(
  Swarms,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* makeWith(yield* fileStore(config.stateDir));
  }),
);
