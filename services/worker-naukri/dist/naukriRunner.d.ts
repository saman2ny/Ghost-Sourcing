import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
export declare function runNaukriCandidateLane(env: AppEnv, supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow): Promise<{
    halted: string | undefined;
    scouted?: undefined;
    applied?: undefined;
} | {
    scouted: number;
    applied: number;
    halted?: undefined;
}>;
export declare function decryptCandidateState(supabase: SupabaseClient, candidate: CandidateRow, secret: string): Promise<string | null>;
