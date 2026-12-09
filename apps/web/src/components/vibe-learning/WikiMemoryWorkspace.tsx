import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
  WikiMemoryVault,
} from "@t3tools/contracts";
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  DatabaseIcon,
  FileWarningIcon,
  GitBranchIcon,
  Link2Icon,
  NetworkIcon,
  PencilLineIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldAlertIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import { useWikiMemoryNote, useWikiMemoryOverview, vibeLearning } from "~/state/vibeLearning";

import { KnowledgeGraphCanvas } from "./KnowledgeGraphCanvas";

type MemorySubTab = "graph" | "conflicts" | "health";

function keyedValues(prefix: string, items: ReadonlyArray<string>) {
  const counts = new Map<string, number>();
  return items.map((value) => {
    const base = `${prefix}:${value}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: `${base}#${seen}`, value };
  });
}

function formatBytesKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function WikiMemoryWorkspace(props: { readonly environmentId: EnvironmentId }) {
  const uiText = useUiText();
  const [vault, setVault] = useState<WikiMemoryVault>("memory");
  const [subTab, setSubTab] = useState<MemorySubTab>("graph");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [typeFilter, setTypeFilter] = useState("all");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);

  const [editMode, setEditMode] = useState<"none" | "update" | "supersede">("none");
  const [commitSummary, setCommitSummary] = useState("");
  const [claimsInput, setClaimsInput] = useState("");
  const [supersededByInput, setSupersededByInput] = useState("");
  const [committing, setCommitting] = useState(false);

  const overviewQuery = useWikiMemoryOverview(props.environmentId, vault);
  const noteQuery = useWikiMemoryNote(props.environmentId, selectedSlug, vault);
  const commitCmd = useAtomCommand(vibeLearning.wikiCommit, { reportFailure: false });
  const canCommit = useAtomValue(vibeLearning.wikiCommit.permissionAtom(props.environmentId));

  const overview = overviewQuery.data;
  const note = noteQuery.data;
  const health = overview?.health ?? null;

  const normalizedQuery = query.trim().toLowerCase();
  const filteredNodes = (overview?.nodes ?? []).filter((node) => {
    if (statusFilter !== "all" && node.status !== statusFilter) return false;
    if (typeFilter !== "all" && node.docType !== typeFilter) return false;
    if (!normalizedQuery) return true;
    const haystack = [
      node.slug,
      node.title,
      node.description,
      node.currentExcerpt,
      ...node.aliases,
      ...node.entities,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const filteredSlugs = new Set(filteredNodes.map((n) => n.slug));
  const graphNodes: ReadonlyArray<VibeLearningKnowledgeNode> = filteredNodes.map((node) => ({
    id: node.slug,
    title: node.title,
    aliases: [...node.aliases],
    domain: node.docType,
    summary: node.description,
    keyPoints: node.currentExcerpt ? node.currentExcerpt.split("\n").slice(0, 6) : [],
    pitfalls: [],
    mastery:
      node.status === "superseded"
        ? "introduced"
        : node.tier === "constitution"
          ? "mastered"
          : "understood",
    sources: [],
    reviewCount: node.hits30d,
    createdAt: node.updatedAt,
    updatedAt: node.updatedAt,
  }));

  const graphEdges: ReadonlyArray<VibeLearningKnowledgeEdge> = (overview?.edges ?? [])
    .filter((edge) => filteredSlugs.has(edge.fromSlug) && filteredSlugs.has(edge.toSlug))
    .map((edge) => ({
      id: `${edge.fromSlug}:${edge.toSlug}:${edge.kind}`,
      fromId: edge.fromSlug,
      toId: edge.toSlug,
      kind: edge.kind === "supersedes" ? "contrast" : "related",
      reason: edge.kind,
      createdAt: "",
    }));

  const selectNote = (slug: string | null) => {
    setSelectedSlug(slug);
    setEditMode("none");
    setCommitSummary("");
    setClaimsInput("");
    setSupersededByInput("");
  };

  const refreshAll = () => {
    overviewQuery.refresh();
    if (selectedSlug) {
      noteQuery.refresh();
    }
  };

  const runCommit = (input: {
    readonly action: "verify" | "update_current" | "supersede";
    readonly summary: string;
    readonly newClaims?: ReadonlyArray<string>;
    readonly supersededBy?: string;
  }) => {
    if (!note || committing) return;
    setCommitting(true);
    void commitCmd({
      environmentId: props.environmentId,
      input: {
        action: input.action,
        slug: note.slug,
        vault,
        expectedHash: note.contentHash,
        summary: input.summary,
        ...(input.newClaims ? { newClaims: input.newClaims } : {}),
        ...(input.supersededBy ? { supersededBy: input.supersededBy } : {}),
      },
    })
      .then((res) => {
        if (res._tag !== "Success") {
          toastManager.add({
            type: "error",
            title: uiText("Wiki commit failed"),
          });
          return;
        }
        if (!res.value.ok) {
          toastManager.add({
            type: "warning",
            title: res.value.conflict
              ? uiText("Note changed externally; reloaded latest version")
              : uiText("Wiki commit rejected"),
            ...(res.value.detail ? { description: res.value.detail } : {}),
          });
          refreshAll();
          return;
        }
        toastManager.add({
          type: "success",
          title: uiText("Wiki memory updated"),
          description: note.slug,
        });
        setEditMode("none");
        setCommitSummary("");
        setClaimsInput("");
        setSupersededByInput("");
        refreshAll();
      })
      .finally(() => {
        setCommitting(false);
      });
  };

  if (overviewQuery.isPending && !overview) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        <span>{uiText("Loading Wiki Memory index...")}</span>
      </div>
    );
  }

  if (overviewQuery.error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertTriangleIcon className="size-8 text-warning" />
        <p className="text-sm font-medium text-foreground">
          {uiText("Failed to load Wiki Memory index")}
        </p>
        <p className="max-w-md text-xs text-muted-foreground">{overviewQuery.error}</p>
        <Button type="button" size="sm" variant="outline" onClick={refreshAll}>
          <RefreshCwIcon className="size-3.5" />
          {uiText("Retry")}
        </Button>
      </div>
    );
  }

  if (overview && !overview.available) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <DatabaseIcon className="size-8 text-muted-foreground" />
        <p className="text-sm font-medium text-foreground">
          {uiText("Wiki Memory engine is not installed on this host")}
        </p>
        <p className="max-w-md text-xs text-muted-foreground">
          {overview.errorDetail ?? uiText("Install wiki-engine CLI to browse ~/llm-wiki here.")}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={refreshAll}>
          <RefreshCwIcon className="size-3.5" />
          {uiText("Check again")}
        </Button>
      </div>
    );
  }

  const clusters = overview?.clusters ?? [];
  const fatFiles = health?.fatFiles ?? [];
  const danglingLinks = health?.danglingSupersededLinks ?? [];
  const staleDocs = health?.staleVolatileDocs ?? [];
  const healthIssueCount = fatFiles.length + danglingLinks.length + staleDocs.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded-md bg-muted px-2 py-1 text-foreground tabular-nums">
            {uiText("{active} active · {superseded} superseded · {archived} archived", {
              active: health?.activeDocs ?? 0,
              superseded: health?.supersededDocs ?? 0,
              archived: health?.archivedDocs ?? 0,
            })}
          </span>
          <span className="rounded-md bg-muted/70 px-2 py-1 text-muted-foreground tabular-nums">
            {uiText("Hot index: {lines}L · {size}", {
              lines: health?.memoryMdLines ?? 0,
              size: formatBytesKb(health?.memoryMdBytes ?? 0),
            })}
          </span>
          <span className="rounded-md bg-muted/70 px-2 py-1 text-muted-foreground tabular-nums">
            {uiText("{clusters} entity clusters", { clusters: clusters.length })}
          </span>
          {danglingLinks.length > 0 || staleDocs.length > 0 ? (
            <span className="rounded-md border border-warning/40 bg-warning-surface/35 px-2 py-1 text-foreground tabular-nums">
              {uiText("{dangling} dangling · {stale} stale", {
                dangling: danglingLinks.length,
                stale: staleDocs.length,
              })}
            </span>
          ) : null}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <select
            aria-label={uiText("Select wiki vault")}
            value={vault}
            onChange={(e) => {
              const nextVault: WikiMemoryVault =
                e.currentTarget.value === "learning" ? "learning" : "memory";
              setVault(nextVault);
              selectNote(null);
            }}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
          >
            <option value="memory">{uiText("Memory vault")}</option>
            <option value="learning">{uiText("Learning vault")}</option>
          </select>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={overviewQuery.isPending}
            onClick={refreshAll}
          >
            <RefreshCwIcon className={cn("size-3.5", overviewQuery.isPending && "animate-spin")} />
            {uiText("Refresh")}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant={subTab === "graph" ? "secondary" : "ghost"}
            onClick={() => setSubTab("graph")}
          >
            <NetworkIcon className="size-3.5" />
            {uiText("Wiki Graph")}
            <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
              {filteredNodes.length}
            </span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant={subTab === "conflicts" ? "secondary" : "ghost"}
            onClick={() => setSubTab("conflicts")}
          >
            <ShieldAlertIcon className="size-3.5" />
            {uiText("Entity Conflicts")}
            {clusters.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
                {clusters.length}
              </span>
            ) : null}
          </Button>
          <Button
            type="button"
            size="xs"
            variant={subTab === "health" ? "secondary" : "ghost"}
            onClick={() => setSubTab("health")}
          >
            <ActivityIcon className="size-3.5" />
            {uiText("Audit & Health")}
            {healthIssueCount > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
                {healthIssueCount}
              </span>
            ) : null}
          </Button>
        </div>

        <div className="ml-auto flex min-w-52 flex-1 items-center gap-2 sm:max-w-lg">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            size="sm"
            value={query}
            placeholder={uiText("Search wiki slug, title, entity, current state...")}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          <select
            aria-label={uiText("Filter status")}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.currentTarget.value)}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
          >
            <option value="active">{uiText("Active")}</option>
            <option value="superseded">{uiText("Superseded")}</option>
            <option value="archived">{uiText("Archived")}</option>
            <option value="all">{uiText("All status")}</option>
          </select>
          <select
            aria-label={uiText("Filter note type")}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.currentTarget.value)}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
          >
            <option value="all">{uiText("All types")}</option>
            <option value="feedback">{uiText("Feedback rules")}</option>
            <option value="project">{uiText("Projects")}</option>
            <option value="reference">{uiText("References")}</option>
          </select>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden p-4">
        <div
          className={cn(
            "grid h-full min-h-0 gap-4",
            selectedSlug ? "grid-cols-1 lg:grid-cols-[minmax(0,1fr)_440px]" : "grid-cols-1",
          )}
        >
          <div className="min-h-0 overflow-y-auto scrollbar-gutter-both">
            {subTab === "graph" ? (
              graphNodes.length === 0 ? (
                <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border/70 text-sm text-muted-foreground">
                  {uiText("No matching wiki entries.")}
                </div>
              ) : (
                <div className="h-full min-h-[460px]">
                  <KnowledgeGraphCanvas
                    nodes={graphNodes}
                    edges={graphEdges}
                    selectedNodeId={selectedSlug}
                    onSelectNode={selectNote}
                  />
                </div>
              )
            ) : subTab === "conflicts" ? (
              clusters.length === 0 ? (
                <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border/70 text-sm text-muted-foreground">
                  {uiText("No multi-document entity clusters detected.")}
                </div>
              ) : (
                <div className="space-y-4 pb-6">
                  {clusters.map((cluster) => (
                    <section
                      key={cluster.entity}
                      className="space-y-2.5 rounded-xl border border-border/75 bg-card/35 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <GitBranchIcon className="size-4 text-primary" />
                          <h2 className="text-sm font-semibold text-foreground">
                            {cluster.entity}
                          </h2>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground tabular-nums">
                            {uiText("{count} notes", { count: cluster.docCount })}
                          </span>
                        </div>
                      </div>
                      <div className="grid gap-2 md:grid-cols-2">
                        {cluster.docs.map((doc) => (
                          <button
                            key={`${cluster.entity}:${doc.slug}`}
                            type="button"
                            onClick={() => selectNote(doc.slug)}
                            className={cn(
                              "flex flex-col gap-1 rounded-lg border border-border/70 bg-background/70 p-3 text-left transition-colors hover:border-primary/50",
                              selectedSlug === doc.slug && "border-primary bg-primary/5",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-medium text-foreground">
                                {doc.title}
                              </span>
                              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                                {doc.verifiedAt ?? uiText("Unverified")}
                              </span>
                            </div>
                            <span className="font-mono text-2xs text-muted-foreground">
                              {doc.slug} · {formatBytesKb(doc.sizeBytes)}
                            </span>
                            {doc.currentExcerpt ? (
                              <p className="line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">
                                {doc.currentExcerpt}
                              </p>
                            ) : (
                              <p className="text-2xs italic text-muted-foreground">
                                {uiText("No Current State summary")}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )
            ) : (
              <div className="space-y-5 pb-6 text-xs">
                <section className="space-y-2 rounded-xl border border-border/75 bg-card/35 p-4">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Link2Icon className="size-4 text-warning" />
                    {uiText("Dangling links to superseded entries ({count})", {
                      count: danglingLinks.length,
                    })}
                  </h3>
                  {danglingLinks.length === 0 ? (
                    <p className="text-muted-foreground">
                      {uiText("No active notes point to superseded targets.")}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {danglingLinks.map((link) => (
                        <div
                          key={`${link.fromSlug}->${link.toSlug}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-surface/30 px-3 py-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              className="font-mono font-medium hover:underline"
                              onClick={() => selectNote(link.fromSlug)}
                            >
                              {link.fromSlug}
                            </button>
                            <span className="text-muted-foreground">{"->"}</span>
                            <button
                              type="button"
                              className="font-mono text-muted-foreground hover:underline"
                              onClick={() => selectNote(link.toSlug)}
                            >
                              {link.toSlug}
                            </button>
                          </div>
                          {link.supersededBy ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => selectNote(link.supersededBy)}
                            >
                              {uiText("Newer: {slug}", { slug: link.supersededBy })}
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-2 rounded-xl border border-border/75 bg-card/35 p-4">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <AlertTriangleIcon className="size-4 text-warning" />
                    {uiText("Stale volatile entries ({count})", { count: staleDocs.length })}
                  </h3>
                  {staleDocs.length === 0 ? (
                    <p className="text-muted-foreground">
                      {uiText("All volatile entries are within TTL.")}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {staleDocs.map((doc) => (
                        <button
                          key={doc.slug}
                          type="button"
                          onClick={() => selectNote(doc.slug)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2 text-left hover:border-primary/50"
                        >
                          <span className="font-medium text-foreground">{doc.title}</span>
                          <span className="text-2xs text-muted-foreground tabular-nums">
                            {uiText("TTL {ttl}d · verified {date}", {
                              ttl: doc.ttlDays,
                              date: doc.verifiedAt ?? uiText("never"),
                            })}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-2 rounded-xl border border-border/75 bg-card/35 p-4">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <FileWarningIcon className="size-4 text-muted-foreground" />
                    {uiText("Large entries above 15 KB ({count})", { count: fatFiles.length })}
                  </h3>
                  {fatFiles.length === 0 ? (
                    <p className="text-muted-foreground">{uiText("No entries exceed 15 KB.")}</p>
                  ) : (
                    <div className="space-y-1.5">
                      {fatFiles.map((item) => (
                        <button
                          key={`${item.vault}:${item.slug}`}
                          type="button"
                          onClick={() => selectNote(item.slug)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2 text-left hover:border-primary/50"
                        >
                          <span className="font-mono text-foreground">{item.slug}</span>
                          <span className="text-2xs text-muted-foreground tabular-nums">
                            {formatBytesKb(item.sizeBytes)} · {item.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>

          {selectedSlug ? (
            <aside className="flex min-h-0 flex-col rounded-xl border border-border/75 bg-card/35">
              <div className="flex items-start justify-between gap-2 border-b border-border/70 px-4 py-3">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-foreground">
                    {note?.title ?? selectedSlug}
                  </h2>
                  <p className="truncate font-mono text-2xs text-muted-foreground">
                    {selectedSlug}
                    {note
                      ? ` · ${uiText("{size} · {hits} hits", {
                          size: formatBytesKb(note.sizeBytes),
                          hits: note.hits30d,
                        })}`
                      : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={uiText("Close wiki note")}
                  onClick={() => selectNote(null)}
                >
                  <XIcon className="size-3.5" />
                </Button>
              </div>

              {noteQuery.isPending && !note ? (
                <div className="flex flex-1 items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
                  <Spinner className="size-4" />
                  <span>{uiText("Loading note...")}</span>
                </div>
              ) : noteQuery.error ? (
                <div className="space-y-2 p-4 text-xs">
                  <p className="text-destructive">{noteQuery.error}</p>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => noteQuery.refresh()}
                  >
                    {uiText("Retry")}
                  </Button>
                </div>
              ) : note ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 text-xs">
                  <div className="mb-3 flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                      {note.tier}
                    </span>
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 font-medium",
                        note.status === "superseded"
                          ? "border border-warning/40 bg-warning-surface/35 text-foreground"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {note.status}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                      {note.docType}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground tabular-nums">
                      {uiText("Verified: {date}", {
                        date: note.verifiedAt ?? uiText("unverified"),
                      })}
                    </span>
                  </div>

                  {note.entities.length > 0 ? (
                    <div className="mb-3 flex flex-wrap gap-1">
                      {keyedValues("entity", note.entities).map(({ key, value }) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setQuery(value)}
                          className="rounded-full border border-border/70 bg-background/70 px-2 py-0.5 text-2xs text-muted-foreground hover:border-primary/50 hover:text-foreground"
                        >
                          #{value}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="mb-3 flex flex-wrap items-center gap-1.5 border-y border-border/70 py-2.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={!canCommit || committing}
                      onClick={() =>
                        void runCommit({
                          action: "verify",
                          summary: uiText("Verified via Wiki Memory Hub"),
                        })
                      }
                    >
                      <CheckCircle2Icon className="size-3.5" />
                      {uiText("Mark verified")}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={editMode === "update" ? "secondary" : "outline"}
                      disabled={!canCommit || committing}
                      onClick={() => setEditMode(editMode === "update" ? "none" : "update")}
                    >
                      <PencilLineIcon className="size-3.5" />
                      {uiText("Update Current State")}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={editMode === "supersede" ? "secondary" : "outline"}
                      disabled={!canCommit || committing || note.status === "superseded"}
                      onClick={() => setEditMode(editMode === "supersede" ? "none" : "supersede")}
                    >
                      <ShieldAlertIcon className="size-3.5" />
                      {uiText("Mark superseded")}
                    </Button>
                  </div>

                  {editMode === "update" ? (
                    <div className="mb-3 space-y-2 rounded-lg border border-border/75 bg-background/75 p-3">
                      <Input
                        size="sm"
                        value={commitSummary}
                        placeholder={uiText("Short changelog summary (log.md)")}
                        onChange={(e) => setCommitSummary(e.currentTarget.value)}
                      />
                      <textarea
                        rows={3}
                        value={claimsInput}
                        placeholder={uiText("New Current State bullet claims (one per line)")}
                        onChange={(e) => setClaimsInput(e.currentTarget.value)}
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setEditMode("none")}
                        >
                          {uiText("Cancel")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          disabled={committing || !commitSummary.trim() || !claimsInput.trim()}
                          onClick={() =>
                            void runCommit({
                              action: "update_current",
                              summary: commitSummary.trim(),
                              newClaims: claimsInput
                                .split("\n")
                                .map((line) => line.trim())
                                .filter((line) => line.length > 0),
                            })
                          }
                        >
                          {uiText("Commit update")}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {editMode === "supersede" ? (
                    <div className="mb-3 space-y-2 rounded-lg border border-warning/40 bg-warning-surface/25 p-3">
                      <Input
                        size="sm"
                        value={supersededByInput}
                        placeholder={uiText("Replacement note slug (e.g. new_service_guide)")}
                        onChange={(e) => setSupersededByInput(e.currentTarget.value)}
                      />
                      <Input
                        size="sm"
                        value={commitSummary}
                        placeholder={uiText("Why this entry is superseded")}
                        onChange={(e) => setCommitSummary(e.currentTarget.value)}
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setEditMode("none")}
                        >
                          {uiText("Cancel")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          disabled={
                            committing || !supersededByInput.trim() || !commitSummary.trim()
                          }
                          onClick={() =>
                            void runCommit({
                              action: "supersede",
                              summary: commitSummary.trim(),
                              supersededBy: supersededByInput.trim(),
                            })
                          }
                        >
                          {uiText("Confirm supersede")}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {note.backlinks.length > 0 ? (
                    <div className="mb-3 space-y-1">
                      <p className="font-medium text-muted-foreground">
                        {uiText("Backlinks ({count})", { count: note.backlinks.length })}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {note.backlinks.map((bl) => (
                          <Button
                            key={`${bl.slug}:${bl.kind}`}
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => selectNote(bl.slug)}
                          >
                            {bl.title}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="rounded-lg border border-border/70 bg-background/70 p-3">
                    <ChatMarkdown
                      text={note.content}
                      cwd={undefined}
                      environmentId={props.environmentId}
                    />
                  </div>
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
