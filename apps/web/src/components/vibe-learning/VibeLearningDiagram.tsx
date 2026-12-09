import type {
  VibeLearningCompareBlock,
  VibeLearningDrawBlock,
  VibeLearningFormulaBlock,
  VibeLearningInstanceBlock,
  VibeLearningStepsBlock,
} from "@t3tools/contracts";
import {
  BookmarkCheckIcon,
  BookmarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Maximize2Icon,
} from "lucide-react";
import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useUiText } from "~/i18n/useUiText";
import { cn } from "~/lib/utils";

import { applySvgStepState, countSvgSteps, sanitizeVibeSvg } from "./vibeLearningSvg";

const MathTypeset = lazy(() => import("~/components/chat/MathTypeset"));

type DiagramViewBlock =
  | VibeLearningDrawBlock
  | VibeLearningStepsBlock
  | VibeLearningCompareBlock
  | VibeLearningInstanceBlock
  | VibeLearningFormulaBlock;

function SvgCanvas(props: {
  readonly svg: string;
  readonly activeStep?: number | undefined;
  readonly alt?: string | undefined;
  readonly className?: string | undefined;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mountedSvgRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts DOMPurify-sanitized SVG fragment and syncs step visibility directly on DOM elements
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (mountedSvgRef.current !== props.svg || host.childElementCount === 0) {
      const fragment = sanitizeVibeSvg(props.svg);
      if (!fragment) {
        mountedSvgRef.current = null;
        host.replaceChildren();
        return;
      }
      host.replaceChildren(fragment);
      mountedSvgRef.current = props.svg;
    }
    if (props.activeStep !== undefined) {
      applySvgStepState(host, props.activeStep);
    }
  }, [props.svg, props.activeStep]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={props.alt}
      className={cn("vl-svg w-full overflow-x-auto", props.className)}
    />
  );
}

function DiagramCardChrome(props: {
  readonly title?: string | undefined;
  readonly alt?: string | undefined;
  readonly kept?: boolean | undefined;
  readonly onToggleKeep?: (() => void) | undefined;
  readonly onZoom?: (() => void) | undefined;
  readonly children: React.ReactNode;
}) {
  const uiText = useUiText();
  return (
    <div className="bg-card/70 overflow-hidden rounded-xl border border-border/80">
      <div className="bg-muted/35 flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-foreground">
            {props.title ?? uiText("Diagram")}
          </p>
          {props.alt ? (
            <p className="truncate text-2xs text-muted-foreground">{props.alt}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {props.onToggleKeep ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={props.kept ? "secondary" : "ghost"}
                    aria-label={
                      props.kept
                        ? uiText("Remove from mental models")
                        : uiText("Save to mental models")
                    }
                    data-vl-keep-toggle=""
                    onClick={props.onToggleKeep}
                  />
                }
              >
                {props.kept ? (
                  <BookmarkCheckIcon className="size-3.5 text-primary" />
                ) : (
                  <BookmarkIcon className="size-3.5" />
                )}
              </TooltipTrigger>
              <TooltipPopup side="bottom">
                {props.kept ? uiText("Saved in mental models") : uiText("Save to mental models")}
              </TooltipPopup>
            </Tooltip>
          ) : null}
          {props.onZoom ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={uiText("Expand diagram")}
                    onClick={props.onZoom}
                  />
                }
              >
                <Maximize2Icon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="bottom">{uiText("Expand diagram")}</TooltipPopup>
            </Tooltip>
          ) : null}
        </div>
      </div>
      <div className="p-3">{props.children}</div>
    </div>
  );
}

