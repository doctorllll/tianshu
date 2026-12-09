/**
 * Contracts for Vibe Learning: interactive visual explanations (SVG whiteboards, step-by-step
 * diagrams, comparisons, code annotations, formulas, follow-ups, Feynman teach-back, and saved
 * mental models) triggered from assistant responses in threads or collaboration rooms.
 */
import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

export const VibeLearningSourceKind = Schema.Literals(["thread", "room"]);
export type VibeLearningSourceKind = typeof VibeLearningSourceKind.Type;

export const VibeLearningQaMode = Schema.Literals(["explain", "followup", "retell"]);
export type VibeLearningQaMode = typeof VibeLearningQaMode.Type;

export const VibeLearningQaStatus = Schema.Literals(["streaming", "completed", "error", "stopped"]);
export type VibeLearningQaStatus = typeof VibeLearningQaStatus.Type;

export const VibeLearningMastery = Schema.Literals(["introduced", "understood", "mastered"]);
export type VibeLearningMastery = typeof VibeLearningMastery.Type;

export const VibeLearningRelationKind = Schema.Literals([
  "prerequisite",
  "extends",
  "contrast",
  "related",
]);
export type VibeLearningRelationKind = typeof VibeLearningRelationKind.Type;

export const VibeLearningKnowledgeSource = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  qaId: Schema.optional(Schema.NullOr(Schema.String)),
  sourceKind: VibeLearningSourceKind,
  sourceId: TrimmedNonEmptyString,
  sourceTitle: Schema.String,
  projectCwd: Schema.optional(Schema.NullOr(Schema.String)),
  addedAt: Schema.String,
});
export type VibeLearningKnowledgeSource = typeof VibeLearningKnowledgeSource.Type;

export const VibeLearningKnowledgeLinkHint = Schema.Struct({
  targetNodeId: Schema.optional(Schema.NullOr(Schema.String)),
  targetTitle: Schema.String,
  kind: VibeLearningRelationKind,
  reason: Schema.String,
});
export type VibeLearningKnowledgeLinkHint = typeof VibeLearningKnowledgeLinkHint.Type;

export const VibeLearningKnowledgeDraft = Schema.Struct({
  title: Schema.String,
  aliases: Schema.Array(Schema.String),
  domain: Schema.String,
  summary: Schema.String,
  keyPoints: Schema.Array(Schema.String),
  pitfalls: Schema.Array(Schema.String),
  mergeIntoNodeId: Schema.optional(Schema.NullOr(Schema.String)),
  suggestedLinks: Schema.Array(VibeLearningKnowledgeLinkHint),
  retellPassed: Schema.optional(Schema.NullOr(Schema.Boolean)),
  savedNodeId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type VibeLearningKnowledgeDraft = typeof VibeLearningKnowledgeDraft.Type;

export const VibeLearningKnowledgeEdge = Schema.Struct({
  id: TrimmedNonEmptyString,
  fromId: TrimmedNonEmptyString,
  toId: TrimmedNonEmptyString,
  kind: VibeLearningRelationKind,
  reason: Schema.String,
  createdAt: Schema.String,
});
export type VibeLearningKnowledgeEdge = typeof VibeLearningKnowledgeEdge.Type;

export const VibeLearningTextBlock = Schema.Struct({
  t: Schema.Literal("text"),
  md: Schema.String,
});
export type VibeLearningTextBlock = typeof VibeLearningTextBlock.Type;

export const VibeLearningDrawBlock = Schema.Struct({
  t: Schema.Literal("view"),
  kind: Schema.Literal("draw"),
  title: Schema.optional(Schema.String),
  alt: Schema.optional(Schema.String),
  svg: Schema.String,
  keptAt: Schema.optional(Schema.NullOr(Schema.String)),
});
export type VibeLearningDrawBlock = typeof VibeLearningDrawBlock.Type;

export const VibeLearningStepItem = Schema.Struct({
  say: Schema.optional(Schema.String),
  md: Schema.optional(Schema.String),
  svg: Schema.optional(Schema.String),
});
export type VibeLearningStepItem = typeof VibeLearningStepItem.Type;

export const VibeLearningStepsBlock = Schema.Struct({
  t: Schema.Literal("view"),
  kind: Schema.Literal("steps"),
  title: Schema.optional(Schema.String),
  alt: Schema.optional(Schema.String),
  steps: Schema.Array(VibeLearningStepItem),
  svg: Schema.optional(Schema.String),
  keptAt: Schema.optional(Schema.NullOr(Schema.String)),
});
export type VibeLearningStepsBlock = typeof VibeLearningStepsBlock.Type;

export const VibeLearningCompareItem = Schema.Struct({
  name: Schema.String,
});

export const VibeLearningCompareRow = Schema.Struct({
  aspect: Schema.String,
  values: Schema.Array(Schema.String),
});

export const VibeLearningCompareBlock = Schema.Struct({
  t: Schema.Literal("view"),
  kind: Schema.Literal("compare"),
  title: Schema.optional(Schema.String),
  alt: Schema.optional(Schema.String),
  items: Schema.Array(VibeLearningCompareItem),
  rows: Schema.Array(VibeLearningCompareRow),
  bottom: Schema.optional(Schema.String),
});
export type VibeLearningCompareBlock = typeof VibeLearningCompareBlock.Type;

export const VibeLearningInstanceMark = Schema.Struct({
  line: Schema.Int,
  note: Schema.String,
});

export const VibeLearningInstanceRow = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
});

