import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv } from '@autoshortlist/shared-core';
export declare function createCvRoutes(env: AppEnv, supabase: SupabaseClient): Router;
