export declare const PORTAL_LIMITS: {
    readonly NAUKRI_HEADLINE_MIN: 50;
    readonly NAUKRI_HEADLINE_MAX: 250;
    readonly NAUKRI_SUMMARY_MAX: 950;
    readonly NAUKRI_PROJECT_TITLE_MAX: 100;
    readonly NAUKRI_PROJECT_DETAILS_MAX: 950;
    readonly NAUKRI_KEY_SKILLS_MAX: 40;
    readonly NAUKRI_PREFERRED_ROLES_MAX: 3;
    readonly NAUKRI_WORK_LOCATIONS_MAX: 10;
    readonly INDEED_SUMMARY_MAX: 1500;
    readonly INDEED_BULLET_MAX: 1000;
    readonly MASTER_CV_MAX_BYTES: number;
};
/**
 * Truncates text cleanly on sentence or word boundaries without exceeding maxChars.
 */
export declare function truncateSentenceSafe(text: string, maxChars: number): string;
export interface NaukriProfilePayload {
    headline: string;
    summary: string;
    keySkills: string[];
    preferredJobRoles: string[];
    preferredWorkLocations: string[];
    projectTitle: string;
    projectDetails: string;
}
export declare function validateNaukriProfile(input: {
    targetRoles: string[];
    targetRegions?: string[];
    approvedKeywords: string[];
    currentLocation?: string | null;
    summary?: string;
    projectTitle?: string;
    projectDetails?: string;
    domHeadlineMax?: number | null;
    domSummaryMax?: number | null;
    domProjectMax?: number | null;
}): NaukriProfilePayload;
export interface IndeedProfilePayload {
    summary: string;
    experienceBullet: string;
    skills: string[];
}
export declare function validateIndeedProfile(input: {
    targetRoles: string[];
    approvedKeywords: string[];
    currentLocation?: string | null;
    summary?: string;
    experienceBullet?: string;
}): IndeedProfilePayload;
export declare function assertPdfSizeWithinLimit(pdfBuffer: Buffer): void;
