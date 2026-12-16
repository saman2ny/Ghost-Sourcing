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
export declare function evaluateDailyCap(input: DailyCapInput): DailyCapResult;
export type NaukriFailureCode = 'DAILY_LIMIT' | 'CAPTCHA_BLOCK' | 'SESSION_EXPIRED' | 'UNANSWERED_SCREENING' | 'APPLY_ERROR';
export type ClassifyNaukriErrorInput = {
    errorMessage?: string | null;
    pageText?: string | null;
    httpStatus?: number | null;
};
export declare function classifyNaukriError(input: ClassifyNaukriErrorInput): NaukriFailureCode;
export declare function shouldHaltBatch(code: NaukriFailureCode): boolean;
export declare function shouldRefreshProfile(lastRefreshedAtIso: string | null, nowIso: string, minIntervalHours?: number): boolean;
