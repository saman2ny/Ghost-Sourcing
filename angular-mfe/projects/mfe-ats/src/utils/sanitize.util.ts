/**
 * Client-side sanitization, safe outbound URL validation, and plain-text diff
 * utilities for `mfe-ats`.
 *
 * Security invariant: all templates rely on Angular text interpolation and never
 * bind raw scraped HTML via [innerHTML]; outbound links are verified against
 * http(s) schemes before rendering href.
 */

export interface PlainDiffLine {
  kind: 'removed' | 'added' | 'unchanged';
  text: string;
}

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  return isSafeHttpUrl(raw) ? String(raw).trim() : null;
}

/**
 * Splits a sanitized plain-text job description into clean paragraphs/bullet
 * lines for safe rendering via Angular @for text interpolation.
 */
export function formatPlainJdBlocks(rawText: string | null | undefined): string[] {
  const cleaned = String(rawText || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\n{2,}|\n(?=[-*•]\s)/)
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 120);
}

/**
 * Builds a plain-text red/green diff between before and after bullet arrays
 * without injecting any HTML markup.
 */
export function buildPlainLineDiff(beforeLines: string[], afterLines: string[]): PlainDiffLine[] {
  const beforeSet = new Set(beforeLines.map((l) => l.trim()).filter(Boolean));
  const afterSet = new Set(afterLines.map((l) => l.trim()).filter(Boolean));
  const out: PlainDiffLine[] = [];

  for (const line of beforeLines) {
    const t = line.trim();
    if (!t) continue;
    if (!afterSet.has(t)) {
      out.push({ kind: 'removed', text: t });
    }
  }
  for (const line of afterLines) {
    const t = line.trim();
    if (!t) continue;
    out.push({ kind: beforeSet.has(t) ? 'unchanged' : 'added', text: t });
  }
  return out;
}