export const VibeLearningInstanceBlock = Schema.Struct({
  t: Schema.Literal("view"),
  kind: Schema.Literal("instance"),
  title: Schema.optional(Schema.String),
  alt: Schema.optional(Schema.String),
  lang: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  marks: Schema.optional(Schema.Array(VibeLearningInstanceMark)),
  rows: Schema.optional(Schema.Array(VibeLearningInstanceRow)),
});
export type VibeLearningInstanceBlock = typeof VibeLearningInstanceBlock.Type;

export const VibeLearningFormulaPart = Schema.Struct({
  sym: Schema.String,
  means: Schema.String,
});

export const VibeLearningFormulaBlock = Schema.Struct({
  t: Schema.Literal("view"),
  kind: Schema.Literal("formula"),
  title: Schema.optional(Schema.String),
  alt: Schema.optional(Schema.String),
  tex: Schema.String,
  parts: Schema.optional(Schema.Array(VibeLearningFormulaPart)),
  read: Schema.optional(Schema.String),
});
export type VibeLearningFormulaBlock = typeof VibeLearningFormulaBlock.Type;

export const VibeLearningBlock = Schema.Union([
  VibeLearningTextBlock,
  VibeLearningDrawBlock,
  VibeLearningStepsBlock,
  VibeLearningCompareBlock,
  VibeLearningInstanceBlock,
  VibeLearningFormulaBlock,
]);
export type VibeLearningBlock = typeof VibeLearningBlock.Type;

export const VibeLearningQa = Schema.Struct({
  id: TrimmedNonEmptyString,
  at: Schema.String,
  question: Schema.String,
  mode: VibeLearningQaMode,
  anchorText: Schema.optional(Schema.NullOr(Schema.String)),
  retellOfQaId: Schema.optional(Schema.NullOr(Schema.String)),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  blocks: Schema.Array(VibeLearningBlock),
  rawText: Schema.optional(Schema.String),
  status: VibeLearningQaStatus,
  error: Schema.optional(Schema.NullOr(Schema.String)),
  knowledgeDraft: Schema.optional(Schema.NullOr(VibeLearningKnowledgeDraft)),
});
export type VibeLearningQa = typeof VibeLearningQa.Type;

