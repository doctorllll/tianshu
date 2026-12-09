import type {
  EnvironmentId,
  ModelSelection,
  ServerProvider,
  VibeLearningDomainSynthesis,
  VibeLearningKnowledgeNode,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowRightIcon,
  BookmarkCheckIcon,
  CompassIcon,
  DatabaseIcon,
  FolderSyncIcon,
  GraduationCapIcon,
  LayersIcon,
  NetworkIcon,
  RepeatIcon,
  SearchIcon,
  Settings2Icon,
  Wand2Icon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { SidebarInset } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";
import { resolveAppModelSelectionState } from "~/modelSelection";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  useVibeLearningKnowledge,
  useVibeLearningSessions,
  vibeLearning,
} from "~/state/vibeLearning";
import { useTextGenerationTargets } from "~/textGenerators";

import { ConceptDetailDrawer } from "./ConceptDetailDrawer";
import { KnowledgeGraphCanvas } from "./KnowledgeGraphCanvas";
import { buildKnowledgeGraphAnalysis } from "./knowledgeGraphLayout";
import { VibeLearningDiagram } from "./VibeLearningDiagram";
import { WikiMemoryWorkspace } from "./WikiMemoryWorkspace";

type HubTab = "graph" | "domains" | "health" | "memory";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

function keyedBlocks(prefix: string, blocks: VibeLearningDomainSynthesis["blocks"]) {
  const counts = new Map<string, number>();
  return blocks.map((block, index) => {
    const base = `${prefix}:${block.t}:${block.t === "text" ? "text" : block.kind}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: `${base}#${seen}`, index, block };
  });
}

function keyedStrings(prefix: string, items: ReadonlyArray<string>) {
  const counts = new Map<string, number>();
  return items.map((text, index) => {
    const base = `${prefix}:${text}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: `${base}#${seen}`, index, text };
  });
}

export function LearningHubPage() {
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null) return null;
  return <LearningHubContent environmentId={environmentId} />;
}

