import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
  VibeLearningMastery,
  VibeLearningRelationKind,
} from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  ExternalLinkIcon,
  Link2Icon,
  PlusIcon,
  RepeatIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import { vibeLearning } from "~/state/vibeLearning";
import { buildThreadRouteParams } from "~/threadRoutes";

import { VibeLearningDiagram } from "./VibeLearningDiagram";

function keyedList(items: ReadonlyArray<string>, prefix: string) {
  const counts = new Map<string, number>();
  return items.map((text, index) => {
    const keyBase = `${prefix}:${text}`;
    const seen = (counts.get(keyBase) ?? 0) + 1;
    counts.set(keyBase, seen);
    return { key: `${keyBase}#${seen}`, index, text };
  });
}

export function ConceptDetailDrawer(props: {
  readonly environmentId: EnvironmentId;
  readonly node: VibeLearningKnowledgeNode;
  readonly allNodes: ReadonlyArray<VibeLearningKnowledgeNode>;
  readonly edges: ReadonlyArray<VibeLearningKnowledgeEdge>;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onStartTeachBack: (node: VibeLearningKnowledgeNode) => void;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const updateConceptCmd = useAtomCommand(vibeLearning.updateConcept, { reportFailure: false });
  const removeConceptCmd = useAtomCommand(vibeLearning.removeConcept, { reportFailure: false });
  const upsertEdgeCmd = useAtomCommand(vibeLearning.upsertEdge, { reportFailure: false });
  const removeEdgeCmd = useAtomCommand(vibeLearning.removeEdge, { reportFailure: false });

  const [editing, setEditing] = useState(false);
  const [titleInput, setTitleInput] = useState(props.node.title);
  const [domainInput, setDomainInput] = useState(props.node.domain);
  const [summaryInput, setSummaryInput] = useState(props.node.summary);
  const [aliasesInput, setAliasesInput] = useState(props.node.aliases.join(", "));
  const [addingLink, setAddingLink] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [linkKind, setLinkKind] = useState<VibeLearningRelationKind>("extends");
  const [linkReason, setLinkReason] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const nodeById = new Map(props.allNodes.map((n) => [n.id, n]));
  const outgoing = props.edges.filter((e) => e.fromId === props.node.id);
  const incoming = props.edges.filter((e) => e.toId === props.node.id);
  const availableTargets = props.allNodes.filter((n) => n.id !== props.node.id);

  const masteryOptions: ReadonlyArray<{
    readonly value: VibeLearningMastery;
    readonly label: string;
  }> = [
    { value: "introduced", label: uiText("Introduced") },
    { value: "understood", label: uiText("Understood") },
    { value: "mastered", label: uiText("Feynman mastered") },
  ];

  const relationLabel = (kind: VibeLearningRelationKind): string => {
    switch (kind) {
      case "prerequisite":
        return uiText("Prerequisite");
      case "extends":
        return uiText("Extends");
      case "contrast":
        return uiText("Contrast / Distinction");
      default:
        return uiText("Related");
    }
  };

  const openEditor = () => {
    setTitleInput(props.node.title);
    setDomainInput(props.node.domain);
    setSummaryInput(props.node.summary);
    setAliasesInput(props.node.aliases.join(", "));
    setEditing(true);
  };

  const saveEdit = () => {
    const trimmedTitle = titleInput.trim();
    if (!trimmedTitle) return;
    const aliases = aliasesInput
      .split(/[,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    void updateConceptCmd({
      environmentId: props.environmentId,
      input: {
        nodeId: props.node.id,
        title: trimmedTitle,
        domain: domainInput.trim() || uiText("General knowledge"),
        summary: summaryInput.trim(),
        aliases,
      },
    }).then((result) => {
      if (result._tag === "Success") setEditing(false);
    });
  };

  const addLink = () => {
    const chosenTargetId = targetId || availableTargets[0]?.id;
    if (!chosenTargetId) return;
    void upsertEdgeCmd({
      environmentId: props.environmentId,
      input: {
        fromId: props.node.id,
        toId: chosenTargetId,
        kind: linkKind,
        reason: linkReason.trim(),
      },
    }).then((result) => {
      if (result._tag === "Success") {
        setAddingLink(false);
        setLinkReason("");
      }
    });
  };

  return (
    <aside
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card/55"
      data-vl-concept-drawer=""
    >
      <div className="flex items-start justify-between gap-2 border-b border-border/70 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary">
              {props.node.domain}
            </span>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {uiText("{count} reviews", { count: props.node.reviewCount })}
            </span>
          </div>
          <h3 className="mt-1 text-base font-semibold text-foreground">{props.node.title}</h3>
          {props.node.aliases.length > 0 ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{props.node.aliases.join(" · ")}</p>
          ) : null}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={uiText("Close concept drawer")}
          onClick={() => props.onSelectNode(null)}
        >
          <XIcon className="size-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto scrollbar-gutter-both p-4 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {masteryOptions.map((opt) => (
            <Button
              key={opt.value}
              type="button"
              size="xs"
              variant={props.node.mastery === opt.value ? "secondary" : "outline"}
              onClick={() =>
                void updateConceptCmd({
                  environmentId: props.environmentId,
                  input: { nodeId: props.node.id, mastery: opt.value },
                })
              }
            >
              {opt.label}
            </Button>
          ))}
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="ml-auto"
            onClick={() => props.onStartTeachBack(props.node)}
          >
            <RepeatIcon className="size-3" />
            {uiText("Teach-back check")}
          </Button>
        </div>

        {editing ? (
          <div className="space-y-2 rounded-lg border border-border/75 bg-background/70 p-3">
            <Input
              size="sm"
              value={titleInput}
              placeholder={uiText("Concept title")}
              onChange={(e) => setTitleInput(e.currentTarget.value)}
            />
            <Input
              size="sm"
              value={domainInput}
              placeholder={uiText("Domain")}
              onChange={(e) => setDomainInput(e.currentTarget.value)}
            />
            <Input
              size="sm"
              value={aliasesInput}
              placeholder={uiText("Aliases (comma-separated)")}
              onChange={(e) => setAliasesInput(e.currentTarget.value)}
            />
            <textarea
              rows={3}
              value={summaryInput}
              placeholder={uiText("One-line essence...")}
              className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
              onChange={(e) => setSummaryInput(e.currentTarget.value)}
            />
            <div className="flex justify-end gap-1.5">
              <Button type="button" size="xs" variant="ghost" onClick={() => setEditing(false)}>
                {uiText("Cancel")}
              </Button>
              <Button type="button" size="xs" onClick={saveEdit}>
                {uiText("Save")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 rounded-lg border border-border/60 bg-background/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-muted-foreground">{uiText("Core essence")}</span>
              <Button type="button" size="xs" variant="ghost" onClick={openEditor}>
                {uiText("Edit")}
              </Button>
            </div>
            <p className="leading-relaxed text-foreground">{props.node.summary}</p>
          </div>
        )}

        {props.node.keyPoints.length > 0 ? (
          <div className="space-y-1.5">
            <p className="font-medium text-muted-foreground">{uiText("Key insights")}</p>
            <ul className="list-disc space-y-1 pl-4 text-foreground">
              {keyedList(props.node.keyPoints, "kp").map((item) => (
                <li key={item.key}>{item.text}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {props.node.pitfalls.length > 0 ? (
          <div className="space-y-1.5 rounded-lg border border-warning/40 bg-warning-surface/35 p-2.5">
            <p className="font-medium text-foreground">{uiText("Recorded misconceptions")}</p>
            <ul className="list-disc space-y-1 pl-4 text-foreground/90">
              {keyedList(props.node.pitfalls, "pf").map((item) => (
                <li key={item.key}>{item.text}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {props.node.featuredBlock ? (
          <div className="space-y-1.5">
            <p className="font-medium text-muted-foreground">{uiText("Visual model")}</p>
            {props.node.featuredBlock.t === "text" ? (
              <p className="rounded-lg border border-border/60 p-2.5 text-foreground">
                {props.node.featuredBlock.md}
              </p>
            ) : (
              <VibeLearningDiagram block={props.node.featuredBlock} />
            )}
          </div>
        ) : null}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 font-medium text-muted-foreground">
              <Link2Icon className="size-3.5" />
              {uiText("Connected concepts")}
            </span>
            {availableTargets.length > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setTargetId((curr) => curr || availableTargets[0]?.id || "");
                  setAddingLink((curr) => !curr);
                }}
              >
                <PlusIcon className="size-3" />
                {uiText("Link concept")}
              </Button>
            ) : null}
          </div>

          {addingLink ? (
            <div className="space-y-2 rounded-lg border border-border/75 bg-background/75 p-2.5">
              <select
                value={targetId || availableTargets[0]?.id || ""}
                onChange={(e) => setTargetId(e.currentTarget.value)}
                className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
              >
                {availableTargets.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.title} ({candidate.domain})
                  </option>
                ))}
              </select>
              <select
                value={linkKind}
                onChange={(e) => setLinkKind(e.currentTarget.value as VibeLearningRelationKind)}
                className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
              >
                <option value="prerequisite">{uiText("Prerequisite")}</option>
                <option value="extends">{uiText("Extends")}</option>
                <option value="contrast">{uiText("Contrast / Distinction")}</option>
                <option value="related">{uiText("Related")}</option>
              </select>
              <Input
                size="sm"
                value={linkReason}
                placeholder={uiText("Why are they connected?")}
                onChange={(e) => setLinkReason(e.currentTarget.value)}
              />
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setAddingLink(false)}
                >
                  {uiText("Cancel")}
                </Button>
                <Button type="button" size="xs" onClick={addLink}>
                  {uiText("Add link")}
                </Button>
              </div>
            </div>
          ) : null}

          {outgoing.length === 0 && incoming.length === 0 ? (
            <p className="text-muted-foreground">{uiText("No connected concepts yet.")}</p>
          ) : (
            <div className="space-y-1.5">
              {outgoing.map((edge) => {
                const target = nodeById.get(edge.toId);
                if (!target) return null;
                return (
                  <div
                    key={edge.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left hover:underline"
                      onClick={() => props.onSelectNode(target.id)}
                    >
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        <span className="rounded bg-muted px-1 py-0.5 text-2xs">
                          {relationLabel(edge.kind)}
                        </span>
                        <ArrowRightIcon className="size-3 text-muted-foreground" />
                        {target.title}
                      </span>
                      {edge.reason ? (
                        <p className="mt-0.5 text-2xs text-muted-foreground">{edge.reason}</p>
                      ) : null}
                    </button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={uiText("Remove link")}
                      onClick={() =>
                        void removeEdgeCmd({
                          environmentId: props.environmentId,
                          input: { edgeId: edge.id },
                        })
                      }
                    >
                      <XIcon className="size-3" />
                    </Button>
                  </div>
                );
              })}
              {incoming.map((edge) => {
                const source = nodeById.get(edge.fromId);
                if (!source) return null;
                return (
                  <div
                    key={edge.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left hover:underline"
                      onClick={() => props.onSelectNode(source.id)}
                    >
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        {source.title}
                        <ArrowRightIcon className="size-3 text-muted-foreground" />
                        <span className="rounded bg-muted px-1 py-0.5 text-2xs">
                          {relationLabel(edge.kind)}
                        </span>
                      </span>
                      {edge.reason ? (
                        <p className="mt-0.5 text-2xs text-muted-foreground">{edge.reason}</p>
                      ) : null}
                    </button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={uiText("Remove link")}
                      onClick={() =>
                        void removeEdgeCmd({
                          environmentId: props.environmentId,
                          input: { edgeId: edge.id },
                        })
                      }
                    >
                      <XIcon className="size-3" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {props.node.sources.length > 0 ? (
          <div className="space-y-1.5">
            <p className="font-medium text-muted-foreground">{uiText("Source conversations")}</p>
            <div className="space-y-1">
              {props.node.sources.map((src) => (
                <button
                  key={`${src.sessionId}:${src.qaId ?? ""}`}
                  type="button"
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5 text-left hover:bg-accent/50",
                  )}
                  onClick={() => {
                    if (src.sourceKind === "room") {
                      void navigate({ to: "/rooms/$roomId", params: { roomId: src.sourceId } });
                    } else {
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(
                          scopeThreadRef(props.environmentId, ThreadId.make(src.sourceId)),
                        ),
                      });
                    }
                  }}
                >
                  <span className="truncate text-foreground">
                    {src.sourceTitle || src.sourceId}
                  </span>
                  <ExternalLinkIcon className="size-3 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="border-t border-border/70 pt-3">
          {confirmDelete ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-destructive">
                {uiText("Delete this concept from the graph?")}
              </span>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setConfirmDelete(false)}
                >
                  {uiText("Cancel")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  onClick={() => {
                    void removeConceptCmd({
                      environmentId: props.environmentId,
                      input: { nodeId: props.node.id },
                    }).then((res) => {
                      if (res._tag === "Success") props.onSelectNode(null);
                    });
                  }}
                >
                  {uiText("Delete")}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="ghost-destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2Icon className="size-3.5" />
              {uiText("Delete concept")}
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
}
