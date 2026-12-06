/**
 * Deterministic pre-PDF keyword sanitizer.
 * Strips any LLM-returned skill not present in approved_keywords (case-insensitive).
 */
export declare function sanitizeApprovedKeywords(candidateSkills: string[], approvedKeywords: string[]): string[];
