import DOMPurify from "dompurify";

export interface StepRange {
  readonly start: number;
  readonly end: number;
}

export interface SvgRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface SvgStepVisibilityItem {
  readonly id: number;
  readonly range: StepRange;
  readonly textRects: ReadonlyArray<SvgRect>;
}

export type SvgStepState = "visible" | "hidden";
export type SvgSayState = "active" | "dimmed" | "hidden";

let purifier: ReturnType<typeof DOMPurify> | null = null;

/** Parses `data-step="2"` or `data-step="2-4"` into an inclusive 1-based page range. */
export function parseStepRange(raw: string | null | undefined): StepRange | null {
  if (!raw) return null;
  const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(raw);
  if (!match) return null;
  const start = Number.parseInt(match[1]!, 10);
  const end = match[2] !== undefined ? Number.parseInt(match[2], 10) : Number.POSITIVE_INFINITY;
  if (!Number.isFinite(start) || start < 1 || (Number.isFinite(end) && end < start)) return null;
  return { start, end };
}

/** Parses `data-say="2"` into `{2, 2}` or `data-say="2-3"` into `{2, 3}`. */
export function parseSayRange(raw: string | null | undefined): StepRange | null {
  if (!raw) return null;
  const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(raw);
  if (!match) return null;
  const start = Number.parseInt(match[1]!, 10);
  const end = match[2] !== undefined ? Number.parseInt(match[2], 10) : start;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) return null;
  return { start, end };
}

/** Returns true when two text boxes overlap meaningfully rather than merely sitting on adjacent lines. */
export function rectsOverlapSubstantially(a: SvgRect, b: SvgRect): boolean {
  const wA = a.right - a.left;
  const hA = a.bottom - a.top;
  const wB = b.right - b.left;
  const hB = b.bottom - b.top;
  if (wA <= 0 || hA <= 0 || wB <= 0 || hB <= 0) return false;
  const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return (
    overlapW > 0 &&
    overlapH > 0 &&
    overlapH >= Math.min(hA, hB) * 0.35 &&
    overlapW >= Math.min(wA, wB) * 0.15
  );
}

function anyRectOverlaps(a: ReadonlyArray<SvgRect>, b: ReadonlyArray<SvgRect>): boolean {
  for (const rectA of a) {
    for (const rectB of b) {
      if (rectsOverlapSubstantially(rectA, rectB)) return true;
    }
  }
  return false;
}

/** Resolves step and caption visibility, hiding overlapped captions and superseded open-ended steps. */
export function resolveSvgStepVisibility(input: {
  readonly step: number;
  readonly stepItems: ReadonlyArray<SvgStepVisibilityItem>;
  readonly sayItems: ReadonlyArray<SvgStepVisibilityItem>;
  readonly isNested?: (aId: number, bId: number) => boolean;
}): {
  readonly stepStates: ReadonlyMap<number, SvgStepState>;
  readonly sayStates: ReadonlyMap<number, SvgSayState>;
} {
  const initialActiveSteps = input.stepItems.filter(
    (item) => input.step >= item.range.start && input.step <= item.range.end,
  );
  const stepStates = new Map<number, SvgStepState>();
  const visibleStepTextRects: SvgRect[] = [];

  for (const item of input.stepItems) {
    const isInitiallyActive = input.step >= item.range.start && input.step <= item.range.end;
    if (!isInitiallyActive) {
      stepStates.set(item.id, "hidden");
      continue;
    }
    const superseded =
      item.range.end === Number.POSITIVE_INFINITY &&
      item.textRects.length > 0 &&
      initialActiveSteps.some(
        (later) =>
          later.id !== item.id &&
          later.range.start > item.range.start &&
          later.textRects.length > 0 &&
          !input.isNested?.(item.id, later.id) &&
          anyRectOverlaps(item.textRects, later.textRects),
      );
    const state: SvgStepState = superseded ? "hidden" : "visible";
    stepStates.set(item.id, state);
    if (state === "visible") {
      visibleStepTextRects.push(...item.textRects);
    }
  }

  let singleSlotSayMode = false;
  for (let i = 0; i < input.sayItems.length && !singleSlotSayMode; i++) {
    const itemA = input.sayItems[i]!;
    for (let j = i + 1; j < input.sayItems.length; j++) {
      const itemB = input.sayItems[j]!;
      const distinctRange =
        itemA.range.start !== itemB.range.start || itemA.range.end !== itemB.range.end;
      if (distinctRange && anyRectOverlaps(itemA.textRects, itemB.textRects)) {
        singleSlotSayMode = true;
        break;
      }
    }
  }

  const sayStates = new Map<number, SvgSayState>();
  for (const item of input.sayItems) {
    if (input.step < item.range.start) {
      sayStates.set(item.id, "hidden");
    } else if (input.step <= item.range.end) {
      sayStates.set(item.id, "active");
    } else if (singleSlotSayMode || anyRectOverlaps(item.textRects, visibleStepTextRects)) {
      sayStates.set(item.id, "hidden");
    } else {
      sayStates.set(item.id, "dimmed");
    }
  }

  return { stepStates, sayStates };
}

