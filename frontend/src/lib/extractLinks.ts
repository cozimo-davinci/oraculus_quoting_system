const URL_EXTRACT_RE = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;

/**
 * Extracts unique, trimmed http(s) URLs from raw composer text for live link chips & hover previews.
 */
export function extractComposerLinks(text: string): string[] {
  if (!text) return [];
  const matches = text.match(URL_EXTRACT_RE) || [];
  const out: string[] = [];
  const seen = new Set<string>();

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,!?;:)\]]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (!parsed.hostname.includes('.')) continue;
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    } catch {
      // ignore incomplete URL while user is typing
    }
    if (out.length >= 6) break;
  }

  return out;
}
