import Redis from 'ioredis';
import { SupabaseClient } from '@supabase/supabase-js';
export interface RelayPrompt {
    promptType: 'OTP' | 'CAPTCHA' | 'FIELD';
    label: string;
    options?: string[];
}
export declare function updateSetupSession(redis: Redis, sessionId: string, patch: Record<string, unknown>): Promise<void>;
/**
 * Publishes a live prompt to Redis Pub/Sub (`setup:<sessionId>:prompt`) and waits up to
 * 180 seconds for the human's answer on `setup:<sessionId>:answer`.
 */
export declare function requestHumanRelay(redisUrl: string, redis: Redis, supabase: SupabaseClient, sessionId: string, candidateId: string, mod: 'naukri' | 'indeed', prompt: RelayPrompt, timeoutMs?: number): Promise<string>;
