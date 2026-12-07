import { Router } from 'express';
import { Queue } from 'bullmq';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv } from '@autoshortlist/shared-core';
export declare function createCvRoutes(env: AppEnv, supabase: SupabaseClient, queues?: {
    naukri: Queue;
    indeed: Queue;
}): Router;
