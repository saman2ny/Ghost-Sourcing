"use strict";
/**
 * Deterministic pure-code CV name anchor guard (zero LLM).
 * Extracts only the top 8 non-empty lines of a CV to avoid false matches
 * inside references/recommendations, strips honorific titles, and compares
 * tokens against the candidate's locked_full_name.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyCandidateNameMatch = verifyCandidateNameMatch;
const HONORIFIC_TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof']);
function normalizeTokens(raw) {
    return raw
        .toLowerCase()
        .replace(/[^a-z\s]/g, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && !HONORIFIC_TITLES.has(t));
}
function tokensOverlap(lockedTokens, lineTokens) {
    if (!lockedTokens.length || !lineTokens.length)
        return false;
    // Exact or subset match: handles "Sam" vs "Sam Antony"
    const lineSet = new Set(lineTokens);
    const fullHits = lockedTokens.filter((t) => lineSet.has(t)).length;
    if (fullHits === lockedTokens.length || fullHits >= Math.min(2, lineTokens.length)) {
        return true;
    }
    // Initial + last name match: handles "S. Antony" vs "Sam Antony"
    if (lockedTokens.length >= 2 && lineTokens.length >= 2) {
        const firstMatchesInitial = lineTokens[0].length === 1 && lockedTokens[0].startsWith(lineTokens[0]);
        const lastMatches = lockedTokens[lockedTokens.length - 1] === lineTokens[lineTokens.length - 1];
        if (firstMatchesInitial && lastMatches) {
            return true;
        }
    }
    return false;
}
function verifyCandidateNameMatch(cvText, lockedFullName) {
    const lockedTokens = normalizeTokens(lockedFullName);
    if (!lockedTokens.length) {
        return { matched: false, detectedHeaderLine: null, reason: 'EMPTY_LOCKED_NAME' };
    }
    const topLines = cvText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .slice(0, 8);
    if (!topLines.length) {
        return { matched: false, detectedHeaderLine: null, reason: 'EMPTY_CV_HEADER' };
    }
    for (const line of topLines) {
        const lineTokens = normalizeTokens(line);
        if (tokensOverlap(lockedTokens, lineTokens)) {
            return { matched: true, detectedHeaderLine: line };
        }
    }
    return {
        matched: false,
        detectedHeaderLine: topLines[0],
        reason: 'NAME_MISMATCH_IN_TOP_8_LINES',
    };
}
//# sourceMappingURL=nameAnchorGuard.js.map