/** Computes total step pages for a `steps` whiteboard block from its items and SVG markers. */
export function countSvgSteps(svg: string | undefined, declaredSteps: number): number {
  let maxStep = Math.max(1, declaredSteps);
  if (svg) {
    for (const match of svg.matchAll(/\bdata-(?:step|say)\s*=\s*"([^"]+)"/gi)) {
      const range = parseStepRange(match[1]);
      if (range) {
        maxStep = Math.max(
          maxStep,
          range.start,
          Number.isFinite(range.end) ? range.end : range.start,
        );
      }
    }
  }
  return maxStep;
}

/** Sanitizes an LLM-generated SVG whiteboard safely into a DOM fragment without scripts/links/styles. */
export function sanitizeVibeSvg(raw: string): DocumentFragment | null {
  const trimmed = raw.trim();
  if (!/^<svg[\s>]/i.test(trimmed)) return null;
  purifier ??= DOMPurify(window);
  return purifier.sanitize(trimmed, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["style", "image", "foreignObject", "a", "script"],
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    RETURN_DOM_FRAGMENT: true,
  });
}

function readInheritedAttr(el: Element, attr: string, stopAt: Element | null): string | null {
  let cursor: Element | null = el;
  while (cursor) {
    const value = cursor.getAttribute(attr);
    if (value !== null && value.trim().length > 0) return value.trim();
    if (cursor === stopAt) break;
    cursor = cursor.parentElement;
  }
  return null;
}

function sumTranslateTransforms(el: Element, stopAt: Element | null): { tx: number; ty: number } {
  let tx = 0;
  let ty = 0;
  let cursor: Element | null = el;
  while (cursor) {
    const transform = cursor.getAttribute("transform");
    if (transform) {
      for (const match of transform.matchAll(
        /translate\(\s*([-+\d.]+)(?:[\s,]+([-+\d.]+))?\s*\)/gi,
      )) {
        const dx = Number.parseFloat(match[1] ?? "0");
        const dy = Number.parseFloat(match[2] ?? "0");
        if (Number.isFinite(dx)) tx += dx;
        if (Number.isFinite(dy)) ty += dy;
      }
    }
    if (cursor === stopAt) break;
    cursor = cursor.parentElement;
  }
  return { tx, ty };
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const isWide =
      code > 0xff || (code >= 0x3000 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xffef);
    width += isWide ? fontSize : fontSize * 0.58;
  }
  return Math.max(width, fontSize);
}

