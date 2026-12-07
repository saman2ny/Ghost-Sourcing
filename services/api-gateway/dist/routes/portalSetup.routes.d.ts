import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { AppEnv } from '@autoshortlist/shared-core';
export interface SetupSessionState {
    sessionId: string;
    candidateId: string;
    module: 'naukri' | 'indeed';
    mode: 'CREATE_NEW_ACCOUNT' | 'CONNECT_EXISTING_ACCOUNT';
    status: string;
    prompt: {
        promptType: 'OTP' | 'CAPTCHA' | 'FIELD';
        label: string;
        options?: string[];
        expiresInSec: number;
        requestedAt: string;
    } | null;
    debugScreenshotPath?: string | null;
    error?: string | null;
    updatedAt: string;
}
export declare function createPortalSetupRoutes(env: AppEnv, supabase: SupabaseClient, redis: Redis, queues: {
    naukri: Queue;
    indeed: Queue;
}): Router;
