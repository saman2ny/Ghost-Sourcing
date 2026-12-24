import { BrowserContext } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
type ExternalApplyQueueLike = {
    add: (name: string, data: any, opts?: any) => Promise<any>;
};
type RunProgressJob = {
    id?: string | number;
    data?: Record<string, unknown>;
    updateProgress: (data: any) => Promise<any>;
};
export declare function computeSearchProgress(params: {
    startPage: number;
    pagesCrawled: number;
    pageSize: number;
    totalJobsAvailable: number;
    noNewIdsOnValidPage?: boolean;
}): {
    nextPage: number;
    totalScannedSoFar: number;
    isComplete: boolean;
};
export declare function runNaukriCandidateLane(env: AppEnv, supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow, runJob?: RunProgressJob, externalApplyQueue?: ExternalApplyQueueLike, naukriQueue?: ExternalApplyQueueLike, redis?: {
    get: (k: string) => Promise<string | null>;
}): Promise<{
    scouted: number;
    applied: number;
    externalLogged: number;
    processed: number;
    total: number;
    runRef: string;
    targetApplies: number;
    stoppedByDeadline: boolean;
    stoppedByUser: boolean;
    totalJobsAvailable: number | null;
    totalScannedSoFar: number;
    nextPage: number;
    isComplete: boolean;
    allSlicesComplete: boolean;
    batchHaltCode: "CAPTCHA_BLOCK" | "DAILY_LIMIT" | "SESSION_EXPIRED" | null;
    continuation: {
        enqueued: boolean;
        delayMs?: number;
        resumeAtIst?: string;
        reason?: string;
    };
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
export declare function runNaukriScoutCounts(redis: {
    set: (k: string, v: string, mode: 'EX', ttl: number) => Promise<unknown>;
}, context: BrowserContext, candidate: CandidateRow, keywords: string[], location: string): Promise<{
    status: string;
    totalAcrossKeywords: number;
    counts: Array<{
        keyword: string;
        count: number | null;
        url: string;
    }>;
}>;
export declare function decryptCandidateState(supabase: SupabaseClient, candidate: CandidateRow, secret: string): Promise<string | null>;
export declare function runProfileFreshnessBoost(env: AppEnv, supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow): Promise<{
    boosted: boolean;
    reason?: string;
    candidateId: string;
}>;
export declare function fetchNaukriProfileFromLive(redis: {
    set: (k: string, v: string, mode: 'EX', ttl: number) => Promise<unknown>;
}, supabase: SupabaseClient, context: BrowserContext, candidate: CandidateRow): Promise<{
    ok: boolean;
    naukriProfile?: Record<string, unknown>;
    error?: string;
}>;
export {};
