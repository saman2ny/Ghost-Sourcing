import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow } from '@autoshortlist/shared-core';
export declare function runIndeedCandidateLane(supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow): Promise<{
    scouted: number;
    recorded: number;
}>;