function LearningHubContent({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/learning" });
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? NO_PROVIDERS;
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const { nodes, edges, syntheses } = useVibeLearningKnowledge(environmentId);
  const sessions = useVibeLearningSessions(environmentId);

  const extractHistoryCmd = useAtomCommand(vibeLearning.extractHistory, { reportFailure: false });
  const synthesizeDomainCmd = useAtomCommand(vibeLearning.synthesizeDomain, {
    reportFailure: false,
  });
  const syncMarkdownCmd = useAtomCommand(vibeLearning.syncMarkdown, { reportFailure: false });
  const askCmd = useAtomCommand(vibeLearning.ask, { reportFailure: false });
  const startCmd = useAtomCommand(vibeLearning.start, { reportFailure: false });

  const targets = useTextGenerationTargets({
    environmentId,
    settings,
    providers,
    projectId: null,
    selections: [settings.vibeLearningModelSelection],
  });
  const fallbackModelSelection: ModelSelection =
    settings.vibeLearningModelSelection ??
    resolveAppModelSelectionState(settings, targets.providers);

  const [tab, setTab] = useState<HubTab>("graph");
  const [query, setQuery] = useState("");
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [masteryFilter, setMasteryFilter] = useState<string>("all");
  const [selectedNodeIdOverride, setSelectedNodeIdOverride] = useState<string | null | undefined>(
    undefined,
  );
  const [teachBackNode, setTeachBackNode] = useState<VibeLearningKnowledgeNode | null>(null);
  const [teachBackInput, setTeachBackInput] = useState("");
  const [teachBackSessionId, setTeachBackSessionId] = useState<string | null>(null);

  const selectedNodeId =
    selectedNodeIdOverride !== undefined ? selectedNodeIdOverride : (search.node ?? null);

  const selectNode = (nodeId: string | null) => {
    setSelectedNodeIdOverride(nodeId);
    void navigate({
      to: "/learning",
      search: nodeId ? { node: nodeId } : {},
      replace: true,
    });
  };

  const normalizedQuery = query.trim().toLowerCase();
  const filteredNodes = nodes.filter((node) => {
    if (domainFilter !== "all" && node.domain !== domainFilter) return false;
    if (masteryFilter !== "all" && node.mastery !== masteryFilter) return false;
    if (!normalizedQuery) return true;
    const haystack = [
      node.title,
      node.domain,
      node.summary,
      ...node.aliases,
      ...node.keyPoints,
      ...node.sources.map((s) => s.sourceTitle),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  const filteredNodeIds = new Set(filteredNodes.map((n) => n.id));
  const filteredEdges = edges.filter(
    (edge) => filteredNodeIds.has(edge.fromId) && filteredNodeIds.has(edge.toId),
  );

  const analysis = buildKnowledgeGraphAnalysis({
    nodes,
    edges,
    colorMode: "cluster",
    isDark,
  });

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null;
  const domainGroups = new Map<string, VibeLearningKnowledgeNode[]>();
  for (const node of filteredNodes) {
    const key = node.domain || uiText("General knowledge");
    const list = domainGroups.get(key) ?? [];
    list.push(node);
    domainGroups.set(key, list);
  }

  const unmasteredNodes = nodes.filter((n) => n.mastery === "introduced");
  const masteredCount = nodes.filter((n) => n.mastery === "mastered").length;
  const unsavedCompletedCount = sessions.filter((s) => {
    const primary = s.qas.find((q) => q.mode === "explain" && q.status === "completed");
    return Boolean(primary && !primary.knowledgeDraft?.savedNodeId);
  }).length;

  const teachBackSession = teachBackSessionId
    ? (sessions.find((s) => s.id === teachBackSessionId) ?? null)
    : null;
  const latestTeachBackQa = teachBackSession
    ? (teachBackSession.qas.findLast((q) => q.mode === "retell") ?? null)
    : null;

  const handleExtractHistory = () => {
    if (!environmentId) return;
    void extractHistoryCmd({ environmentId, input: {} }).then((res) => {
      if (res._tag === "Success") {
        toastManager.add({
          type: "success",
          title: uiText("History extracted into knowledge graph"),
          description: uiText("{created} created, {merged} merged, {skipped} skipped", {
            created: res.value.createdCount,
            merged: res.value.mergedCount,
            skipped: res.value.skippedCount,
          }),
        });
      }
    });
  };

  const handleSyncMarkdown = () => {
    if (!environmentId) return;
    if (!settings.vibeLearningMarkdownSyncDir?.trim()) {
      toastManager.add({
        type: "info",
        title: uiText("Set a Markdown folder first"),
        description: uiText(
          "Configure a Markdown [[wikilink]] sync folder in Vibe Learning settings.",
        ),
      });
      void navigate({ to: "/settings/threads" });
      return;
    }
    void syncMarkdownCmd({
      environmentId,
      input: { directory: settings.vibeLearningMarkdownSyncDir },
    }).then((res) => {
      if (res._tag === "Success") {
        toastManager.add({
          type: "success",
          title: uiText("Synced Markdown [[wikilinks]]"),
          description: uiText("{count} files written to {dir}", {
            count: res.value.writtenFiles,
            dir: res.value.directory,
          }),
        });
      }
    });
  };

  const openTeachBackForNode = (node: VibeLearningKnowledgeNode) => {
    setTeachBackNode(node);
    setTeachBackInput("");
    setTeachBackSessionId(node.sources[0]?.sessionId ?? null);
  };

  const submitTeachBack = () => {
    if (!environmentId || !teachBackNode || !teachBackInput.trim()) return;
    const text = teachBackInput.trim();
    setTeachBackInput("");
    const existingSessionId = teachBackNode.sources[0]?.sessionId;
    if (existingSessionId && sessions.some((s) => s.id === existingSessionId)) {
      setTeachBackSessionId(existingSessionId);
      void askCmd({
        environmentId,
        input: {
          sessionId: existingSessionId,
          question: text,
          mode: "retell",
          modelSelection: fallbackModelSelection,
        },
      });
      return;
    }
    void startCmd({
      environmentId,
      input: {
        sourceKind: "thread",
        sourceId: `concept:${teachBackNode.id}`,
        sourceTitle: teachBackNode.title,
        selectedText: `${teachBackNode.title}\n${teachBackNode.summary}`,
        surroundingContext: teachBackNode.keyPoints.join("\n"),
        question: text,
        modelSelection: fallbackModelSelection,
      },
    }).then((res) => {
      if (res._tag === "Success") {
        setTeachBackSessionId(res.value.sessionId);
      }
    });
  };

  const learnGap = (domain: string, gapTitle: string, gapReason: string) => {
    if (!environmentId) return;
    void startCmd({
      environmentId,
      input: {
        sourceKind: "thread",
        sourceId: `domain:${domain}`,
        sourceTitle: `${domain} · ${gapTitle}`,
        selectedText: `${gapTitle}（${domain}）`,
        surroundingContext: gapReason,
        modelSelection: fallbackModelSelection,
      },
    }).then((res) => {
      if (res._tag === "Success") {
        toastManager.add({
          type: "success",
          title: uiText("Started Vibe Learning for gap"),
          description: gapTitle,
        });
      }
    });
  };

  return (
    <SidebarInset className="flex h-full min-h-0 flex-col">
      <WorkspacePageHeader>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <GraduationCapIcon className="size-4 shrink-0 text-primary" />
          <h1 className="truncate text-sm font-semibold text-foreground">
            {uiText("Knowledge Graph")}
          </h1>
          <span className="hidden truncate text-xs text-muted-foreground sm:inline">
            {uiText("{nodes} concepts · {edges} links · {mastered} Feynman mastered", {
              nodes: nodes.length,
              edges: edges.length,
              mastered: masteredCount,
            })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {unsavedCompletedCount > 0 ? (
            <Button type="button" size="xs" variant="outline" onClick={handleExtractHistory}>
              <Wand2Icon className="size-3.5" />
              {uiText("Extract {count} history", { count: unsavedCompletedCount })}
            </Button>
          ) : null}
          {unmasteredNodes.length > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => openTeachBackForNode(unmasteredNodes[0]!)}
            >
              <RepeatIcon className="size-3.5" />
              {uiText("Weak-spot check ({count})", { count: unmasteredNodes.length })}
            </Button>
          ) : null}
          <Button type="button" size="xs" variant="outline" onClick={handleSyncMarkdown}>
            <FolderSyncIcon className="size-3.5" />
            {uiText("Sync Markdown")}
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={uiText("Vibe Learning settings")}
            onClick={() => void navigate({ to: "/settings/threads" })}
          >
            <Settings2Icon className="size-3.5" />
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2.5">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={tab === "graph" ? "secondary" : "ghost"}
            onClick={() => setTab("graph")}
          >
            <NetworkIcon className="size-3.5" />
            {uiText("Graph")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === "domains" ? "secondary" : "ghost"}
            onClick={() => setTab("domains")}
          >
            <LayersIcon className="size-3.5" />
            {uiText("Domains")}
            {analysis.domains.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums">
                {analysis.domains.length}
              </span>
            ) : null}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === "health" ? "secondary" : "ghost"}
            onClick={() => setTab("health")}
          >
            <ActivityIcon className="size-3.5" />
            {uiText("Health & Gaps")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === "memory" ? "secondary" : "ghost"}
            onClick={() => setTab("memory")}
          >
            <DatabaseIcon className="size-3.5" />
            {uiText("Wiki Memory")}
          </Button>
        </div>

        {tab === "memory" ? null : (
          <div className="ml-auto flex min-w-52 flex-1 items-center gap-2 sm:max-w-md">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              size="sm"
              value={query}
              placeholder={uiText("Search concepts, aliases, sources...")}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
            {analysis.domains.length > 1 ? (
              <select
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.currentTarget.value)}
                className="rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
              >
                <option value="all">{uiText("All domains")}</option>
                {analysis.domains.map((domain) => (
                  <option key={domain} value={domain}>
                    {domain}
                  </option>
                ))}
              </select>
            ) : null}
            <select
              value={masteryFilter}
              onChange={(e) => setMasteryFilter(e.currentTarget.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
            >
              <option value="all">{uiText("All mastery")}</option>
              <option value="introduced">{uiText("Introduced")}</option>
              <option value="understood">{uiText("Understood")}</option>
              <option value="mastered">{uiText("Feynman mastered")}</option>
            </select>
          </div>
        )}
      </div>

      {teachBackNode ? (
        <div className="border-b border-border/75 bg-muted/30 px-4 py-3 text-xs">
          <div className="mx-auto flex max-w-4xl flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                {uiText("Teach-back check: {title}", { title: teachBackNode.title })}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setTeachBackNode(null)}
              >
                {uiText("Close")}
              </Button>
            </div>
            <p className="text-muted-foreground">{teachBackNode.summary}</p>
            <div className="flex gap-2">
              <textarea
                rows={2}
                value={teachBackInput}
                placeholder={uiText("Explain this concept in your own words to verify mastery...")}
                className="min-w-0 flex-1 resize-none rounded-md border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
                onChange={(e) => setTeachBackInput(e.currentTarget.value)}
              />
              <Button
                type="button"
                size="sm"
                disabled={!teachBackInput.trim()}
                onClick={submitTeachBack}
              >
                {uiText("Compare my model")}
              </Button>
            </div>
            {latestTeachBackQa ? (
              <div className="space-y-2 rounded-lg border border-border/70 bg-background/80 p-3">
                {latestTeachBackQa.status === "streaming" ? (
                  <span className="inline-flex items-center gap-1.5 text-primary">
                    <Spinner className="size-3" />
                    {uiText("Checking your mental model...")}
                  </span>
                ) : null}
                {keyedBlocks(latestTeachBackQa.id, latestTeachBackQa.blocks).map(
                  ({ key, block }) =>
                    block.t === "text" ? (
                      <ChatMarkdown
                        key={key}
                        text={block.md}
                        cwd={undefined}
                        environmentId={environmentId}
                        isStreaming={latestTeachBackQa.status === "streaming"}
                      />
                    ) : (
                      <VibeLearningDiagram key={key} block={block} />
                    ),
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {tab === "memory" ? (
        <WikiMemoryWorkspace environmentId={environmentId} />
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          <div
            className={cn(
              "grid h-full min-h-0 gap-4",
              selectedNode ? "grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px]" : "grid-cols-1",
            )}
          >
            <div className="min-h-0 overflow-y-auto scrollbar-gutter-both">
              {tab === "graph" ? (
                <div className="h-full min-h-[460px]">
                  <KnowledgeGraphCanvas
                    nodes={filteredNodes}
                    edges={filteredEdges}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={selectNode}
                  />
                </div>
              ) : tab === "domains" ? (
                domainGroups.size === 0 ? (
                  <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border/70 text-sm text-muted-foreground">
                    {uiText("No matching concepts yet.")}
                  </div>
                ) : (
                  <div className="space-y-6 pb-6">
                    {Array.from(domainGroups.entries()).map(([domain, domainNodes]) => {
                      const syn = syntheses.find((s) => s.domain === domain);
                      return (
                        <section
                          key={domain}
                          className="space-y-3 rounded-xl border border-border/75 bg-card/35 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <GraduationCapIcon className="size-4 text-primary" />
                              <h2 className="text-sm font-semibold text-foreground">{domain}</h2>
                              <span className="rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground tabular-nums">
                                {uiText("{count} concepts", { count: domainNodes.length })}
                              </span>
                            </div>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={!environmentId || syn?.status === "streaming"}
                              onClick={() =>
                                environmentId
                                  ? void synthesizeDomainCmd({
                                      environmentId,
                                      input: { domain, modelSelection: fallbackModelSelection },
                                    })
                                  : undefined
                              }
                            >
                              {syn?.status === "streaming" ? (
                                <Spinner className="size-3" />
                              ) : (
                                <CompassIcon className="size-3.5" />
                              )}
                              {syn ? uiText("Refresh domain map") : uiText("Synthesize domain map")}
                            </Button>
                          </div>

                          {syn ? (
                            <div className="space-y-3 rounded-lg border border-border/70 bg-background/70 p-3 text-xs">
                              {syn.error ? <p className="text-destructive">{syn.error}</p> : null}
                              {syn.summary ? (
                                <p className="leading-relaxed text-foreground">{syn.summary}</p>
                              ) : null}
                              {keyedBlocks(syn.id, syn.blocks).map(({ key, block }) =>
                                block.t === "text" ? (
                                  <ChatMarkdown
                                    key={key}
                                    text={block.md}
                                    cwd={undefined}
                                    environmentId={environmentId}
                                    isStreaming={syn.status === "streaming"}
                                  />
                                ) : (
                                  <VibeLearningDiagram key={key} block={block} />
                                ),
                              )}
                              {syn.learningPath.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-muted-foreground">
                                    {uiText("Learning path:")}
                                  </span>
                                  {keyedStrings(`path:${syn.id}`, syn.learningPath).map(
                                    ({ key, index, text }) => {
                                      const targetNode = nodes.find(
                                        (n) => n.title.toLowerCase() === text.toLowerCase(),
                                      );
                                      return (
                                        <span key={key} className="inline-flex items-center gap-1">
                                          {index > 0 ? (
                                            <ArrowRightIcon className="size-3 text-muted-foreground" />
                                          ) : null}
                                          <button
                                            type="button"
                                            className="rounded border border-border/70 bg-card px-2 py-0.5 text-2xs hover:bg-accent"
                                            onClick={() =>
                                              targetNode ? selectNode(targetNode.id) : undefined
                                            }
                                          >
                                            {text}
                                          </button>
                                        </span>
                                      );
                                    },
                                  )}
                                </div>
                              ) : null}
                              {syn.gaps.length > 0 ? (
                                <div className="space-y-1.5">
                                  <span className="font-medium text-muted-foreground">
                                    {uiText("Detected knowledge gaps (click to learn):")}
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {syn.gaps.map((gap) => (
                                      <Button
                                        key={`${gap.title}:${gap.prerequisiteOf ?? ""}`}
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        onClick={() => learnGap(domain, gap.title, gap.reason)}
                                      >
                                        <BookmarkCheckIcon className="size-3 text-primary" />
                                        <span>{gap.title}</span>
                                      </Button>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          ) : null}

                          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                            {domainNodes.map((node) => {
                              const degree = edges.filter(
                                (e) => e.fromId === node.id || e.toId === node.id,
                              ).length;
                              return (
                                <button
                                  key={node.id}
                                  type="button"
                                  className={cn(
                                    "flex flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors",
                                    selectedNodeId === node.id
                                      ? "border-primary/60 bg-primary/8"
                                      : "border-border/70 bg-background/60 hover:bg-accent/50",
                                  )}
                                  onClick={() => selectNode(node.id)}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-xs font-semibold text-foreground">
                                      {node.title}
                                    </span>
                                    <span
                                      className={cn(
                                        "shrink-0 rounded px-1.5 py-0.5 text-2xs",
                                        node.mastery === "mastered"
                                          ? "bg-success/15 text-success"
                                          : node.mastery === "understood"
                                            ? "bg-primary/15 text-primary"
                                            : "bg-warning-surface text-foreground",
                                      )}
                                    >
                                      {node.mastery === "mastered"
                                        ? uiText("Feynman mastered")
                                        : node.mastery === "understood"
                                          ? uiText("Understood")
                                          : uiText("Introduced")}
                                    </span>
                                  </div>
                                  <p className="line-clamp-2 text-xs text-muted-foreground">
                                    {node.summary}
                                  </p>
                                  <span className="mt-auto text-2xs text-muted-foreground tabular-nums">
                                    {uiText("{links} links · {sources} sources", {
                                      links: degree,
                                      sources: node.sources.length,
                                    })}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="space-y-4 pb-6 text-xs">
                  <section className="space-y-2 rounded-xl border border-border/75 bg-card/35 p-4">
                    <h3 className="text-sm font-semibold text-foreground">
                      {uiText("Orphan concepts ({count})", {
                        count: analysis.orphanNodeIds.length,
                      })}
                    </h3>
                    <p className="text-muted-foreground">
                      {uiText(
                        "Concepts with no links yet. Click one to connect it to neighboring ideas.",
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {analysis.orphanNodeIds.length === 0 ? (
                        <span className="text-muted-foreground">
                          {uiText("Every concept is connected.")}
                        </span>
                      ) : (
                        analysis.orphanNodeIds.map((id) => {
                          const node = nodes.find((n) => n.id === id);
                          if (!node) return null;
                          return (
                            <Button
                              key={id}
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => selectNode(node.id)}
                            >
                              {node.title}
                            </Button>
                          );
                        })
                      )}
                    </div>
                  </section>

                  <section className="space-y-2 rounded-xl border border-border/75 bg-card/35 p-4">
                    <h3 className="text-sm font-semibold text-foreground">
                      {uiText("Needs Feynman teach-back ({count})", {
                        count: unmasteredNodes.length,
                      })}
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {unmasteredNodes.length === 0 ? (
                        <span className="text-muted-foreground">
                          {uiText("No unreviewed concepts right now.")}
                        </span>
                      ) : (
                        unmasteredNodes.map((node) => (
                          <Button
                            key={node.id}
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => openTeachBackForNode(node)}
                          >
                            <RepeatIcon className="size-3" />
                            {node.title}
                          </Button>
                        ))
                      )}
                    </div>
                  </section>

                  <section className="space-y-2 rounded-xl border border-border/75 bg-card/35 p-4">
                    <h3 className="text-sm font-semibold text-foreground">
                      {uiText("Potential duplicates ({count})", {
                        count: analysis.nearDuplicates.length,
                      })}
                    </h3>
                    {analysis.nearDuplicates.length === 0 ? (
                      <span className="text-muted-foreground">
                        {uiText("No duplicate concept candidates detected.")}
                      </span>
                    ) : (
                      <div className="space-y-1.5">
                        {analysis.nearDuplicates.map((pair) => (
                          <div
                            key={`${pair.a.id}:${pair.b.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2"
                          >
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                className="font-medium hover:underline"
                                onClick={() => selectNode(pair.a.id)}
                              >
                                {pair.a.title}
                              </button>
                              <span className="text-muted-foreground">vs</span>
                              <button
                                type="button"
                                className="font-medium hover:underline"
                                onClick={() => selectNode(pair.b.id)}
                              >
                                {pair.b.title}
                              </button>
                            </div>
                            <span className="text-2xs text-muted-foreground tabular-nums">
                              {Math.round(pair.score * 100)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              )}
            </div>

            {selectedNode && environmentId ? (
              <ConceptDetailDrawer
                environmentId={environmentId}
                node={selectedNode}
                allNodes={nodes}
                edges={edges}
                onSelectNode={selectNode}
                onStartTeachBack={openTeachBackForNode}
              />
            ) : null}
          </div>
        </div>
      )}
    </SidebarInset>
  );
}
