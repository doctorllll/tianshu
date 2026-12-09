/**
 * Extracts a bounded surrounding context window centered around `selectedText` inside `fullText`
 * so the Vibe Learning LLM understands the neighboring explanation without exceeding prompt budgets.
 */
export function extractVibeLearningContext(
  fullText: string,
  selectedText: string,
  maxChars = 5000,
): string {
  const normalizedFull = fullText.trim();
  if (normalizedFull.length <= maxChars) return normalizedFull;
  const needle = selectedText.trim();
  if (!needle) return normalizedFull.slice(0, maxChars);
  const idx = normalizedFull.indexOf(needle);
  if (idx === -1) return normalizedFull.slice(0, maxChars);
  const center = idx + Math.floor(needle.length / 2);
  const start = Math.max(0, center - Math.floor(maxChars / 2));
  const end = Math.min(normalizedFull.length, start + maxChars);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < normalizedFull.length ? "…" : "";
  return `${prefix}${normalizedFull.slice(start, end)}${suffix}`;
}
