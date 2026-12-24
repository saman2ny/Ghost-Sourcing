import { Page } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow } from '@autoshortlist/shared-core';
/**
 * Verifies Naukri session; allows at most 1 password retry if cookies expired.
 * Halts cleanly with OTP_REQUIRED on verification challenges.
 */
export declare function ensureNaukriSession(page: Page, candidate: CandidateRow, supabase: SupabaseClient, dbSecret: string): Promise<{
    ok: boolean;
    reason?: string;
}>;
/**
 * One-shot session seeding + Master_CV.pdf upload to #attachCV (never overwritten per job).
 */
export declare function runSessionSeeding(page: Page, candidate: CandidateRow, supabase: SupabaseClient, dbSecret: string): Promise<{
    seeded: boolean;
    reason?: string;
}>;
