/**
 * Deterministic pure-code CV name anchor guard (zero LLM).
 * Extracts only the top 8 non-empty lines of a CV to avoid false matches
 * inside references/recommendations, strips honorific titles, and compares
 * tokens against the candidate's locked_full_name.
 */
export interface NameMatchResult {
    matched: boolean;
    detectedHeaderLine: string | null;
    reason?: string;
}
export declare function verifyCandidateNameMatch(cvText: string, lockedFullName: string): NameMatchResult;
