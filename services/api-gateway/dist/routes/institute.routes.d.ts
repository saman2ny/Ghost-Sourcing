import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { AppEnv } from '@autoshortlist/shared-core';
export declare function createInstituteRoutes(env: AppEnv, supabase: SupabaseClient, naukriQueue: Queue): Router;
