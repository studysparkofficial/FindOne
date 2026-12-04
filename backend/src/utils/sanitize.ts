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
