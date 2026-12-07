import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { AppEnv } from '@autoshortlist/shared-core';
export interface InstituteInviteRecord {
    token: string;
    instituteId: string;
    instituteName: string;
    grantedModules: string[];
    label: string;
    createdBy: string;
    createdAt: string;
    used: boolean;
    candidateId: string | null;
    candidateName?: string | null;
}
export declare const INVITE_KEY_PREFIX = "autoshortlist:invite:";
export declare const INVITE_LIST_PREFIX = "autoshortlist:institute_invites:";
export declare function createInviteRoutes(env: AppEnv, supabase: SupabaseClient, redis: Redis, queues: {
    naukri: Queue;
    indeed: Queue;
}): Router;
