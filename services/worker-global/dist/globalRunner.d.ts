import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow } from '@autoshortlist/shared-core';
export declare function runGlobalCandidateLane(supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow): Promise<{
    regions: string[];
    recorded: number;
}>;
