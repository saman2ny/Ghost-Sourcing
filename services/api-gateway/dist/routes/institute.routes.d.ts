import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { AppEnv } from '@autoshortlist/shared-core';
export declare function createInstituteRoutes(env: AppEnv, supabase: SupabaseClient, queues: {
    naukri: Queue;
    indeed: Queue;
    global?: Queue;
}, redis: Redis): Router;
