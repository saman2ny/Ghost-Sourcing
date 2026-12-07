import { Router } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { MailerService } from '../services/mailer.service';
export declare function createFatherRoutes(supabase: SupabaseClient, mailer: MailerService, queues: {
    dispatch: Queue;
    naukri: Queue;
    indeed: Queue;
    global: Queue;
}, redis: Redis): Router;
