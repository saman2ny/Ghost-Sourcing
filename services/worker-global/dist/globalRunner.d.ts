import { SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
export interface GlobalMatchItem {
    id: string;
    externalJobId: string;
    title: string;
    company: string;
    location: string;
    regionMatched: string;
    source: 'Remotive' | 'Himalayas' | 'Arbeitnow' | 'Jobicy';
    url: string;
    salary?: string | null;
    tags: string[];
    postedAt?: string | null;
    matchScore: number;
    matchReason: string;
    aiPitch: string;
    status: 'READY_TO_APPLY' | 'APPLIED';
    appliedAt?: string | null;
    discoveredAt: string;
}
export declare function runGlobalCandidateLane(env: AppEnv, supabase: SupabaseClient, redis: Redis, candidate: CandidateRow): Promise<{
    stopped: boolean;
    matched: number;
    ok?: undefined;
    discovered?: undefined;
    newHighFitCount?: undefined;
    regions?: undefined;
} | {
    ok: boolean;
    discovered: number;
    matched: number;
    newHighFitCount: number;
    regions: string[];
    stopped?: undefined;
}>;
