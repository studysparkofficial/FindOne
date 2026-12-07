/**
 * Sanitizes user-supplied plain text by removing control characters
 * and trimming excess whitespace while preserving Unicode & multi-language characters.
 */
export function sanitizeText(input: string, maxLength = 2000): string {
  // Strip ASCII control chars except newline and tab
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return cleaned.slice(0, maxLength);
}

export function sanitizeStringArray(items: string[], maxItems = 15, maxItemLength = 60): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const cleaned = sanitizeText(raw, maxItemLength);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
    if (result.length >= maxItems) break;
  }
  return result;
}

export function sanitizeProfilePrompts(
  items: Array<{ question?: unknown; answer?: unknown }> | undefined | null,
  maxItems = 3,
): Array<{ question: string; answer: string }> {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: Array<{ question: string; answer: string }> = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const question = sanitizeText(String(item.question ?? ''), 120);
    const answer = sanitizeText(String(item.answer ?? ''), 280);
    if (!question || !answer) continue;
    const key = question.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ question, answer });
    if (out.length >= maxItems) break;
  }
  return out;
}