function StepsDiagram(props: {
  readonly block: VibeLearningStepsBlock;
  readonly onToggleKeep?: (() => void) | undefined;
}) {
  const uiText = useUiText();
  const [step, setStep] = useState(1);
  const [zoomed, setZoomed] = useState(false);

  const total = countSvgSteps(props.block.svg, props.block.steps.length);
  const clampedStep = Math.min(Math.max(1, step), total);
  const currentItem = props.block.steps[clampedStep - 1];
  const currentSvg = currentItem?.svg ?? props.block.svg ?? "";
  const isSingleUnifiedSvg = currentItem?.svg === undefined && Boolean(props.block.svg);
  const hasInlineSay = Boolean(currentSvg && /\bdata-say\s*=/i.test(currentSvg));
  const stepCaption = currentItem?.md ?? (!hasInlineSay ? currentItem?.say : undefined);

  const controls = (
    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/50 pt-2">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={clampedStep <= 1}
          data-vl-step-prev=""
          onClick={() => setStep((current) => Math.max(1, current - 1))}
        >
          <ChevronLeftIcon className="size-3.5" />
          {uiText("Previous")}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={clampedStep >= total}
          data-vl-step-next=""
          onClick={() => setStep((current) => Math.min(total, current + 1))}
        >
          {uiText("Next")}
          <ChevronRightIcon className="size-3.5" />
        </Button>
      </div>
      <div className="flex items-center gap-1.5">
        <div className="flex items-center gap-1">
          {Array.from({ length: total }, (_, idx) => {
            const page = idx + 1;
            const active = page === clampedStep;
            return (
              <button
                key={page}
                type="button"
                aria-label={uiText("Step {count}", { count: page })}
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  active
                    ? "w-4 bg-primary"
                    : "w-1.5 bg-muted-foreground/35 hover:bg-muted-foreground/60",
                )}
                onClick={() => setStep(page)}
              />
            );
          })}
        </div>
        <span className="text-2xs text-muted-foreground tabular-nums">
          {clampedStep}/{total}
        </span>
      </div>
    </div>
  );

  return (
    <>
      <div
        tabIndex={0}
        className="outline-none"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            setStep((current) => Math.max(1, current - 1));
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            setStep((current) => Math.min(total, current + 1));
          }
        }}
      >
        <DiagramCardChrome
          title={props.block.title}
          alt={props.block.alt}
          kept={Boolean(props.block.keptAt)}
          onToggleKeep={props.onToggleKeep}
          onZoom={() => setZoomed(true)}
        >
          {stepCaption ? (
            <p className="mb-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
              {stepCaption}
            </p>
          ) : null}
          {currentSvg ? (
            <SvgCanvas
              svg={currentSvg}
              activeStep={isSingleUnifiedSvg ? clampedStep : undefined}
              alt={props.block.alt ?? props.block.title}
            />
          ) : null}
          {total > 1 ? controls : null}
        </DiagramCardChrome>
      </div>
      <Dialog open={zoomed} onOpenChange={setZoomed}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{props.block.title ?? uiText("Diagram")}</DialogTitle>
          </DialogHeader>
          <div className="p-4 pt-2">
            {stepCaption ? (
              <p className="mb-3 rounded-md bg-muted/50 px-3 py-2 text-sm text-foreground">
                {stepCaption}
              </p>
            ) : null}
            {currentSvg ? (
              <SvgCanvas
                svg={currentSvg}
                activeStep={isSingleUnifiedSvg ? clampedStep : undefined}
                alt={props.block.alt ?? props.block.title}
              />
            ) : null}
            {total > 1 ? controls : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function DrawDiagram(props: {
  readonly block: VibeLearningDrawBlock;
  readonly onToggleKeep?: (() => void) | undefined;
}) {
  const uiText = useUiText();
  const [zoomed, setZoomed] = useState(false);
  return (
    <>
      <DiagramCardChrome
        title={props.block.title}
        alt={props.block.alt}
        kept={Boolean(props.block.keptAt)}
        onToggleKeep={props.onToggleKeep}
        onZoom={() => setZoomed(true)}
      >
        <SvgCanvas svg={props.block.svg} alt={props.block.alt ?? props.block.title} />
      </DiagramCardChrome>
      <Dialog open={zoomed} onOpenChange={setZoomed}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{props.block.title ?? uiText("Diagram")}</DialogTitle>
          </DialogHeader>
          <div className="p-4 pt-2">
            <SvgCanvas svg={props.block.svg} alt={props.block.alt ?? props.block.title} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function keyedStrings<T>(
  items: ReadonlyArray<T>,
  baseKey: (item: T) => string,
): ReadonlyArray<{ readonly key: string; readonly item: T }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = baseKey(item);
    const next = (counts.get(base) ?? 0) + 1;
    counts.set(base, next);
    return { key: `${base}:${next}`, item };
  });
}

