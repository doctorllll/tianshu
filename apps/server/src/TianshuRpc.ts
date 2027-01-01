import { projectNativeOperation } from "./operationTargets.ts";
import { HerdrError, type TianshuRpc, WS_METHODS } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import * as SubSessionProposals from "./mcp/SubSessionProposals.ts";
import * as OrchestrationLoops from "./orchestration-loops/OrchestrationLoops.ts";
import * as CollabRooms from "./collab-rooms/CollabRooms.ts";
import * as DynamicWorkflows from "./dynamic-workflows/DynamicWorkflows.ts";
import * as Swarms from "./swarms/Swarms.ts";
import * as VibeLearning from "./vibe-learning/VibeLearning.ts";
import { makeVibeLearningRunner } from "./vibe-learning/runner.ts";
import {
  executorPreflight,
  readAntigravityConfig,
} from "./orchestration-loops/executorPreflight.ts";
import * as DailyNotes from "./dailyNotes/DailyNotes.ts";
import * as Herdr from "./herdr/Herdr.ts";
import * as ThreadPlans from "./plans/ThreadPlans.ts";

// Share the server's instances with MCP and every socket, including when built without MCP.
const services = Effect.gen(function* () {
  const subSessionProposals =
    Option.getOrUndefined(yield* Effect.serviceOption(SubSessionProposals.SubSessionProposals)) ??
    (yield* SubSessionProposals.make);
  const orchestrationLoops =
    Option.getOrUndefined(yield* Effect.serviceOption(OrchestrationLoops.OrchestrationLoops)) ??
    (yield* OrchestrationLoops.make);
  const collabRooms =
    Option.getOrUndefined(yield* Effect.serviceOption(CollabRooms.CollabRooms)) ??
    (yield* CollabRooms.make);
  const dynamicWorkflows =
    Option.getOrUndefined(yield* Effect.serviceOption(DynamicWorkflows.DynamicWorkflows)) ??
    (yield* DynamicWorkflows.make);
  const swarms =
    Option.getOrUndefined(yield* Effect.serviceOption(Swarms.Swarms)) ?? (yield* Swarms.make);
  const vibeLearning =
    Option.getOrUndefined(yield* Effect.serviceOption(VibeLearning.VibeLearning)) ??
    (yield* VibeLearning.make);
  const threadPlans =
    Option.getOrUndefined(yield* Effect.serviceOption(ThreadPlans.ThreadPlans)) ??
    ThreadPlans.unavailable;
  const dailyNotes =
    Option.getOrUndefined(yield* Effect.serviceOption(DailyNotes.DailyNotes)) ??
    DailyNotes.unavailable;
  const herdr =
    Option.getOrUndefined(yield* Effect.serviceOption(Herdr.Herdr)) ?? Herdr.unavailable;
  return {
    subSessionProposals,
    orchestrationLoops,
    collabRooms,
    dynamicWorkflows,
    swarms,
    vibeLearning,
    threadPlans,
    dailyNotes,
    herdr,
  };
});

export const sharedLayer = Effect.map(
  services,
  ({
    subSessionProposals,
    orchestrationLoops,
    collabRooms,
    dynamicWorkflows,
    swarms,
    vibeLearning,
    threadPlans,
    dailyNotes,
    herdr,
  }) =>
    Layer.mergeAll(
      Layer.succeed(SubSessionProposals.SubSessionProposals, subSessionProposals),
      Layer.succeed(ThreadPlans.ThreadPlans, threadPlans),
      Layer.succeed(DailyNotes.DailyNotes, dailyNotes),
      Layer.succeed(Herdr.Herdr, herdr),
      Layer.succeed(OrchestrationLoops.OrchestrationLoops, orchestrationLoops),
      Layer.succeed(CollabRooms.CollabRooms, collabRooms),
      Layer.succeed(DynamicWorkflows.DynamicWorkflows, dynamicWorkflows),
      Layer.succeed(Swarms.Swarms, swarms),
      Layer.succeed(VibeLearning.VibeLearning, vibeLearning),
    ),
);

