/**
 * ============================================================================
 * Phase 1: Per-Candidate Safety State Machine, Co-Pilot Split & CV Strategy
 * ============================================================================
 * - Isolates CAPTCHA / OTP / 429 / AUTH_EXPIRED pauses per candidate so one
 *   challenged session never blocks the BullMQ worker for other candidates.
 * - Strictly NO third-party CAPTCHA-bypassing APIs.
 * - Enforces idempotent job keys `{candidate_id}:{portal}:{job_id}`.
 * - Enforces Naukri CV safety: never overwrites profile resume unless
 *   `ENABLE_PER_JOB_UPLOAD=true` AND within conservative daily swap cap.
 * ============================================================================
 */
import type { SupabaseClient } from '@supabase/supabase-js';
export type PortalName = 'naukri' | 'indeed' | 'linkedin' | 'global';
export type PortalSessionStatus = 'ACTIVE' | 'PAUSED_FOR_VERIFICATION' | 'COOLDOWN' | 'DISCONNECTED';
export type PauseReason = 'CAPTCHA' | 'OTP' | 'RATE_LIMIT' | 'AUTH_EXPIRED';
export type ExecutionMode = 'AUTO_PILOT' | 'CO_PILOT';
export interface RedisLike {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, expiryMode: 'EX', time: number): Promise<unknown>;
    del(...keys: string[]): Promise<unknown>;
    incr(key: string): Promise<number>;
    expire(key: string, seconds: number): Promise<unknown>;
}
/** Redis key: `portal:paused:{portal}:{candidate_id}` */
export declare function portalPausedKey(portal: PortalName, candidateId: string): string;
/** Idempotent application key: `{candidate_id}:{portal}:{job_id}` */
export declare function buildIdempotencyKey(candidateId: string, portal: PortalName, jobId: string): string;
/**
 * Determines execution mode:
 * - Strict portals (e.g., LinkedIn) and ALL off-site external ATS redirects
 *   route to `CO_PILOT` (never auto-submitted by bot).
 * - Explicit candidate/job `CO_PILOT` preference is always honored.
 */
export declare function resolveExecutionMode(opts: {
    portal: PortalName;
    isExternalRedirect?: boolean;
    configuredMode?: ExecutionMode | null;
}): ExecutionMode;
/**
 * Checks if a candidate's portal session is currently paused for verification or cooldown.
 */
export declare function getCandidatePauseState(redis: RedisLike, portal: PortalName, candidateId: string): Promise<{
    paused: boolean;
    reason?: PauseReason;
    pausedAt?: string;
} | null>;
/**
 * Pauses ONLY this candidate's portal session (DB + Redis TTL) so the BullMQ
 * worker slot is immediately released for all other candidates.
 */
export declare function pauseCandidateSession(redis: RedisLike, supabase: SupabaseClient, input: {
    candidateId: string;
    tenantId?: string | null;
    portal: PortalName;
    reason: PauseReason;
    status?: PortalSessionStatus;
    ttlSeconds?: number;
}): Promise<void>;
/**
 * Portal-Specific CV Strategy for Naukri:
 * - Default `ENABLE_PER_JOB_UPLOAD` is `false` (never overwrite single Naukri profile CV).
 * - Even if explicitly enabled, enforces a conservative daily swap cap in Redis.
 */
export declare function canSwapNaukriProfileResume(redis: RedisLike, candidateId: string): Promise<{
    allowed: boolean;
    reason: string;
}>;
