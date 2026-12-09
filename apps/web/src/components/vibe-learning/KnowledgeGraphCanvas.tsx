import type { VibeLearningKnowledgeEdge, VibeLearningKnowledgeNode } from "@t3tools/contracts";
import { ExpandIcon, PaletteIcon, RotateCcwIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Sigma from "sigma";

import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { useUiText } from "~/i18n/useUiText";
import { observeResize } from "~/lib/observeResize";

import {
  buildKnowledgeGraphAnalysis,
  type GraphColorMode,
  type KnowledgeGraphEdgeAttrs,
  type KnowledgeGraphNodeAttrs,
} from "./knowledgeGraphLayout";

interface SigmaGraphFocusState {
  readonly focusId: string | null;
  readonly selectedId: string | null;
}

function supportsWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export function KnowledgeGraphCanvas(props: {
  readonly nodes: ReadonlyArray<VibeLearningKnowledgeNode>;
  readonly edges: ReadonlyArray<VibeLearningKnowledgeEdge>;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
}) {
  const uiText = useUiText();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const [colorMode, setColorMode] = useState<GraphColorMode>("domain");
  const [layoutSeed, setLayoutSeed] = useState(0);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [webglReady, setWebglReady] = useState(() => supportsWebGL());

  const containerRef = useRef<HTMLDivElement>(null);
  const sigmaRef = useRef<Sigma<
    KnowledgeGraphNodeAttrs,
    KnowledgeGraphEdgeAttrs,
    Record<string, never>,
    {},
    {},
    SigmaGraphFocusState
  > | null>(null);
  const handleSelectNode = useStableCallback((nodeId: string | null) => {
    props.onSelectNode(nodeId);
  });

  const analysis = buildKnowledgeGraphAnalysis({
    nodes: props.nodes,
    edges: props.edges,
    colorMode,
    isDark,
    layoutSeed,
  });

  // Mount Sigma WebGL instance whenever topology or theme changes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts external Sigma WebGL renderer and falls back to SVG when WebGL is unavailable
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !webglReady || analysis.graph.order === 0) return;

    const labelColor = isDark ? "#e2e8f0" : "#0f172a";
    const dimmedColor = isDark ? "rgba(100,116,139,0.22)" : "rgba(148,163,184,0.28)";

    let renderer: Sigma<
      KnowledgeGraphNodeAttrs,
      KnowledgeGraphEdgeAttrs,
      Record<string, never>,
      {},
      {},
      SigmaGraphFocusState
    > | null = null;
    try {
      renderer = new Sigma<
        KnowledgeGraphNodeAttrs,
        KnowledgeGraphEdgeAttrs,
        Record<string, never>,
        {},
        {},
        SigmaGraphFocusState
      >(analysis.graph, container, {
        settings: {
          renderEdgeLabels: false,
          labelDensity: 0.7,
          labelGridCellSize: 90,
          minCameraRatio: 0.15,
          maxCameraRatio: 4,
        },
        customGraphState: {
          focusId: null,
          selectedId: null,
        },
        nodeReducer: (node, data, _attrs, _nodeState, graphState, graph) => {
          const focusId = graphState.focusId;
          const selectedId = graphState.selectedId;
          if (!focusId || !graph.hasNode(focusId)) {
            return {
              ...data,
              labelColor,
              labelSize: 12,
              highlighted: node === selectedId,
            };
          }
          if (node === focusId || graph.areNeighbors(focusId, node)) {
            return {
              ...data,
              labelColor,
              labelSize: 12,
              highlighted: node === selectedId || node === focusId,
              zIndex: node === focusId ? 2 : 1,
            };
          }
          return {
            ...data,
            color: dimmedColor,
            label: null,
            labelVisibility: "hidden",
            zIndex: 0,
          };
        },
        edgeReducer: (edge, data, _attrs, _edgeState, graphState, graph) => {
          const focusId = graphState.focusId;
          if (!focusId || !graph.hasNode(focusId)) return data;
          const [source, target] = graph.extremities(edge);
          if (source === focusId || target === focusId) {
            return { ...data, size: Math.max(data.size, 2.2), zIndex: 2 };
          }
          return { ...data, visibility: "hidden" };
        },
      });
    } catch {
      queueMicrotask(() => setWebglReady(false));
      return;
    }

    sigmaRef.current = renderer;
    renderer.on("clickNode", ({ node }) => {
      handleSelectNode(node);
    });
    renderer.on("clickStage", () => {
      handleSelectNode(null);
    });
    renderer.on("enterNode", ({ node }) => {
      setHoveredNodeId(node);
      container.style.cursor = "pointer";
    });
    renderer.on("leaveNode", () => {
      setHoveredNodeId(null);
      container.style.cursor = "grab";
    });

    const stopObserving = observeResize(container, () => {
      renderer?.refresh();
    });

    return () => {
      stopObserving();
      renderer?.kill();
      if (sigmaRef.current === renderer) sigmaRef.current = null;
    };
  }, [analysis.graph, handleSelectNode, isDark, webglReady]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes focus and selection into external Sigma WebGL graph state
  useEffect(() => {
    const renderer = sigmaRef.current;
    if (!renderer) return;
    renderer.setGraphState({
      focusId: hoveredNodeId ?? props.selectedNodeId,
      selectedId: props.selectedNodeId,
    });
    renderer.refresh();
  }, [hoveredNodeId, props.selectedNodeId]);

  const zoom = (ratio: number) => {
    const camera = sigmaRef.current?.getCamera();
    if (!camera) return;
    void camera.animate(
      { ratio: Math.max(0.15, Math.min(4, camera.getState().ratio * ratio)) },
      { duration: 180 },
    );
  };

  const resetCamera = () => {
    const camera = sigmaRef.current?.getCamera();
    if (!camera) return;
    void camera.animate({ x: 0.5, y: 0.5, ratio: 1 }, { duration: 220 });
  };

  if (props.nodes.length === 0) {
    return (
      <div className="flex h-full min-h-80 items-center justify-center rounded-xl border border-dashed border-border/70 bg-card/30 p-6 text-center text-sm text-muted-foreground">
        {uiText(
          "Save concepts from Vibe Learning or extract your history to grow the knowledge graph.",
        )}
      </div>
    );
  }

  const nextColorMode: GraphColorMode =
    colorMode === "domain" ? "cluster" : colorMode === "cluster" ? "mastery" : "domain";

  return (
    <div className="relative h-full min-h-[460px] w-full overflow-hidden rounded-xl border border-border/75 bg-card/40">
      <div className="pointer-events-auto absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5 rounded-lg border border-border/70 bg-background/85 p-1 backdrop-blur-sm">
        <Button type="button" size="xs" variant="ghost" onClick={() => setColorMode(nextColorMode)}>
          <PaletteIcon className="size-3.5" />
          {colorMode === "domain"
            ? uiText("Color: Domain")
            : colorMode === "cluster"
              ? uiText("Color: Community")
              : uiText("Color: Mastery")}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setLayoutSeed((n) => n + 1)}>
          <RotateCcwIcon className="size-3.5" />
          {uiText("Re-layout")}
        </Button>
      </div>

      {webglReady ? (
        <div className="pointer-events-auto absolute right-3 bottom-3 z-10 flex items-center gap-1 rounded-lg border border-border/70 bg-background/85 p-1 backdrop-blur-sm">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={uiText("Zoom in")}
            onClick={() => zoom(0.75)}
          >
            <ZoomInIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={uiText("Zoom out")}
            onClick={() => zoom(1.33)}
          >
            <ZoomOutIcon className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={uiText("Fit graph")}
            onClick={resetCamera}
          >
            <ExpandIcon className="size-3.5" />
          </Button>
        </div>
      ) : null}

      {webglReady ? (
        <div ref={containerRef} className="h-full w-full" data-vl-sigma-canvas="" />
      ) : (
        <FallbackSvgGraph
          analysis={analysis}
          selectedNodeId={props.selectedNodeId}
          onSelectNode={props.onSelectNode}
        />
      )}
    </div>
  );
}

