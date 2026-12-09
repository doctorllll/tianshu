import type {
  VibeLearningKnowledgeEdge,
  VibeLearningKnowledgeNode,
  VibeLearningMastery,
} from "@t3tools/contracts";
import { MultiDirectedGraph } from "graphology";
import louvain from "graphology-communities-louvain";
import forceAtlas2 from "graphology-layout-forceatlas2";

export type GraphColorMode = "domain" | "cluster" | "mastery";

export interface KnowledgeGraphNodeAttrs {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly color: string;
  readonly domain: string;
  readonly mastery: VibeLearningMastery;
  readonly clusterId: number;
  readonly degree: number;
}

export interface KnowledgeGraphEdgeAttrs {
  readonly label: string;
  readonly color: string;
  readonly size: number;
  readonly kind: VibeLearningKnowledgeEdge["kind"];
}

export interface NearDuplicateSuggestion {
  readonly a: VibeLearningKnowledgeNode;
  readonly b: VibeLearningKnowledgeNode;
  readonly score: number;
}

export interface KnowledgeGraphAnalysis {
  readonly graph: MultiDirectedGraph<
    KnowledgeGraphNodeAttrs,
    KnowledgeGraphEdgeAttrs,
    Record<string, never>
  >;
  readonly clusters: ReadonlyArray<{
    readonly clusterId: number;
    readonly nodeIds: ReadonlyArray<string>;
  }>;
  readonly orphanNodeIds: ReadonlyArray<string>;
  readonly nearDuplicates: ReadonlyArray<NearDuplicateSuggestion>;
  readonly domains: ReadonlyArray<string>;
}

const CLUSTER_PALETTE_DARK = [
  "#60a5fa",
  "#34d399",
  "#fbbf24",
  "#f472b6",
  "#a78bfa",
  "#38bdf8",
  "#fb7185",
  "#4ade80",
];

const CLUSTER_PALETTE_LIGHT = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#0284c7",
  "#e11d48",
  "#16a34a",
];

function masteryHex(mastery: VibeLearningMastery, dark: boolean): string {
  if (mastery === "mastered") return dark ? "#34d399" : "#059669";
  if (mastery === "understood") return dark ? "#60a5fa" : "#2563eb";
  return dark ? "#fbbf24" : "#d97706";
}

function edgeHex(kind: VibeLearningKnowledgeEdge["kind"], dark: boolean): string {
  switch (kind) {
    case "prerequisite":
      return dark ? "rgba(251, 191, 36, 0.55)" : "rgba(217, 119, 6, 0.5)";
    case "extends":
      return dark ? "rgba(96, 165, 250, 0.55)" : "rgba(37, 99, 235, 0.5)";
    case "contrast":
      return dark ? "rgba(244, 114, 182, 0.55)" : "rgba(219, 39, 119, 0.5)";
    default:
      return dark ? "rgba(148, 163, 184, 0.4)" : "rgba(100, 116, 139, 0.42)";
  }
}

function hashIndex(text: string, mod: number): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % mod;
}

function normalizeTitleKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()（）【】「」"'""'']/g, "")
    .replace(/\s+/g, " ");
}

function tokenizeTitle(value: string): ReadonlySet<string> {
  const out = new Set<string>();
  const lower = value.toLowerCase();
  for (const tok of lower.match(/[a-z0-9][a-z0-9_.-]{1,}/g) ?? []) {
    out.add(tok);
  }
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (run.length === 1) {
      out.add(run);
      continue;
    }
    for (let i = 0; i <= run.length - 2; i += 1) {
      out.add(run.slice(i, i + 2));
    }
  }
  return out;
}

function detectNearDuplicateNodes(
  nodes: ReadonlyArray<VibeLearningKnowledgeNode>,
): ReadonlyArray<NearDuplicateSuggestion> {
  const suggestions: NearDuplicateSuggestion[] = [];
  const entries = nodes.map((node) => ({
    node,
    keys: new Set([node.title, ...node.aliases].map(normalizeTitleKey).filter(Boolean)),
    tokens: tokenizeTitle(`${node.title} ${node.aliases.join(" ")}`),
  }));

  for (let i = 0; i < entries.length; i += 1) {
    const left = entries[i]!;
    for (let j = i + 1; j < entries.length; j += 1) {
      const right = entries[j]!;
      let exactAliasHit = false;
      for (const k of left.keys) {
        if (right.keys.has(k)) {
          exactAliasHit = true;
          break;
        }
      }
      if (exactAliasHit) {
        suggestions.push({ a: left.node, b: right.node, score: 1 });
        continue;
      }
      if (left.tokens.size === 0 || right.tokens.size === 0) continue;
      let shared = 0;
      for (const tok of left.tokens) {
        if (right.tokens.has(tok)) shared += 1;
      }
      const union = left.tokens.size + right.tokens.size - shared;
      const jaccard = union > 0 ? shared / union : 0;
      if (jaccard >= 0.65) {
        suggestions.push({ a: left.node, b: right.node, score: jaccard });
      }
    }
  }
  return suggestions.sort((x, y) => y.score - x.score);
}