export const VibeLearningKnowledgeNode = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  aliases: Schema.Array(Schema.String),
  domain: Schema.String,
  summary: Schema.String,
  keyPoints: Schema.Array(Schema.String),
  pitfalls: Schema.Array(Schema.String),
  mastery: VibeLearningMastery,
  featuredBlock: Schema.optional(Schema.NullOr(VibeLearningBlock)),
  sources: Schema.Array(VibeLearningKnowledgeSource),
  reviewCount: NonNegativeInt,
  lastReviewedAt: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type VibeLearningKnowledgeNode = typeof VibeLearningKnowledgeNode.Type;

export const VibeLearningDomainGap = Schema.Struct({
  title: Schema.String,
  reason: Schema.String,
  prerequisiteOf: Schema.optional(Schema.NullOr(Schema.String)),
});
export type VibeLearningDomainGap = typeof VibeLearningDomainGap.Type;

export const VibeLearningDomainSynthesis = Schema.Struct({
  id: TrimmedNonEmptyString,
  domain: Schema.String,
  summary: Schema.String,
  learningPath: Schema.Array(Schema.String),
  gaps: Schema.Array(VibeLearningDomainGap),
  blocks: Schema.Array(VibeLearningBlock),
  nodeIds: Schema.Array(Schema.String),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  status: VibeLearningQaStatus,
  error: Schema.optional(Schema.NullOr(Schema.String)),
  updatedAt: Schema.String,
});
export type VibeLearningDomainSynthesis = typeof VibeLearningDomainSynthesis.Type;

export const VibeLearningSession = Schema.Struct({
  id: TrimmedNonEmptyString,
  sourceKind: VibeLearningSourceKind,
  sourceId: TrimmedNonEmptyString,
  sourceMessageId: Schema.optional(Schema.NullOr(Schema.String)),
  sourceTitle: Schema.String,
  selectedText: Schema.String,
  surroundingContext: Schema.String,
  title: Schema.String,
  qas: Schema.Array(VibeLearningQa),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type VibeLearningSession = typeof VibeLearningSession.Type;

export const VibeLearningSnapshot = Schema.Struct({
  sessions: Schema.Array(VibeLearningSession),
  nodes: Schema.optional(Schema.Array(VibeLearningKnowledgeNode)),
  edges: Schema.optional(Schema.Array(VibeLearningKnowledgeEdge)),
  syntheses: Schema.optional(Schema.Array(VibeLearningDomainSynthesis)),
});
export type VibeLearningSnapshot = typeof VibeLearningSnapshot.Type;

export const StartVibeLearningInput = Schema.Struct({
  sourceKind: VibeLearningSourceKind,
  sourceId: TrimmedNonEmptyString,
  sourceMessageId: Schema.optional(Schema.NullOr(Schema.String)),
  sourceTitle: Schema.String,
  selectedText: TrimmedNonEmptyString,
  surroundingContext: Schema.String,
  question: Schema.optional(Schema.String),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
});
export type StartVibeLearningInput = typeof StartVibeLearningInput.Type;

export const StartVibeLearningResult = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  qaId: TrimmedNonEmptyString,
});
export type StartVibeLearningResult = typeof StartVibeLearningResult.Type;

export const AskVibeLearningInput = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  question: TrimmedNonEmptyString,
  mode: Schema.Literals(["followup", "retell"]),
  anchorText: Schema.optional(Schema.NullOr(Schema.String)),
  retellOfQaId: Schema.optional(Schema.NullOr(Schema.String)),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
});
export type AskVibeLearningInput = typeof AskVibeLearningInput.Type;

export const AskVibeLearningResult = Schema.Struct({
  qaId: TrimmedNonEmptyString,
});
export type AskVibeLearningResult = typeof AskVibeLearningResult.Type;

export const VibeLearningSessionIdInput = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
});
export type VibeLearningSessionIdInput = typeof VibeLearningSessionIdInput.Type;

export const ToggleVibeLearningKeptInput = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  qaId: TrimmedNonEmptyString,
  blockIndex: NonNegativeInt,
  kept: Schema.Boolean,
});
export type ToggleVibeLearningKeptInput = typeof ToggleVibeLearningKeptInput.Type;

