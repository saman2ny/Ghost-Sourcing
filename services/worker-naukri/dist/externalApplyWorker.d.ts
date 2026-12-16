import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv } from '@autoshortlist/shared-core';
type ExternalApplyJobPayload = {
    appliedJobId: string;
    candidateId: string;
    instituteId?: string | null;
    title: string;
    company: string;
    location?: string;
    targetUrl: string;
    jdText: string;
    fitScore?: number | null;
};
export declare function processExternalApplyJob(env: AppEnv, supabase: SupabaseClient, payload: ExternalApplyJobPayload): Promise<{
    ok: boolean;
    reason: string;
    status?: undefined;
    appliedJobId?: undefined;
    atsName?: undefined;
    failureReason?: undefined;
} | {
    ok: boolean;
    status: "APPLIED" | "NEEDS_LOGIN";
    appliedJobId: string;
    atsName: string;
    failureReason: string | null;
    reason?: undefined;
} | {
    ok: boolean;
    status: string;
    reason: string;
    appliedJobId?: undefined;
    atsName?: undefined;
    failureReason?: undefined;
}>;
export {};
