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

const DEFAULT_PAUSE_TTL_SECONDS = Math.max(
  300,
  Number(process.env.PORTAL_PAUSE_TTL_SECONDS || 1800) || 1800
);

const STRICT_COPILOT_PORTALS = new Set(
  String(process.env.STRICT_COPILOT_PORTALS || 'linkedin')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);

/** Redis key: `portal:paused:{portal}:{candidate_id}` */
export function portalPausedKey(portal: PortalName, candidateId: string): string {
  return `portal:paused:${portal}:${candidateId}`;
}

/** Idempotent application key: `{candidate_id}:{portal}:{job_id}` */
export function buildIdempotencyKey(candidateId: string, portal: PortalName, jobId: string): string {
  const cleanJob = String(jobId || '').trim().replace(/\s+/g, '_').slice(0, 120);
  return `${candidateId}:${portal}:${cleanJob}`;
}

/**
 * Determines execution mode:
 * - Strict portals (e.g., LinkedIn) and ALL off-site external ATS redirects
 *   route to `CO_PILOT` (never auto-submitted by bot).
 * - Explicit candidate/job `CO_PILOT` preference is always honored.
 */
export function resolveExecutionMode(opts: {
  portal: PortalName;
  isExternalRedirect?: boolean;
  configuredMode?: ExecutionMode | null;
}): ExecutionMode {
  if (opts.configuredMode === 'CO_PILOT') return 'CO_PILOT';
  if (opts.isExternalRedirect) return 'CO_PILOT';
  if (STRICT_COPILOT_PORTALS.has(opts.portal.toLowerCase())) return 'CO_PILOT';
  return 'AUTO_PILOT';
}

/**
 * Checks if a candidate's portal session is currently paused for verification or cooldown.
 */
export async function getCandidatePauseState(
  redis: RedisLike,
  portal: PortalName,
  candidateId: string
): Promise<{ paused: boolean; reason?: PauseReason; pausedAt?: string } | null> {
  const raw = await redis.get(portalPausedKey(portal, candidateId)).catch(() => null);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { reason?: PauseReason; pausedAt?: string };
    return { paused: true, reason: parsed.reason, pausedAt: parsed.pausedAt };
  } catch {
    return { paused: true };
  }
}

/**
 * Pauses ONLY this candidate's portal session (DB + Redis TTL) so the BullMQ
 * worker slot is immediately released for all other candidates.
 */
export async function pauseCandidateSession(
  redis: RedisLike,
  supabase: SupabaseClient,
  input: {
    candidateId: string;
    tenantId?: string | null;
    portal: PortalName;
    reason: PauseReason;
    status?: PortalSessionStatus;
    ttlSeconds?: number;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const status: PortalSessionStatus =
    input.status || (input.reason === 'RATE_LIMIT' ? 'COOLDOWN' : 'PAUSED_FOR_VERIFICATION');
  const ttl = Math.max(60, input.ttlSeconds || DEFAULT_PAUSE_TTL_SECONDS);

  await redis
    .set(
      portalPausedKey(input.portal, input.candidateId),
      JSON.stringify({ status, reason: input.reason, pausedAt: nowIso }),
      'EX',
      ttl
    )
    .catch(() => {});

  // Best-effort upsert into portal_sessions (safe even before migration 006 is applied)
  try {
    await supabase.from('portal_sessions').upsert(
      {
        tenant_id: input.tenantId || null,
        candidate_id: input.candidateId,
        portal: input.portal,
        status,
        pause_reason: input.reason,
        paused_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'candidate_id,portal' }
    );
  } catch {
    // Non-fatal if migration hasn't been executed yet on remote Supabase
  }
}

/**
 * Portal-Specific CV Strategy for Naukri:
 * - Default `ENABLE_PER_JOB_UPLOAD` is `false` (never overwrite single Naukri profile CV).
 * - Even if explicitly enabled, enforces a conservative daily swap cap in Redis.
 */
export async function canSwapNaukriProfileResume(
  redis: RedisLike,
  candidateId: string
): Promise<{ allowed: boolean; reason: string }> {
  const enabled = String(process.env.ENABLE_PER_JOB_UPLOAD || 'false').toLowerCase() === 'true';
  if (!enabled) {
    return {
      allowed: false,
      reason: 'ENABLE_PER_JOB_UPLOAD=false: keeping active Naukri master resume attached to avoid upload churn.',
    };
  }
  const dailyCap = Math.max(1, Number(process.env.NAUKRI_DAILY_CV_SWAP_CAP || 1) || 1);
  const today = new Date().toISOString().slice(0, 10);
  const key = `portal:cv-swap:naukri:${candidateId}:${today}`;
  const current = Number((await redis.get(key).catch(() => null)) || 0);
  if (current >= dailyCap) {
    return {
      allowed: false,
      reason: `Daily Naukri CV swap cap reached (${current}/${dailyCap}).`,
    };
  }
  await redis.incr(key).catch(() => {});
  await redis.expire(key, 86400).catch(() => {});
  return { allowed: true, reason: `Swap ${current + 1}/${dailyCap} allowed.` };
}