export const VibeLearningAckResult = Schema.Struct({});
export type VibeLearningAckResult = typeof VibeLearningAckResult.Type;

export const SaveVibeLearningConceptInput = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  qaId: TrimmedNonEmptyString,
  mergeIntoNodeId: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(TrimmedNonEmptyString),
  aliases: Schema.optional(Schema.Array(Schema.String)),
  domain: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  keyPoints: Schema.optional(Schema.Array(Schema.String)),
  pitfalls: Schema.optional(Schema.Array(Schema.String)),
  mastery: Schema.optional(VibeLearningMastery),
  featuredBlockIndex: Schema.optional(Schema.NullOr(NonNegativeInt)),
  suggestedLinks: Schema.optional(Schema.Array(VibeLearningKnowledgeLinkHint)),
});
export type SaveVibeLearningConceptInput = typeof SaveVibeLearningConceptInput.Type;

export const SaveVibeLearningConceptResult = Schema.Struct({
  nodeId: TrimmedNonEmptyString,
  merged: Schema.Boolean,
});
export type SaveVibeLearningConceptResult = typeof SaveVibeLearningConceptResult.Type;

export const UpdateVibeLearningConceptInput = Schema.Struct({
  nodeId: TrimmedNonEmptyString,
  title: Schema.optional(TrimmedNonEmptyString),
  aliases: Schema.optional(Schema.Array(Schema.String)),
  domain: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  keyPoints: Schema.optional(Schema.Array(Schema.String)),
  pitfalls: Schema.optional(Schema.Array(Schema.String)),
  mastery: Schema.optional(VibeLearningMastery),
});
export type UpdateVibeLearningConceptInput = typeof UpdateVibeLearningConceptInput.Type;

export const RemoveVibeLearningConceptInput = Schema.Struct({
  nodeId: TrimmedNonEmptyString,
});
export type RemoveVibeLearningConceptInput = typeof RemoveVibeLearningConceptInput.Type;

export const UpsertVibeLearningEdgeInput = Schema.Struct({
  edgeId: Schema.optional(TrimmedNonEmptyString),
  fromId: TrimmedNonEmptyString,
  toId: TrimmedNonEmptyString,
  kind: VibeLearningRelationKind,
  reason: Schema.String,
});
export type UpsertVibeLearningEdgeInput = typeof UpsertVibeLearningEdgeInput.Type;

export const UpsertVibeLearningEdgeResult = Schema.Struct({
  edgeId: TrimmedNonEmptyString,
});
export type UpsertVibeLearningEdgeResult = typeof UpsertVibeLearningEdgeResult.Type;

export const RemoveVibeLearningEdgeInput = Schema.Struct({
  edgeId: TrimmedNonEmptyString,
});
export type RemoveVibeLearningEdgeInput = typeof RemoveVibeLearningEdgeInput.Type;