export const makeHandlers = Effect.fn("TianshuRpc.makeHandlers")(function* (
  allowsOperation: (text: string) => boolean = () => false,
) {
  const {
    subSessionProposals,
    orchestrationLoops,
    collabRooms,
    dynamicWorkflows,
    swarms,
    vibeLearning,
    threadPlans,
    dailyNotes,
    herdr,
  } = yield* services;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  yield* vibeLearning.setRunner(yield* makeVibeLearningRunner());
  // Antigravity's settings file, read only to warn before its executor starts.
  const loopFileSystem = yield* FileSystem.FileSystem;
  const loopPath = yield* Path.Path;
  const antigravityConfig = Effect.gen(function* () {
    const home = yield* HostProcess.HomeDirectory;
    // The environment variable only lets a test point at another file.
    const configured = yield* Config.String("TIANSHU_ANTIGRAVITY_CONFIG").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    return yield* readAntigravityConfig(
      loopFileSystem,
      configured !== "" ? configured : loopPath.join(home, ".gemini", "config", "config.json"),
    );
  });
  return {
    [WS_METHODS.subscribeSubSessionProposals]: (_input) => subSessionProposals.changes,
    [WS_METHODS.respondSubSessionProposal]: (input) => subSessionProposals.respond(input),
    [WS_METHODS.subscribeDynamicWorkflows]: (_input) => dynamicWorkflows.changes,
    [WS_METHODS.respondWorkflowProposal]: (input) => dynamicWorkflows.respondProposal(input),
    [WS_METHODS.startDynamicWorkflow]: (input) => dynamicWorkflows.start(input),
    [WS_METHODS.stopDynamicWorkflow]: (input) => dynamicWorkflows.stop(input),
    [WS_METHODS.saveDynamicWorkflow]: (input) => dynamicWorkflows.saveWorkflow(input),
    [WS_METHODS.deleteDynamicWorkflow]: (input) => dynamicWorkflows.deleteWorkflow(input),
    [WS_METHODS.subscribeSwarms]: (_input) => swarms.changes,
    [WS_METHODS.respondSwarmProposal]: (input) => swarms.respondProposal(input),
    [WS_METHODS.startSwarm]: (input) => swarms.start(input),
    [WS_METHODS.postSwarmMessage]: swarms.postMessage,
    [WS_METHODS.stopSwarmMember]: (input) => swarms.stopMember(input),
    [WS_METHODS.stopSwarm]: (input) => swarms.stop(input),
    [WS_METHODS.subscribeOrchestrationLoops]: (_input) => orchestrationLoops.changes,
    [WS_METHODS.startOrchestrationLoop]: (input) => orchestrationLoops.start(input),
    [WS_METHODS.confirmOrchestrationLoop]: (input) =>
      orchestrationLoops.confirm(input.threadId).pipe(Effect.as({})),
    [WS_METHODS.stopOrchestrationLoop]: (input) =>
      orchestrationLoops.stop(input.threadId).pipe(Effect.as({})),
    [WS_METHODS.steerOrchestrationLoop]: (input) =>
      orchestrationLoops.steer(input).pipe(Effect.as({})),
    [WS_METHODS.subscribeCollabRooms]: (_input) => collabRooms.changes,
    [WS_METHODS.createCollabRoom]: (input) => collabRooms.create(input),
    [WS_METHODS.postCollabRoomMessage]: (input) => collabRooms.post(input).pipe(Effect.as({})),
    [WS_METHODS.updateCollabRoom]: (input) => collabRooms.update(input).pipe(Effect.as({})),
    [WS_METHODS.stopCollabRoom]: (input) => collabRooms.stop(input.roomId).pipe(Effect.as({})),
    [WS_METHODS.removeCollabRoom]: (input) => collabRooms.remove(input.roomId).pipe(Effect.as({})),
    [WS_METHODS.subscribeVibeLearning]: (_input) => vibeLearning.changes,
    [WS_METHODS.startVibeLearning]: (input) => vibeLearning.start(input),
    [WS_METHODS.askVibeLearning]: (input) => vibeLearning.ask(input),
    [WS_METHODS.stopVibeLearning]: (input) =>
      vibeLearning.stop(input.sessionId).pipe(Effect.as({})),
    [WS_METHODS.toggleVibeLearningKept]: (input) =>
      vibeLearning.toggleKept(input).pipe(Effect.as({})),
    [WS_METHODS.removeVibeLearningSession]: (input) =>
      vibeLearning.remove(input.sessionId).pipe(Effect.as({})),
    [WS_METHODS.saveVibeLearningConcept]: (input) => vibeLearning.saveConcept(input),
    [WS_METHODS.updateVibeLearningConcept]: (input) =>
      vibeLearning.updateConcept(input).pipe(Effect.as({})),
    [WS_METHODS.removeVibeLearningConcept]: (input) =>
      vibeLearning.removeConcept(input.nodeId).pipe(Effect.as({})),
    [WS_METHODS.upsertVibeLearningEdge]: (input) => vibeLearning.upsertEdge(input),
    [WS_METHODS.removeVibeLearningEdge]: (input) =>
      vibeLearning.removeEdge(input.edgeId).pipe(Effect.as({})),
    [WS_METHODS.synthesizeVibeLearningDomain]: (input) => vibeLearning.synthesizeDomain(input),
    [WS_METHODS.extractVibeLearningHistory]: (_input) => vibeLearning.extractHistory,
    [WS_METHODS.syncVibeLearningMarkdown]: (input) => vibeLearning.syncMarkdown(input),
    [WS_METHODS.getWikiMemoryOverview]: (input) => vibeLearning.wikiOverview(input),
    [WS_METHODS.readWikiMemoryNote]: (input) => vibeLearning.wikiRead(input),
    [WS_METHODS.commitWikiMemory]: (input) => vibeLearning.wikiCommit(input),
    [WS_METHODS.preflightOrchestrationLoop]: Effect.fn("ws.preflightOrchestrationLoop")(
      function* (input) {
        const loop = yield* orchestrationLoops.activeFor(input.threadId);
        if (loop === undefined) return { findings: [] };
        const providers = yield* providerRegistry.getProviders;
        return {
          findings: yield* executorPreflight({
            loop,
            providers,
            readAntigravityConfig: antigravityConfig,
          }),
        };
      },
    ),
    [WS_METHODS.subscribeThreadPlan]: (input) => threadPlans.changes(input.threadId),
    [WS_METHODS.writeThreadPlan]: (input) => threadPlans.write({ ...input, updatedBy: "user" }),
    [WS_METHODS.dailyNotesList]: () => dailyNotes.list,
    [WS_METHODS.herdrSnapshot]: (input) => herdr.snapshot(input),
    [WS_METHODS.herdrControl]: (input) => {
      const action = input.action;
      if (action.kind !== "send" && action.kind !== "delegate") return herdr.control(input);
      const projection = projectNativeOperation(
        action.text,
        action.kind === "send" && action.from === null,
        allowsOperation,
      );
      if (projection.reason) return Effect.fail(new HerdrError({ reason: projection.reason }));
      return herdr.control({ ...input, action: { ...action, text: projection.text } });
    },
    [WS_METHODS.dailyNotesGet]: (input) => dailyNotes.get(input.date),
    [WS_METHODS.dailyNotesSave]: (input) => dailyNotes.save(input),
  } satisfies RpcGroup.HandlersFrom<TianshuRpc>;
});
