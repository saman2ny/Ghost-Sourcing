/**
 * Deterministic pre-PDF keyword sanitizer.
 * Strips any LLM-returned skill not present in approved_keywords (case-insensitive).
 */
export function sanitizeApprovedKeywords(
  candidateSkills: string[],
  approvedKeywords: string[]
): string[] {
  const approvedMap = new Map<string, string>();
  for (const kw of approvedKeywords) {
    const normalized = kw.toLowerCase().trim();
    if (normalized) approvedMap.set(normalized, kw.trim());
  }

  const seen = new Set<string>();
  const sanitized: string[] = [];

  for (const skill of candidateSkills) {
    const canonical = approvedMap.get(String(skill).toLowerCase().trim());
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical);
      sanitized.push(canonical);
    }
  }

  return sanitized.length > 0 ? sanitized : Array.from(approvedMap.values());
}