export const SynthesizeVibeLearningDomainInput = Schema.Struct({
  domain: TrimmedNonEmptyString,
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SynthesizeVibeLearningDomainInput = typeof SynthesizeVibeLearningDomainInput.Type;

export const SynthesizeVibeLearningDomainResult = Schema.Struct({
  synthesisId: TrimmedNonEmptyString,
});
export type SynthesizeVibeLearningDomainResult = typeof SynthesizeVibeLearningDomainResult.Type;

export const ExtractVibeLearningHistoryInput = Schema.Struct({});
export type ExtractVibeLearningHistoryInput = typeof ExtractVibeLearningHistoryInput.Type;

export const ExtractVibeLearningHistoryResult = Schema.Struct({
  createdCount: NonNegativeInt,
  mergedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
});
export type ExtractVibeLearningHistoryResult = typeof ExtractVibeLearningHistoryResult.Type;

export const SyncVibeLearningMarkdownInput = Schema.Struct({
  directory: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SyncVibeLearningMarkdownInput = typeof SyncVibeLearningMarkdownInput.Type;

export const SyncVibeLearningMarkdownResult = Schema.Struct({
  directory: Schema.String,
  writtenFiles: NonNegativeInt,
});
export type SyncVibeLearningMarkdownResult = typeof SyncVibeLearningMarkdownResult.Type;

export class VibeLearningError extends Schema.TaggedError<VibeLearningError>()(
  "VibeLearningError",
  {
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export const WikiMemoryVault = Schema.Literals(["memory", "learning"]);
export type WikiMemoryVault = typeof WikiMemoryVault.Type;

export const WikiMemoryGraphNode = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  description: Schema.String,
  aliases: Schema.Array(Schema.String),
  docType: Schema.String,
  tier: Schema.String,
  status: Schema.String,
  indexBucket: Schema.String,
  volatile: Schema.Boolean,
  ttlDays: Schema.NullOr(Schema.Number),
  verifiedAt: Schema.NullOr(Schema.String),
  supersededBy: Schema.NullOr(Schema.String),
  hits30d: NonNegativeInt,
  sizeBytes: NonNegativeInt,
  contentHash: Schema.String,
  currentExcerpt: Schema.String,
  entities: Schema.Array(Schema.String),
  updatedAt: Schema.String,
});
export type WikiMemoryGraphNode = typeof WikiMemoryGraphNode.Type;

export const WikiMemoryGraphEdge = Schema.Struct({
  fromSlug: Schema.String,
  toSlug: Schema.String,
  kind: Schema.String,
});
export type WikiMemoryGraphEdge = typeof WikiMemoryGraphEdge.Type;

export const WikiMemoryClusterDoc = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  verifiedAt: Schema.NullOr(Schema.String),
  sizeBytes: NonNegativeInt,
  currentExcerpt: Schema.String,
});
export type WikiMemoryClusterDoc = typeof WikiMemoryClusterDoc.Type;

export const WikiMemoryEntityCluster = Schema.Struct({
  entity: Schema.String,
  docCount: NonNegativeInt,
  docs: Schema.Array(WikiMemoryClusterDoc),
});
export type WikiMemoryEntityCluster = typeof WikiMemoryEntityCluster.Type;

export const WikiMemoryFatFile = Schema.Struct({
  slug: Schema.String,
  vault: Schema.String,
  sizeBytes: NonNegativeInt,
  status: Schema.String,
});
export type WikiMemoryFatFile = typeof WikiMemoryFatFile.Type;

export const WikiMemoryDanglingLink = Schema.Struct({
  fromSlug: Schema.String,
  toSlug: Schema.String,
  supersededBy: Schema.NullOr(Schema.String),
});
export type WikiMemoryDanglingLink = typeof WikiMemoryDanglingLink.Type;

export const WikiMemoryStaleDoc = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  verifiedAt: Schema.NullOr(Schema.String),
  ttlDays: NonNegativeInt,
  ageDays: Schema.NullOr(NonNegativeInt),
});
export type WikiMemoryStaleDoc = typeof WikiMemoryStaleDoc.Type;

export const WikiMemoryHealthSummary = Schema.Struct({
  wikiDir: Schema.String,
  totalDocs: NonNegativeInt,
  activeDocs: NonNegativeInt,
  supersededDocs: NonNegativeInt,
  archivedDocs: NonNegativeInt,
  constitutionDocs: NonNegativeInt,
  learningDocs: NonNegativeInt,
  totalChunks: NonNegativeInt,
  embeddedChunks: NonNegativeInt,
  memoryMdLines: NonNegativeInt,
  memoryMdBytes: NonNegativeInt,
  memoryMdEntries: NonNegativeInt,
  memoryMdFeedbackEntries: NonNegativeInt,
  fatFiles: Schema.Array(WikiMemoryFatFile),
  danglingSupersededLinks: Schema.Array(WikiMemoryDanglingLink),
  staleVolatileDocs: Schema.Array(WikiMemoryStaleDoc),
});
export type WikiMemoryHealthSummary = typeof WikiMemoryHealthSummary.Type;

