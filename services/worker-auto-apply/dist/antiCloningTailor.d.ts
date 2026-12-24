/**
 * ============================================================================
 * Phase 2: Fact-Locked AI Tailoring & Anti-Cloning Pipeline
 * ============================================================================
 * 1. Schema-Enforced Fact Grounding (`MasterResumeJson` + post-gen validator).
 * 2. Thin-CV Onboarding Gate (`PROFILE_NEEDS_DETAIL` when < 2 bullets/role).
 * 3. Cohort Similarity Check (Anti-Twin Resumes via normalized token + 3-gram
 *    Jaccard similarity in `(tenant_id, jd_hash)` bucket, threshold default 0.75).
 * 4. Deterministic Template Rotation (6 ATS-safe HTML/PDF layout presets hashed
 *    per `candidate_id`).
 * ============================================================================
 */
import type { SupabaseClient } from '@supabase/supabase-js';
export interface MasterRole {
    role: string;
    company: string;
    duration: string;
    location?: string;
    bullets: string[];
}
export interface MasterProject {
    name: string;
    techStack?: string;
    bullets: string[];
}
export interface MasterEducation {
    degree: string;
    stream?: string;
    institution: string;
    year: string;
}
export interface MasterResumeJson {
    fullName: string;
    email: string;
    phone?: string;
    location?: string;
    headline?: string;
    summary?: string;
    roles: MasterRole[];
    projects: MasterProject[];
    skills: string[];
    metrics: string[];
    education: MasterEducation[];
    certifications: string[];
}
export interface TailoredOutput {
    headline: string;
    summary: string;
    skills: string[];
    roles: MasterRole[];
    projects: MasterProject[];
    education: MasterEducation[];
    certifications: string[];
}
export interface FactLockAudit {
    passed: boolean;
    hallucinatedSkills: string[];
    hallucinatedCompanies: string[];
    hallucinatedMetrics: string[];
}
export interface CompletenessCheckResult {
    ok: boolean;
    code?: 'PROFILE_NEEDS_DETAIL';
    message: string;
    thinRoles: string[];
}
export type ResumeTemplateId = 'executive-classic' | 'modern-split' | 'compact-tech' | 'clean-minimal' | 'structured-grid' | 'senior-chronological';
export declare const RESUME_TEMPLATES: readonly ResumeTemplateId[];
/** Deterministic template preset per candidate_id (prevents cohort visual cloning). */
export declare function pickTemplateForCandidate(candidateId: string): ResumeTemplateId;
/** Deterministic JD hash for cohort bucketing (`tenant_id`, `jd_hash`). */
export declare function computeJdHash(title: string, company: string, jdText: string): string;
/** Extracts quantifiable metrics (e.g., 99.9%, 40,000+, 30%, $2M) from text. */
export declare function extractMetrics(text: string): string[];
/** Builds a structured `MasterResumeJson` from a candidate row's `master_resume_json` or `naukriProfile`. */
export declare function extractMasterResumeJson(candidate: Record<string, any>): MasterResumeJson;
/**
 * Thin-CV Onboarding Gate:
 * Requires at least 2 concrete project/module/outcome bullets per role before
 * enabling automated AI tailoring (prevents hallucinated padding).
 */
export declare function checkResumeCompleteness(master: MasterResumeJson, minBulletsPerRole?: number): CompletenessCheckResult;
/**
 * Post-Generation Fact-Lock Validator:
 * Rejects/flags any skill, company, or numeric metric not present in `master`.
 */
export declare function validateFactLock(tailored: TailoredOutput, master: MasterResumeJson): FactLockAudit;
/** Normalizes resume text into token + 3-gram sets for Anti-Twin Jaccard similarity. */
export declare function buildTextFingerprint(text: string): {
    tokens: string[];
    trigrams: string[];
};
/** Computes weighted Jaccard similarity (0..1) combining unigrams (0.4) and 3-grams (0.6). */
export declare function computeCohortSimilarity(a: {
    tokens: string[];
    trigrams: string[];
}, b: {
    tokens: string[];
    trigrams: string[];
}): number;
/**
 * Checks a candidate's tailored resume against existing fingerprints in the same
 * `(tenant_id, jd_hash)` bucket and persists the new fingerprint.
 */
export declare function checkAndStoreCohortFingerprint(supabase: SupabaseClient, input: {
    tenantId?: string | null;
    candidateId: string;
    jdHash: string;
    templateId: ResumeTemplateId;
    resumePlainText: string;
    threshold?: number;
}): Promise<{
    maxSimilarity: number;
    exceeded: boolean;
    threshold: number;
}>;
/** Renders 6 distinct, clean, ATS-safe HTML resume templates (deterministic per candidate). */
export declare function renderAtsTemplateHtml(master: MasterResumeJson, tailored: TailoredOutput, templateId: ResumeTemplateId): string;