function FallbackSvgGraph(props: {
  readonly analysis: ReturnType<typeof buildKnowledgeGraphAnalysis>;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
}) {
  const { graph } = props.analysis;
  const nodeEntries = graph.mapNodes((id, attrs) => ({ id, ...attrs }));
  const xs = nodeEntries.map((n) => n.x);
  const ys = nodeEntries.map((n) => n.y);
  const minX = Math.min(...xs, -10);
  const maxX = Math.max(...xs, 10);
  const minY = Math.min(...ys, -10);
  const maxY = Math.max(...ys, 10);
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);

  const projectX = (x: number) => 60 + ((x - minX) / spanX) * 680;
  const projectY = (y: number) => 60 + ((y - minY) / spanY) * 380;

  return (
    <svg
      viewBox="0 0 800 500"
      className="h-full w-full select-none"
      data-vl-svg-graph-fallback=""
      onClick={() => props.onSelectNode(null)}
    >
      {graph.mapEdges((edgeId, attrs, source, target) => {
        const from = graph.getNodeAttributes(source);
        const to = graph.getNodeAttributes(target);
        return (
          <line
            key={edgeId}
            x1={projectX(from.x)}
            y1={projectY(from.y)}
            x2={projectX(to.x)}
            y2={projectY(to.y)}
            stroke={attrs.color}
            strokeWidth={attrs.size}
          />
        );
      })}
      {nodeEntries.map((node) => {
        const cx = projectX(node.x);
        const cy = projectY(node.y);
        const selected = props.selectedNodeId === node.id;
        return (
          <g
            key={node.id}
            className="cursor-pointer"
            onClick={(event) => {
              event.stopPropagation();
              props.onSelectNode(node.id);
            }}
          >
            <circle
              cx={cx}
              cy={cy}
              r={Math.max(7, node.size * 0.9)}
              fill={node.color}
              stroke={selected ? "currentColor" : "transparent"}
              strokeWidth={selected ? 2.5 : 0}
            />
            <text
              x={cx}
              y={cy + Math.max(7, node.size * 0.9) + 14}
              textAnchor="middle"
              fill="currentColor"
              fontSize={12}
            >
              {node.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
