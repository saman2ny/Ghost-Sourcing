import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import { AppEnv } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
export declare function createExtensionRoutes(env: AppEnv, supabase: SupabaseClient, redis: Redis, requireAuth: (req: AuthedRequest, res: any, next: any) => void): Router;
