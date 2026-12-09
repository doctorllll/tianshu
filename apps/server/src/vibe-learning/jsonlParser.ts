import type {
  VibeLearningBlock,
  VibeLearningCompareBlock,
  VibeLearningDrawBlock,
  VibeLearningFormulaBlock,
  VibeLearningInstanceBlock,
  VibeLearningStepItem,
  VibeLearningStepsBlock,
} from "@t3tools/contracts";

export interface ParseVibeLearningResult {
  readonly blocks: ReadonlyArray<VibeLearningBlock>;
  readonly hasPendingPartial: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

const asRawString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

function stripThinkingAndFences(raw: string): string {
  let cleaned = raw.replace(/\r\n?/g, "\n");
  // Drop completed thinking blocks.
  cleaned = cleaned.replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, "");
  // Drop an unclosed trailing thinking block while streaming.
  cleaned = cleaned.replace(/<(think|thinking)>[\s\S]*$/gi, "");
  // Unwrap code fences while keeping their inner JSONL lines intact.
  cleaned = cleaned.replace(/^```(?:json|jsonl|javascript|ts)?\s*$/gim, "");
  return cleaned.trim();
}

function normalizeDraw(obj: Record<string, unknown>): VibeLearningDrawBlock | null {
  const svg = asRawString(obj.svg)?.trim();
  if (!svg || !/^<svg[\s>]/i.test(svg)) return null;
  const title = asString(obj.title);
  const alt = asString(obj.alt);
  const keptAt = typeof obj.keptAt === "string" || obj.keptAt === null ? obj.keptAt : undefined;
  return {
    t: "view",
    kind: "draw",
    ...(title !== undefined ? { title } : {}),
    ...(alt !== undefined ? { alt } : {}),
    svg,
    ...(keptAt !== undefined ? { keptAt } : {}),
  };
}

function normalizeSteps(obj: Record<string, unknown>): VibeLearningStepsBlock | null {
  if (!Array.isArray(obj.steps)) return null;
  const steps: VibeLearningStepItem[] = [];
  for (const entry of obj.steps) {
    if (!isRecord(entry)) continue;
    const say = asRawString(entry.say);
    const md = asRawString(entry.md);
    const stepSvg = asRawString(entry.svg)?.trim();
    if (
      say === undefined &&
      md === undefined &&
      (stepSvg === undefined || !/^<svg[\s>]/i.test(stepSvg))
    ) {
      continue;
    }
    steps.push({
      ...(say !== undefined ? { say } : {}),
      ...(md !== undefined ? { md } : {}),
      ...(stepSvg !== undefined && /^<svg[\s>]/i.test(stepSvg) ? { svg: stepSvg } : {}),
    });
  }
  const svg = asRawString(obj.svg)?.trim();
  const validSvg = svg !== undefined && /^<svg[\s>]/i.test(svg) ? svg : undefined;
  if (steps.length === 0 && validSvg === undefined) return null;
  const title = asString(obj.title);
  const alt = asString(obj.alt);
  const keptAt = typeof obj.keptAt === "string" || obj.keptAt === null ? obj.keptAt : undefined;
  return {
    t: "view",
    kind: "steps",
    ...(title !== undefined ? { title } : {}),
    ...(alt !== undefined ? { alt } : {}),
    steps,
    ...(validSvg !== undefined ? { svg: validSvg } : {}),
    ...(keptAt !== undefined ? { keptAt } : {}),
  };
}

function normalizeCompare(obj: Record<string, unknown>): VibeLearningCompareBlock | null {
  if (!Array.isArray(obj.items) || !Array.isArray(obj.rows)) return null;
  const items = obj.items
    .filter(isRecord)
    .map((item) => ({ name: asRawString(item.name) ?? "" }))
    .filter((item) => item.name.trim().length > 0);
  const rows = obj.rows
    .filter(isRecord)
    .map((row) => ({
      aspect: asRawString(row.aspect) ?? "",
      values: Array.isArray(row.values)
        ? row.values.map((v) => (typeof v === "string" ? v : String(v ?? "")))
        : [],
    }))
    .filter((row) => row.aspect.trim().length > 0 || row.values.length > 0);
  if (items.length === 0 && rows.length === 0) return null;
  const title = asString(obj.title);
  const alt = asString(obj.alt);
  const bottom = asString(obj.bottom);
  return {
    t: "view",
    kind: "compare",
    ...(title !== undefined ? { title } : {}),
    ...(alt !== undefined ? { alt } : {}),
    items,
    rows,
    ...(bottom !== undefined ? { bottom } : {}),
  };
}

function normalizeInstance(obj: Record<string, unknown>): VibeLearningInstanceBlock | null {
  const code = asRawString(obj.code);
  const rows = Array.isArray(obj.rows)
    ? obj.rows
        .filter(isRecord)
        .map((row) => ({
          label: asRawString(row.label) ?? "",
          value: asRawString(row.value) ?? "",
        }))
        .filter((row) => row.label.trim().length > 0 || row.value.trim().length > 0)
    : undefined;
  if ((code === undefined || code.length === 0) && (rows === undefined || rows.length === 0)) {
    return null;
  }
  const marks = Array.isArray(obj.marks)
    ? obj.marks
        .filter(isRecord)
        .flatMap((mark) =>
          typeof mark.line === "number" && Number.isFinite(mark.line)
            ? [{ line: Math.trunc(mark.line), note: asRawString(mark.note) ?? "" }]
            : [],
        )
    : undefined;
  const title = asString(obj.title);
  const alt = asString(obj.alt);
  const lang = asString(obj.lang);
  return {
    t: "view",
    kind: "instance",
    ...(title !== undefined ? { title } : {}),
    ...(alt !== undefined ? { alt } : {}),
    ...(lang !== undefined ? { lang } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(marks !== undefined && marks.length > 0 ? { marks } : {}),
    ...(rows !== undefined && rows.length > 0 ? { rows } : {}),
  };
}

function normalizeFormula(obj: Record<string, unknown>): VibeLearningFormulaBlock | null {
  const tex = asString(obj.tex);
  if (!tex) return null;
  const parts = Array.isArray(obj.parts)
    ? obj.parts
        .filter(isRecord)
        .map((part) => ({
          sym: asRawString(part.sym) ?? "",
          means: asRawString(part.means) ?? "",
        }))
        .filter((part) => part.sym.trim().length > 0 || part.means.trim().length > 0)
    : undefined;
  const title = asString(obj.title);
  const alt = asString(obj.alt);
  const read = asString(obj.read);
  return {
    t: "view",
    kind: "formula",
    ...(title !== undefined ? { title } : {}),
    ...(alt !== undefined ? { alt } : {}),
    tex,
    ...(parts !== undefined && parts.length > 0 ? { parts } : {}),
    ...(read !== undefined ? { read } : {}),
  };
}

function normalizeBlock(parsed: unknown): VibeLearningBlock | null {
  if (!isRecord(parsed)) return null;
  if (parsed.t === "text") {
    const md = asRawString(parsed.md);
    return md !== undefined && md.trim().length > 0 ? { t: "text", md } : null;
  }
  if (parsed.t !== "view") return null;
  switch (parsed.kind) {
    case "draw":
      return normalizeDraw(parsed);
    case "steps":
      return normalizeSteps(parsed);
    case "compare":
      return normalizeCompare(parsed);
    case "instance":
      return normalizeInstance(parsed);
    case "formula":
      return normalizeFormula(parsed);
    default:
      return null;
  }
}

/**
 * Extracts top-level JSON objects from a stream that is mostly JSONL but may contain multi-line
 * pretty-printed JSON or non-JSON commentary between objects.
 */
function scanJsonObjects(input: string): {
  readonly objects: ReadonlyArray<string>;
  readonly trailingIncomplete: boolean;
} {
  const objects: string[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      if (depth > 0) inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          objects.push(input.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }

  return {
    objects,
    trailingIncomplete: depth > 0,
  };
}

/**
 * Incrementally parses JSONL output from a Vibe Learning model into structured blocks.
 * Falls back to a single Markdown block on finalize when a model ignored the JSONL format.
 */
export function parseVibeLearningOutput(
  raw: string,
  options: { readonly finalized: boolean },
): ParseVibeLearningResult {
  const cleaned = stripThinkingAndFences(raw);
  if (!cleaned) return { blocks: [], hasPendingPartial: false };

  const scanned = scanJsonObjects(cleaned);
  const blocks: VibeLearningBlock[] = [];
  for (const snippet of scanned.objects) {
    try {
      const parsed: unknown = JSON.parse(snippet);
      const block = normalizeBlock(parsed);
      if (block !== null) blocks.push(block);
    } catch {
      // Ignore malformed JSON chunks while tolerating prose around JSONL.
    }
  }

  if (options.finalized && blocks.length === 0) {
    return {
      blocks: [{ t: "text", md: cleaned }],
      hasPendingPartial: false,
    };
  }

  return {
    blocks,
    hasPendingPartial: !options.finalized && scanned.trailingIncomplete,
  };
}