export const GetWikiMemoryOverviewInput = Schema.Struct({
  vault: Schema.optional(WikiMemoryVault),
  limit: Schema.optional(NonNegativeInt),
  minConflictDocs: Schema.optional(NonNegativeInt),
  conflictLimit: Schema.optional(NonNegativeInt),
});
export type GetWikiMemoryOverviewInput = typeof GetWikiMemoryOverviewInput.Type;

export const WikiMemoryOverviewResult = Schema.Struct({
  available: Schema.Boolean,
  vault: WikiMemoryVault,
  health: Schema.NullOr(WikiMemoryHealthSummary),
  nodes: Schema.Array(WikiMemoryGraphNode),
  edges: Schema.Array(WikiMemoryGraphEdge),
  clusters: Schema.Array(WikiMemoryEntityCluster),
  errorDetail: Schema.optional(Schema.NullOr(Schema.String)),
});
export type WikiMemoryOverviewResult = typeof WikiMemoryOverviewResult.Type;

export const ReadWikiMemoryNoteInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  vault: Schema.optional(WikiMemoryVault),
});
export type ReadWikiMemoryNoteInput = typeof ReadWikiMemoryNoteInput.Type;

export const WikiMemoryOutgoingLink = Schema.Struct({
  slug: Schema.String,
  kind: Schema.String,
});
export type WikiMemoryOutgoingLink = typeof WikiMemoryOutgoingLink.Type;

export const WikiMemoryBacklink = Schema.Struct({
  slug: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  status: Schema.String,
});
export type WikiMemoryBacklink = typeof WikiMemoryBacklink.Type;

export const ReadWikiMemoryNoteResult = Schema.Struct({
  slug: Schema.String,
  vault: WikiMemoryVault,
  path: Schema.String,
  title: Schema.String,
  description: Schema.String,
  aliases: Schema.Array(Schema.String),
  docType: Schema.String,
  tier: Schema.String,
  status: Schema.String,
  indexBucket: Schema.String,
  volatile: Schema.Boolean,
  ttlDays: Schema.NullOr(Schema.Number),
  verifiedAt: Schema.NullOr(Schema.String),
  supersededBy: Schema.NullOr(Schema.String),
  hits30d: NonNegativeInt,
  sizeBytes: NonNegativeInt,
  contentHash: Schema.String,
  updatedAt: Schema.String,
  currentExcerpt: Schema.String,
  entities: Schema.Array(Schema.String),
  outgoing: Schema.Array(WikiMemoryOutgoingLink),
  backlinks: Schema.Array(WikiMemoryBacklink),
  content: Schema.String,
});
export type ReadWikiMemoryNoteResult = typeof ReadWikiMemoryNoteResult.Type;

export const CommitWikiMemoryAction = Schema.Literals(["verify", "update_current", "supersede"]);
export type CommitWikiMemoryAction = typeof CommitWikiMemoryAction.Type;

export const CommitWikiMemoryInput = Schema.Struct({
  action: CommitWikiMemoryAction,
  slug: TrimmedNonEmptyString,
  vault: Schema.optional(WikiMemoryVault),
  expectedHash: Schema.optional(Schema.NullOr(Schema.String)),
  summary: TrimmedNonEmptyString,
  newClaims: Schema.optional(Schema.Array(Schema.String)),
  replacedClaims: Schema.optional(Schema.Array(Schema.String)),
  supersededBy: Schema.optional(Schema.NullOr(Schema.String)),
});
export type CommitWikiMemoryInput = typeof CommitWikiMemoryInput.Type;

export const CommitWikiMemoryResult = Schema.Struct({
  ok: Schema.Boolean,
  action: Schema.String,
  slug: Schema.String,
  vault: Schema.String,
  contentHash: Schema.optional(Schema.NullOr(Schema.String)),
  conflict: Schema.optional(Schema.Boolean),
  detail: Schema.optional(Schema.NullOr(Schema.String)),
  backlinksToReview: Schema.optional(Schema.Array(Schema.String)),
});
export type CommitWikiMemoryResult = typeof CommitWikiMemoryResult.Type;