/** Measures an SVG `<text>` box using live DOM bounds, falling back to coordinate estimation in headless DOMs. */
function measureSvgTextRect(textEl: SVGElement, svgRoot: Element | null): SvgRect | null {
  const rect = textEl.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
    };
  }
  const rawX = Number.parseFloat(textEl.getAttribute("x") ?? "0");
  const rawY = Number.parseFloat(textEl.getAttribute("y") ?? "0");
  const x = Number.isFinite(rawX) ? rawX : 0;
  const y = Number.isFinite(rawY) ? rawY : 0;
  const rawFontSize = Number.parseFloat(readInheritedAttr(textEl, "font-size", svgRoot) ?? "");
  const fontSize = Number.isFinite(rawFontSize) && rawFontSize > 0 ? rawFontSize : 14;
  const textAnchor = readInheritedAttr(textEl, "text-anchor", svgRoot) ?? "start";
  const { tx, ty } = sumTranslateTransforms(textEl, svgRoot);
  const width = estimateTextWidth((textEl.textContent ?? "").trim(), fontSize);
  const anchorX = x + tx;
  const left =
    textAnchor === "middle"
      ? anchorX - width / 2
      : textAnchor === "end"
        ? anchorX - width
        : anchorX;
  return {
    left,
    top: y - fontSize * 0.88 + ty,
    right: left + width,
    bottom: y + fontSize * 0.27 + ty,
  };
}

function collectTextRects(
  rootEl: SVGElement,
  svgRoot: Element | null,
  skipInsideSay: boolean,
): SvgRect[] {
  const textNodes: SVGElement[] = [];
  if (rootEl.localName === "text" && (!skipInsideSay || rootEl.closest("[data-say]") === null)) {
    textNodes.push(rootEl);
  }
  for (const child of rootEl.querySelectorAll<SVGElement>("text")) {
    if (skipInsideSay && child.closest("[data-say]") !== null) continue;
    textNodes.push(child);
  }
  const rects: SvgRect[] = [];
  for (const node of textNodes) {
    const rect = measureSvgTextRect(node, svgRoot);
    if (rect) rects.push(rect);
  }
  return rects;
}

function setSvgElementHidden(el: SVGElement): void {
  // Keep geometry measurable with `visibility: hidden` instead of `display: none`.
  el.style.opacity = "0";
  el.style.visibility = "hidden";
  el.style.pointerEvents = "none";
  el.setAttribute("aria-hidden", "true");
}

function setSvgElementShown(el: SVGElement, opacity: "1" | "0.28"): void {
  el.style.opacity = opacity;
  el.style.visibility = "";
  el.style.pointerEvents = "";
  el.removeAttribute("aria-hidden");
}

/** Applies progressive disclosure and caption dimming for the active step page inside a mounted SVG. */
export function applySvgStepState(container: HTMLElement, step: number): void {
  const svgRoot = container.querySelector("svg");
  const stepEntries: Array<{ el: SVGElement; item: SvgStepVisibilityItem }> = [];
  for (const el of container.querySelectorAll<SVGElement>("[data-step]")) {
    if (el.hasAttribute("data-say")) continue;
    const range = parseStepRange(el.getAttribute("data-step"));
    if (!range) continue;
    const id = stepEntries.length;
    stepEntries.push({
      el,
      item: { id, range, textRects: collectTextRects(el, svgRoot, true) },
    });
  }

  const sayEntries: Array<{ el: SVGElement; item: SvgStepVisibilityItem }> = [];
  for (const el of container.querySelectorAll<SVGElement>("[data-say]")) {
    const range = parseSayRange(el.getAttribute("data-say"));
    if (!range) continue;
    const id = sayEntries.length;
    sayEntries.push({
      el,
      item: { id, range, textRects: collectTextRects(el, svgRoot, false) },
    });
  }

  const { stepStates, sayStates } = resolveSvgStepVisibility({
    step,
    stepItems: stepEntries.map((entry) => entry.item),
    sayItems: sayEntries.map((entry) => entry.item),
    isNested: (aId, bId) => {
      const aEl = stepEntries[aId]?.el;
      const bEl = stepEntries[bId]?.el;
      if (!aEl || !bEl) return false;
      return aEl.contains(bEl) || bEl.contains(aEl);
    },
  });

  for (const entry of stepEntries) {
    const state = stepStates.get(entry.item.id);
    if (state === "hidden") {
      setSvgElementHidden(entry.el);
    } else {
      setSvgElementShown(entry.el, "1");
    }
  }

  for (const entry of sayEntries) {
    const state = sayStates.get(entry.item.id);
    if (state === "hidden") {
      setSvgElementHidden(entry.el);
    } else if (state === "dimmed") {
      setSvgElementShown(entry.el, "0.28");
    } else {
      setSvgElementShown(entry.el, "1");
    }
  }
}
