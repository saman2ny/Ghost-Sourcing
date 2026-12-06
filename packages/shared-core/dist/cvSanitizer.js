"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeApprovedKeywords = sanitizeApprovedKeywords;
/**
 * Deterministic pre-PDF keyword sanitizer.
 * Strips any LLM-returned skill not present in approved_keywords (case-insensitive).
 */
function sanitizeApprovedKeywords(candidateSkills, approvedKeywords) {
    const approvedMap = new Map();
    for (const kw of approvedKeywords) {
        const normalized = kw.toLowerCase().trim();
        if (normalized)
            approvedMap.set(normalized, kw.trim());
    }
    const seen = new Set();
    const sanitized = [];
    for (const skill of candidateSkills) {
        const canonical = approvedMap.get(String(skill).toLowerCase().trim());
        if (canonical && !seen.has(canonical)) {
            seen.add(canonical);
            sanitized.push(canonical);
        }
    }
    return sanitized.length > 0 ? sanitized : Array.from(approvedMap.values());
}
//# sourceMappingURL=cvSanitizer.js.map