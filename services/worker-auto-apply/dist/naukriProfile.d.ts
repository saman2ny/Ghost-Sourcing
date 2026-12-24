import { Page } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow } from '@autoshortlist/shared-core';
export type NaukriCvSource = 'db_base_cv_html' | 'naukri_downloaded_pdf' | 'naukri_profile_dom' | 'missing';
export interface NaukriProfileSnapshot {
    resumeHeadline: string;
    experienceText: string;
    totalExperienceYears: number | null;
    currentLocation: string;
    preferredLocations: string[];
    keySkills: string[];
    resumeFilename: string;
    profileText: string;
    cvText: string;
    cvSource: NaukriCvSource;
    cvCharLength: number;
}
export declare function stripNaukriNavbarNoise(text: string): string;
export declare function isInvalidOrNavbarCv(textOrHtml?: string | null): boolean;
export declare function fetchNaukriProfileAndCv(page: Page, candidate: CandidateRow, options?: {
    allowDownload?: boolean;
}): Promise<NaukriProfileSnapshot>;
export declare function buildCandidateCvLogBlock(candidate: CandidateRow, snap: Partial<NaukriProfileSnapshot> & {
    cvSource?: NaukriCvSource;
}): {
    candidateId: string;
    name: string;
    email: string | null;
    total_experience_years: any;
    current_location: string | null;
    target_roles: string[];
    approved_keywords_count: number;
    approved_keywords: string[];
    cvSource: NaukriCvSource;
    resumeFilename: string | null;
    cvCharLength: number;
    cvPreview: string;
};
export declare function syncNaukriProfileToCandidate(supabase: SupabaseClient, candidate: CandidateRow, snap: NaukriProfileSnapshot): Promise<CandidateRow>;