/**
 * Builds a deterministic Graphology graph with Louvain communities and ForceAtlas2 coordinates
 * ready for Sigma WebGL rendering and structural knowledge health inspection.
 */
export function buildKnowledgeGraphAnalysis(input: {
  readonly nodes: ReadonlyArray<VibeLearningKnowledgeNode>;
  readonly edges: ReadonlyArray<VibeLearningKnowledgeEdge>;
  readonly colorMode: GraphColorMode;
  readonly isDark: boolean;
  readonly layoutSeed?: number;
}): KnowledgeGraphAnalysis {
  const graph = new MultiDirectedGraph<
    KnowledgeGraphNodeAttrs,
    KnowledgeGraphEdgeAttrs,
    Record<string, never>
  >();
  const palette = input.isDark ? CLUSTER_PALETTE_DARK : CLUSTER_PALETTE_LIGHT;

  const domainIndex = new Map<string, number>();
  const domains: string[] = [];
  for (const node of input.nodes) {
    const domain = node.domain || "General knowledge";
    if (!domainIndex.has(domain)) {
      domainIndex.set(domain, domains.length);
      domains.push(domain);
    }
  }

  const count = Math.max(input.nodes.length, 1);
  const angleOffset = (input.layoutSeed ?? 0) * 0.618;
  input.nodes.forEach((node, index) => {
    const angle = angleOffset + (2 * Math.PI * index) / count;
    const radius = 10 + (index % 3) * 3;
    const domIdx = domainIndex.get(node.domain || "General knowledge") ?? 0;
    graph.addNode(node.id, {
      label: node.title,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      size: 7,
      color: palette[domIdx % palette.length]!,
      domain: node.domain || "General knowledge",
      mastery: node.mastery,
      clusterId: domIdx,
      degree: 0,
    });
  });

  for (const edge of input.edges) {
    if (!graph.hasNode(edge.fromId) || !graph.hasNode(edge.toId) || edge.fromId === edge.toId) {
      continue;
    }
    graph.addEdgeWithKey(edge.id, edge.fromId, edge.toId, {
      label: edge.kind,
      color: edgeHex(edge.kind, input.isDark),
      size: edge.kind === "prerequisite" ? 2 : 1.4,
      kind: edge.kind,
    });
  }

  // Run Louvain community detection when edges exist; otherwise group cleanly by domain.
  const clusterMap = new Map<string, number>();
  if (graph.size > 0 && graph.order > 1) {
    try {
      const detailed = louvain.detailed(graph, { resolution: 1 });
      for (const [nodeId, community] of Object.entries(detailed.communities)) {
        clusterMap.set(nodeId, community);
      }
    } catch {
      // Fallback to domain buckets if graph topology degenerates.
    }
  }

  if (graph.order > 1) {
    forceAtlas2.assign(graph, {
      iterations: graph.size > 0 ? 120 : 40,
      settings: {
        gravity: graph.size > 0 ? 0.6 : 1.5,
        scalingRatio: 4,
        barnesHutOptimize: graph.order > 80,
        slowDown: 2,
      },
    });
  } else if (graph.order === 1) {
    const only = input.nodes[0]!;
    graph.setNodeAttribute(only.id, "x", 0);
    graph.setNodeAttribute(only.id, "y", 0);
  }

  const orphanNodeIds: string[] = [];
  const clusterGroups = new Map<number, string[]>();

  for (const node of input.nodes) {
    const degree = graph.degree(node.id);
    if (degree === 0) orphanNodeIds.push(node.id);
    const clusterId =
      clusterMap.get(node.id) ?? domainIndex.get(node.domain || "General knowledge") ?? 0;
    const list = clusterGroups.get(clusterId) ?? [];
    list.push(node.id);
    clusterGroups.set(clusterId, list);

    const color =
      input.colorMode === "mastery"
        ? masteryHex(node.mastery, input.isDark)
        : input.colorMode === "cluster"
          ? palette[Math.abs(clusterId) % palette.length]!
          : palette[
              (domainIndex.get(node.domain || "General knowledge") ??
                hashIndex(node.domain, palette.length)) % palette.length
            ]!;

    const size = Math.min(18, 6.5 + Math.sqrt(degree + node.sources.length) * 2.4);
    graph.mergeNodeAttributes(node.id, {
      degree,
      clusterId,
      color,
      size,
    });
  }

  const clusters = Array.from(clusterGroups.entries())
    .map(([clusterId, nodeIds]) => ({ clusterId, nodeIds }))
    .sort((a, b) => b.nodeIds.length - a.nodeIds.length);

  return {
    graph,
    clusters,
    orphanNodeIds,
    nearDuplicates: detectNearDuplicateNodes(input.nodes),
    domains,
  };
}
