import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
export declare function createIndividualRoutes(supabase: SupabaseClient, redis: Redis, queues?: {
    naukri: Queue;
    indeed: Queue;
}): Router;
