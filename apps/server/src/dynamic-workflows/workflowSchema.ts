import type { DynamicWorkflowRun, DynamicWorkflowStep, WorkflowRoleSlot } from "@t3tools/contracts";

/** Resolves a slot id against the user's edited role list, falling back to the first slot. */
export function resolveRoleSlot(
  roles: ReadonlyArray<WorkflowRoleSlot>,
  slotId: string,
): { readonly slot: WorkflowRoleSlot; readonly fellBack: boolean } | undefined {
  if (roles.length === 0) return undefined;
  const exact = roles.find((candidate) => candidate.id === slotId);
  if (exact !== undefined) return { slot: exact, fellBack: false };
  return { slot: roles[0]!, fellBack: true };
}

/** Extracts `slot="..."` / `slot='...'` identifiers referenced in a workflow script. */
export function extractReferencedSlots(script: string): ReadonlySet<string> {
  const referenced = new Set<string>();
  const pattern = /\bslot\s*=\s*["']([^"']+)["']/gu;
  for (const match of script.matchAll(pattern)) {
    const id = match[1]?.trim();
    if (id) referenced.add(id);
  }
  return referenced;
}

const stripJsonFence = (raw: string): string => {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/iu.exec(trimmed);
  if (fenced?.[1] !== undefined) return fenced[1].trim();

  const firstObject = trimmed.indexOf("{");
  const lastObject = trimmed.lastIndexOf("}");
  const firstArray = trimmed.indexOf("[");
  const lastArray = trimmed.lastIndexOf("]");

  if (
    firstObject !== -1 &&
    lastObject > firstObject &&
    (firstArray === -1 || firstObject < firstArray)
  ) {
    return trimmed.slice(firstObject, lastObject + 1);
  }
  if (firstArray !== -1 && lastArray > firstArray) {
    return trimmed.slice(firstArray, lastArray + 1);
  }
  return trimmed;
};

const matchesJsonType = (value: unknown, schema: Record<string, unknown>): string | null => {
  const expectedType = typeof schema.type === "string" ? schema.type : undefined;
  if (expectedType === undefined) return null;

  if (expectedType === "null") {
    return value === null ? null : "Expected null.";
  }
  if (expectedType === "boolean") {
    return typeof value === "boolean" ? null : "Expected boolean.";
  }
  if (expectedType === "string") {
    return typeof value === "string" ? null : "Expected string.";
  }
  if (expectedType === "number") {
    return typeof value === "number" && Number.isFinite(value) ? null : "Expected number.";
  }
  if (expectedType === "integer") {
    return typeof value === "number" && Number.isInteger(value) ? null : "Expected integer.";
  }
  if (expectedType === "array") {
    if (!Array.isArray(value)) return "Expected JSON array.";
    const itemSchema =
      typeof schema.items === "object" && schema.items !== null && !Array.isArray(schema.items)
        ? (schema.items as Record<string, unknown>)
        : undefined;
    if (itemSchema !== undefined) {
      for (let i = 0; i < value.length; i++) {
        const err = matchesJsonType(value[i], itemSchema);
        if (err !== null) return `Item [${i}]: ${err}`;
      }
    }
    return null;
  }
  if (expectedType === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return "Expected JSON object.";
    }
    const obj = value as Record<string, unknown>;
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === "string" && !(reqKey in obj)) {
          return `Missing required property "${reqKey}".`;
        }
      }
    }
    if (
      typeof schema.properties === "object" &&
      schema.properties !== null &&
      !Array.isArray(schema.properties)
    ) {
      for (const [propKey, propSchema] of Object.entries(
        schema.properties as Record<string, unknown>,
      )) {
        if (
          propKey in obj &&
          typeof propSchema === "object" &&
          propSchema !== null &&
          !Array.isArray(propSchema)
        ) {
          const err = matchesJsonType(obj[propKey], propSchema as Record<string, unknown>);
          if (err !== null) return `Property "${propKey}": ${err}`;
        }
      }
    }
    return null;
  }
  return null;
};

/** Parses and validates step text against an optional JSON Schema. */
export function parseAndValidateJsonOutput(
  rawText: string,
  schema: Record<string, unknown> | null | undefined,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string } {
  if (schema === undefined || schema === null || schema.type === "string") {
    return { ok: true, value: rawText };
  }
  const candidate = stripJsonFence(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (cause) {
    return {
      ok: false,
      error: `Response is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
  const err = matchesJsonType(parsed, schema);
  if (err !== null) {
    return { ok: false, error: err };
  }
  return { ok: true, value: parsed };
}

export function previewText(text: string, maxChars = 240): string {
  const normalized = text.replace(/\s+/gu, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

const formatStepSummaryLine = (step: DynamicWorkflowStep): string => {
  const detail = step.error
    ? `error: ${step.error}`
    : step.outputPreview
      ? step.outputPreview
      : step.status;
  return `- [${step.status}] (${step.phase || "main"}) ${step.label || step.slotId} [${step.roleLabel}]: ${detail}`;
};

/** Builds a bounded parent-thread wakeup report for a finished dynamic workflow run. */
export function formatWorkflowReport(run: DynamicWorkflowRun): string {
  const completedCount = run.steps.filter((s) => s.status === "completed").length;
  const failedCount = run.steps.filter((s) => s.status === "failed").length;
  const cancelledCount = run.steps.filter((s) => s.status === "cancelled").length;
  const lines: string[] = [
    `<workflow-report id="${run.id}" title="${run.title.replace(/"/gu, "'")}" status="${run.status}">`,
    `Status: ${run.status} (${completedCount} completed, ${failedCount} failed, ${cancelledCount} cancelled out of ${run.steps.length} steps)`,
  ];

  if (run.steps.length > 0) {
    lines.push("", "Steps (up to 30 shown):");
    for (const step of run.steps.slice(0, 30)) {
      lines.push(formatStepSummaryLine(step));
    }
    if (run.steps.length > 30) {
      lines.push(`- ... (${run.steps.length - 30} more steps omitted)`);
    }
  }

  if (run.logs.length > 0) {
    lines.push("", "Workflow logs:");
    for (const entry of run.logs.slice(-25)) {
      lines.push(`- [${entry.phase || "main"}] ${entry.message}`);
    }
  }

  const output = run.output?.trim() ?? "";
  if (output !== "") {
    const capped =
      output.length > 5000 ? `${output.slice(0, 5000)}\n...(output truncated)` : output;
    lines.push("", "Script output:", capped);
  }

  if (run.error) {
    lines.push("", `Workflow error: ${run.error}`);
  }

  lines.push(
    "",
    "(These results came from your dynamic workflow run. Summarize or verify against repository files before acting.)",
    "</workflow-report>",
  );
  return lines.join("\n");
}
