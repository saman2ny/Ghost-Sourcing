import { BrowserContext, Page } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
export interface IndeedSetupJob {
    sessionId: string;
    candidateId: string;
    mode: 'CREATE_NEW_ACCOUNT' | 'CONNECT_EXISTING_ACCOUNT';
    portalEmail: string;
    portalPassword: string;
}
export declare function syncIndeedProfile(page: Page, candidate: CandidateRow, masterPdfPath: string): Promise<void>;
export declare function runIndeedSetup(env: AppEnv, supabase: SupabaseClient, redis: Redis, context: BrowserContext, candidate: CandidateRow, job: IndeedSetupJob): Promise<{
    ok: boolean;
    status: string;
}>;