function CompareView(props: { readonly block: VibeLearningCompareBlock }) {
  const uiText = useUiText();
  const headerItems = keyedStrings(props.block.items, (item) => item.name);
  const rows = keyedStrings(props.block.rows, (row) => row.aspect);
  return (
    <DiagramCardChrome title={props.block.title ?? uiText("Comparison")} alt={props.block.alt}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border/70">
              <th className="py-1.5 pr-3 font-medium text-muted-foreground" />
              {headerItems.map(({ key, item }) => (
                <th key={key} className="px-2 py-1.5 font-semibold text-foreground">
                  {item.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {rows.map(({ key, item: row }) => {
              const cells = keyedStrings(row.values, (value) => value);
              return (
                <tr key={key}>
                  <td className="py-1.5 pr-3 font-medium text-muted-foreground">{row.aspect}</td>
                  {cells.map(({ key: cellKey, item: value }) => (
                    <td key={cellKey} className="px-2 py-1.5 text-foreground/90">
                      {value}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {props.block.bottom ? (
        <p className="mt-2.5 rounded-md bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-foreground">
          {props.block.bottom}
        </p>
      ) : null}
    </DiagramCardChrome>
  );
}

function InstanceView(props: { readonly block: VibeLearningInstanceBlock }) {
  const uiText = useUiText();
  const marksByLine = new Map((props.block.marks ?? []).map((mark) => [mark.line, mark.note]));
  const lines = props.block.code !== undefined ? props.block.code.split(/\r?\n/) : [];
  const kvRows = props.block.rows ? keyedStrings(props.block.rows, (row) => row.label) : [];
  return (
    <DiagramCardChrome title={props.block.title ?? uiText("Example")} alt={props.block.alt}>
      {lines.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border/70 bg-background/80 p-2 font-mono text-xs">
          {lines.map((line, index) => {
            const lineNumber = index + 1;
            const note = marksByLine.get(lineNumber);
            return (
              <div
                key={lineNumber}
                className={cn(
                  "flex items-baseline gap-2.5 rounded px-1.5 py-0.5",
                  note !== undefined ? "bg-warning-surface/60" : "",
                )}
              >
                <span className="w-5 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
                  {lineNumber}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre text-foreground">{line || " "}</span>
                {note !== undefined ? (
                  <span className="shrink-0 rounded bg-warning-surface px-1.5 py-0.5 font-sans text-2xs font-medium text-foreground">
                    {note}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {kvRows.length > 0 ? (
        <dl className="divide-y divide-border/50 text-xs">
          {kvRows.map(({ key, item: row }) => (
            <div key={key} className="flex items-center justify-between gap-3 py-1.5">
              <dt className="font-medium text-muted-foreground">{row.label}</dt>
              <dd className="font-mono text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </DiagramCardChrome>
  );
}

function FormulaView(props: { readonly block: VibeLearningFormulaBlock }) {
  const uiText = useUiText();
  const parts = props.block.parts ? keyedStrings(props.block.parts, (part) => part.sym) : [];
  return (
    <DiagramCardChrome title={props.block.title ?? uiText("Formula")} alt={props.block.alt}>
      <div className="chat-markdown-math-display overflow-x-auto rounded-lg bg-background/70 px-3 py-2 text-center">
        <Suspense fallback={<code className="text-xs">{props.block.tex}</code>}>
          <MathTypeset
            tex={props.block.tex}
            display
            fallback={<code className="text-xs">{props.block.tex}</code>}
          />
        </Suspense>
      </div>
      {parts.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {parts.map(({ key, item: part }) => (
            <span
              key={key}
              className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/60 px-2 py-0.5 text-2xs"
            >
              <code className="font-semibold text-primary">{part.sym}</code>
              <span className="text-muted-foreground">= {part.means}</span>
            </span>
          ))}
        </div>
      ) : null}
      {props.block.read ? (
        <p className="mt-2 text-xs text-muted-foreground">{props.block.read}</p>
      ) : null}
    </DiagramCardChrome>
  );
}

export function VibeLearningDiagram(props: {
  readonly block: DiagramViewBlock;
  readonly onToggleKeep?: (() => void) | undefined;
}) {
  switch (props.block.kind) {
    case "steps":
      return <StepsDiagram block={props.block} onToggleKeep={props.onToggleKeep} />;
    case "draw":
      return <DrawDiagram block={props.block} onToggleKeep={props.onToggleKeep} />;
    case "compare":
      return <CompareView block={props.block} />;
    case "instance":
      return <InstanceView block={props.block} />;
    case "formula":
      return <FormulaView block={props.block} />;
  }
}
