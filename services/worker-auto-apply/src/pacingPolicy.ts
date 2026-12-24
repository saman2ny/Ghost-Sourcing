export type DailyCapInput = {
  appliedLast24h: number;
  externalLast24h?: number;
  maxNativePerDay?: number;
  windowQuota?: number;
};

export type DailyCapResult = {
  canProceed: boolean;
  remainingInWindow: number;
  stopReason?: 'DAILY_LIMIT';
};

/**
 * Enforces a rolling 24-hour native apply ceiling and a per-batch window quota.
 * - maxNativePerDay: hard ceiling over rolling 24h (default 40)
 * - windowQuota: max applies allowed in this scheduled batch/window (default 15)
 *
 * remainingInWindow is how many more native applies may proceed in this batch now.
 */
export function evaluateDailyCap(input: DailyCapInput): DailyCapResult {
  const appliedLast24h = Math.max(0, Math.floor(Number(input.appliedLast24h) || 0));
  const maxNativePerDay = Math.max(1, Math.floor(Number(input.maxNativePerDay ?? 40) || 40));
  const windowQuota = Math.max(1, Math.floor(Number(input.windowQuota ?? 15) || 15));

  const remainingDaily = Math.max(0, maxNativePerDay - appliedLast24h);
  const remainingInWindow = Math.min(windowQuota, remainingDaily);

  if (remainingInWindow <= 0) {
    return { canProceed: false, remainingInWindow: 0, stopReason: 'DAILY_LIMIT' };
  }
  return { canProceed: true, remainingInWindow };
}

export type NaukriFailureCode =
  | 'DAILY_LIMIT'
  | 'CAPTCHA_BLOCK'
  | 'SESSION_EXPIRED'
  | 'UNANSWERED_SCREENING'
  | 'APPLY_ERROR';

export type ClassifyNaukriErrorInput = {
  errorMessage?: string | null;
  pageText?: string | null;
  httpStatus?: number | null;
};

export function classifyNaukriError(input: ClassifyNaukriErrorInput): NaukriFailureCode {
  const msg = String(input.errorMessage || '').toLowerCase();
  const page = String(input.pageText || '').toLowerCase();
  const status = Number(input.httpStatus ?? 0);
  const hay = `${msg}\n${page}`;

  if (
    hay.includes('daily limit') ||
    hay.includes('daily quota') ||
    hay.includes('you have reached the maximum number of applications') ||
    hay.includes('maximum number of applications') ||
    hay.includes('apply limit reached') ||
    hay.includes('limit reached for today')
  ) {
    return 'DAILY_LIMIT';
  }

  if (
    status === 429 && (hay.includes('captcha') || hay.includes('challenge') || hay.includes('blocked')) ||
    hay.includes('captcha') ||
    hay.includes('recaptcha') ||
    hay.includes('hcaptcha') ||
    hay.includes('unusual activity') ||
    hay.includes('automated access') ||
    hay.includes('access denied') && hay.includes('captcha') ||
    hay.includes('verify you are human') ||
    hay.includes('bot detection')
  ) {
    return 'CAPTCHA_BLOCK';
  }

  if (
    status === 401 ||
    status === 403 && (hay.includes('session') || hay.includes('login') || hay.includes('unauthorized')) ||
    hay.includes('session expired') ||
    hay.includes('session has expired') ||
    hay.includes('please login') ||
    hay.includes('please log in') ||
    hay.includes('login to continue') ||
    hay.includes('not_logged_in') ||
    hay.includes('naukri_not_logged_in') ||
    hay.includes('verification_required')
  ) {
    return 'SESSION_EXPIRED';
  }

  if (
    hay.includes('unanswered_screening') ||
    hay.includes('unrecognized question') ||
    hay.includes('could not answer screening') ||
    hay.includes('screening question not answered')
  ) {
    return 'UNANSWERED_SCREENING';
  }

  return 'APPLY_ERROR';
}

export function shouldHaltBatch(code: NaukriFailureCode): boolean {
  return code === 'DAILY_LIMIT' || code === 'CAPTCHA_BLOCK' || code === 'SESSION_EXPIRED';
}

export function shouldRefreshProfile(
  lastRefreshedAtIso: string | null,
  nowIso: string,
  minIntervalHours = 48,
): boolean {
  if (!lastRefreshedAtIso) return true;
  const last = Date.parse(lastRefreshedAtIso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(last) || !Number.isFinite(now)) return true;
  const minMs = Math.max(0, minIntervalHours) * 60 * 60 * 1000;
  return (now - last) >= minMs;
}

/**
 * Phase 3 — Behavioral Pacing:
 * Triangular-distribution human-like jitter delay (clusters naturally around midpoint
 * instead of uniform robotic intervals).
 */
export function humanPacingDelayMs(minMs = 2500, maxMs = 7500): number {
  const lo = Math.max(250, Math.floor(minMs));
  const hi = Math.max(lo + 100, Math.floor(maxMs));
  const u = (Math.random() + Math.random()) / 2;
  return Math.round(lo + u * (hi - lo));
}

export interface CandidateNetworkProfile {
  viewport: { width: number; height: number };
  timezoneId: string;
  locale: string;
}

const VIEWPORT_POOL: ReadonlyArray<{ width: number; height: number }> = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
  { width: 1280, height: 800 },
  { width: 1600, height: 900 },
];

/**
 * Phase 3 — Network & Context Hygiene:
 * Deterministic per-candidate desktop viewport/locale profile so each candidate
 * keeps a consistent, non-cloned browser profile across sessions.
 */
export function deterministicCandidateProfile(candidateId: string, region = 'IN'): CandidateNetworkProfile {
  let hash = 0;
  for (let i = 0; i < candidateId.length; i += 1) {
    hash = (hash * 31 + candidateId.charCodeAt(i)) >>> 0;
  }
  const viewport = VIEWPORT_POOL[hash % VIEWPORT_POOL.length];
  const r = region.toUpperCase();
  const timezoneId =
    r === 'US' ? 'America/New_York' : r === 'UK' ? 'Europe/London' : r === 'EU' ? 'Europe/Berlin' : 'Asia/Kolkata';
  const locale = r === 'US' ? 'en-US' : r === 'UK' ? 'en-GB' : 'en-IN';
  return { viewport, timezoneId, locale };
}
