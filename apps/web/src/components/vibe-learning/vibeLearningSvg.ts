import DOMPurify from "dompurify";

export interface StepRange {
  readonly start: number;
  readonly end: number;
}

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

/** Applies progressive disclosure and caption dimming for the active step page inside a mounted SVG. */
export function applySvgStepState(container: HTMLElement, step: number): void {
  for (const el of container.querySelectorAll<SVGElement>("[data-step]")) {
    const range = parseStepRange(el.getAttribute("data-step"));
    if (!range) continue;
    const active = step >= range.start && step <= range.end;
    el.style.opacity = active ? "1" : "0";
    el.style.pointerEvents = active ? "" : "none";
  }
  for (const el of container.querySelectorAll<SVGElement>("[data-say]")) {
    const n = Number.parseInt(el.getAttribute("data-say") ?? "", 10);
    if (!Number.isFinite(n)) continue;
    if (step < n) {
      el.style.opacity = "0";
      el.style.pointerEvents = "none";
    } else if (step === n) {
      el.style.opacity = "1";
      el.style.pointerEvents = "";
    } else {
      el.style.opacity = "0.28";
      el.style.pointerEvents = "";
    }
  }
}
