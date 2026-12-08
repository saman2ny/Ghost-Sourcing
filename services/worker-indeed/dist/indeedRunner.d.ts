import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow } from '@autoshortlist/shared-core';
type RunProgressJob = {
    id?: string | number;
    updateProgress: (data: any) => Promise<any>;
};
export declare function runIndeedCandidateLane(supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow, runJob?: RunProgressJob): Promise<{
    scouted: number;
    recorded: number;
    processed: number;
    total: number;
    runRef: string | null;
}>;
export {};
