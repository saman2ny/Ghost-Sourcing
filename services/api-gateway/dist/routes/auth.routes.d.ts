import { Router, Response } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
export declare function createAuthRoutes(env: AppEnv, supabase: SupabaseClient, requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void): Router;
