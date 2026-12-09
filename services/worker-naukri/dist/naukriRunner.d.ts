import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
type RunProgressJob = {
    id?: string | number;
    data?: Record<string, unknown>;
    updateProgress: (data: any) => Promise<any>;
};
export declare function runNaukriCandidateLane(env: AppEnv, supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow, runJob?: RunProgressJob): Promise<{
    scouted: number;
    applied: number;
    externalLogged: number;
    processed: number;
    total: number;
    runRef: string;
    targetApplies: number;
    stoppedByDeadline: boolean;
} | {
    halted: string | undefined;
    runRef: string;
    processed: number;
    total: number;
    scouted?: undefined;
} | {
    halted: string;
    runRef: string;
    processed: number;
    total: number;
    scouted: number;
}>;
export declare function decryptCandidateState(supabase: SupabaseClient, candidate: CandidateRow, secret: string): Promise<string | null>;
export {};
