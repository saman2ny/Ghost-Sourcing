/**
 * ============================================================================
 * Phase 4 Entitlements & Daily Swipe Quota Engine (`entitlements.service.ts`)
 * ============================================================================
 * - Resolves effective tenant/user plan from PostgreSQL (`subscriptions` + `plans`)
 *   with 60-second Redis caching and instant invalidation on billing mutations.
 * - Fails CLOSED on paid actions (never grants unpaid access if DB/cache errors).
 * - Preserves all Phase 1-3 safety/pacing controls: unlimited swipes means
 *   unlimited user triage/queuing, NEVER bypassing portal daily pacing caps.
 * ============================================================================
 */

import Redis from 'ioredis';
import { Response, NextFunction } from 'express';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

export interface ResolvedEntitlement {
  tenantId: string;
  userId: string;
  planCode: string;
  displayName: string;
  audience: 'b2c' | 'b2b' | 'enterprise';
  status: string;
  currency: string;
  provider: string;
  marketScope: 'india' | 'global' | 'all';
  enabledPortals: string[];
  portalModes: Record<string, string>;
  monthlyApplyLimit: number | null;
  monthlyTailorLimit: number | null;
  maxSeats: number | null;
  dailyRightSwipeLimit: number | null;
  autoApplyEnabled: boolean;
  remoteHighSurplusFilter: boolean;
  factLockedTailoringEnabled: boolean;
  watermarkFreeExport: boolean;
  roiEmbedEnabled: boolean;
  cohortDedupDashboard: boolean;
  taxIdGstin: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
}

export interface MonthlyAutomationSnapshot {
  usageMonth: string;
  autoAppliesUsed: number;
  tailoredResumesUsed: number;
  monthlyApplyLimit: number | null;
  monthlyTailorLimit: number | null;
  appliesRemaining: number | null;
  tailorsRemaining: number | null;
}

export interface SwipeUsageSnapshot {
  usageDate: string;
  rightSwipes: number;
  superApplies: number;
  leftSwipes: number;
  dailyLimit: number | null;
  remaining: number | null;
}

const ENTITLEMENT_CACHE_TTL_SEC = 60;

function cacheKey(tenantId: string, userId: string): string {
  return `jobscout:entitlement:${tenantId}:${userId}`;
}

export function getTenantDateIso(timeZone = process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC date if invalid TZ
  }
  return new Date().toISOString().slice(0, 10);
}

export async function invalidateEntitlementCache(redis: Redis | null | undefined, tenantId: string, userId?: string | null): Promise<void> {
  if (!redis) return;
  try {
    if (userId) {
      await redis.del(cacheKey(tenantId, userId));
    }
    const keys = await redis.keys(`jobscout:entitlement:${tenantId}:*`);
    if (keys.length > 0) await redis.del(...keys);
  } catch {
    // Best-effort invalidation
  }
}

export async function resolveEntitlement(
  supabase: SupabaseClient,
  redis: Redis | null | undefined,
  params: { userId: string; role: string; instituteId?: string | null; employerId?: string | null }
): Promise<ResolvedEntitlement> {
  const tenantId = params.instituteId || params.employerId || params.userId;
  const key = cacheKey(tenantId, params.userId);

  if (redis) {
    try {
      const cached = await redis.get(key);
      if (cached) return JSON.parse(cached) as ResolvedEntitlement;
    } catch {
      // Fall through to DB
    }
  }

  // Least-privilege rule: even FATHER_ADMIN receives NO hardcoded paid bypass on /swipe.
  // Look up active / trialing / grace-period subscription:
  // 1) User-level B2C subscription, OR
  // 2) Org-level B2B subscription (for Institute Admin, Institute Candidate, or Employer)
  const { data: subs, error: subErr } = await supabase
    .from('subscriptions')
    .select('*')
    .eq('tenant_id', tenantId)
    .in('status', ['trialing', 'active', 'past_due'])
    .order('updated_at', { ascending: false })
    .limit(5);

  if (subErr) {
    throw new Error(`Entitlement lookup failed: ${subErr.message}`);
  }

  const nowMs = Date.now();
  const activeSub = ((subs || []) as Array<Record<string, unknown>>).find((s) => {
    if (s.status === 'past_due') {
      const grace = s.grace_period_ends_at ? new Date(String(s.grace_period_ends_at)).getTime() : 0;
      return grace > nowMs;
    }
    if (s.current_period_end) {
      return new Date(String(s.current_period_end)).getTime() > nowMs;
    }
    return true;
  });

  const planCode = activeSub ? String(activeSub.plan_code) : 'free_in';
  const { data: planRow, error: planErr } = await supabase
    .from('plans')
    .select('*')
    .eq('code', planCode)
    .single();

  if (planErr || !planRow) {
    throw new Error(`Plan definition missing for code=${planCode}`);
  }

  const enabledPortalsRaw = activeSub?.enabled_portals ?? planRow.enabled_portals;
  const enabledPortals = Array.isArray(enabledPortalsRaw)
    ? enabledPortalsRaw.map(String)
    : ['indeed', 'company_direct'];
  const portalModesRaw = activeSub?.portal_modes ?? planRow.portal_modes;
  const portalModes: Record<string, string> =
    portalModesRaw && typeof portalModesRaw === 'object' && !Array.isArray(portalModesRaw)
      ? (portalModesRaw as Record<string, string>)
      : {};
  // Hard safety invariant: LinkedIn is NEVER auto-submitted even if misconfigured
  if (portalModes.linkedin_copilot) portalModes.linkedin_copilot = 'copilot_manual';
  if (portalModes.linkedin) portalModes.linkedin = 'copilot_manual';

  const resolved: ResolvedEntitlement = {
    tenantId,
    userId: params.userId,
    planCode: String(planRow.code),
    displayName: String(planRow.display_name),
    audience: planRow.audience as 'b2c' | 'b2b' | 'enterprise',
    status: activeSub ? String(activeSub.status) : 'active',
    currency: activeSub ? String(activeSub.currency || 'INR') : 'INR',
    provider: activeSub ? String(activeSub.provider || 'mock') : 'mock',
    marketScope: (String(activeSub?.market_scope || planRow.market_scope || 'india') as 'india' | 'global' | 'all'),
    enabledPortals,
    portalModes,
    monthlyApplyLimit:
      activeSub?.monthly_apply_limit != null
        ? Number(activeSub.monthly_apply_limit)
        : (planRow.monthly_apply_limit != null ? Number(planRow.monthly_apply_limit) : null),
    monthlyTailorLimit:
      activeSub?.monthly_tailor_limit != null
        ? Number(activeSub.monthly_tailor_limit)
        : (planRow.monthly_tailor_limit != null ? Number(planRow.monthly_tailor_limit) : null),
    maxSeats: activeSub?.seat_limit != null ? Number(activeSub.seat_limit) : (planRow.max_seats != null ? Number(planRow.max_seats) : null),
    dailyRightSwipeLimit: planRow.daily_right_swipe_limit != null ? Number(planRow.daily_right_swipe_limit) : null,
    autoApplyEnabled: Boolean(planRow.auto_apply_enabled),
    remoteHighSurplusFilter: Boolean(planRow.remote_high_surplus_filter),
    factLockedTailoringEnabled: Boolean(planRow.fact_locked_tailoring_enabled),
    watermarkFreeExport: Boolean(planRow.watermark_free_export),
    roiEmbedEnabled: Boolean(planRow.roi_embed_enabled),
    cohortDedupDashboard: Boolean(planRow.cohort_dedup_dashboard),
    taxIdGstin: activeSub?.tax_id_gstin ? String(activeSub.tax_id_gstin) : null,
    cancelAtPeriodEnd: Boolean(activeSub?.cancel_at_period_end),
    currentPeriodEnd: activeSub?.current_period_end ? String(activeSub.current_period_end) : null,
  };

  if (redis) {
    await redis.set(key, JSON.stringify(resolved), 'EX', ENTITLEMENT_CACHE_TTL_SEC).catch(() => {});
  }
  return resolved;
}

export async function getDailySwipeUsage(
  supabase: SupabaseClient,
  userId: string,
  dailyLimit: number | null
): Promise<SwipeUsageSnapshot> {
  const usageDate = getTenantDateIso();
  const { data } = await supabase
    .from('daily_swipe_usage')
    .select('*')
    .eq('user_id', userId)
    .eq('usage_date', usageDate)
    .single();

  const rightSwipes = Number(data?.right_swipes || 0);
  const superApplies = Number(data?.super_applies || 0);
  const leftSwipes = Number(data?.left_swipes || 0);
  const used = rightSwipes + superApplies;
  const remaining = dailyLimit == null ? null : Math.max(0, dailyLimit - used);

  return { usageDate, rightSwipes, superApplies, leftSwipes, dailyLimit, remaining };
}

export function getTenantMonthIso(timeZone = process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata'): string {
  return getTenantDateIso(timeZone).slice(0, 7);
}

export function isPortalEnabled(ent: ResolvedEntitlement, portal: string): boolean {
  const norm = String(portal || '').trim().toLowerCase();
  if (!norm) return true;
  if (norm === 'linkedin') return ent.enabledPortals.includes('linkedin_copilot');
  return ent.enabledPortals.includes(norm);
}

export async function getMonthlyAutomationUsage(
  supabase: SupabaseClient,
  tenantId: string,
  userId: string,
  monthlyApplyLimit: number | null,
  monthlyTailorLimit: number | null
): Promise<MonthlyAutomationSnapshot> {
  const usageMonth = getTenantMonthIso();
  const { data } = await supabase
    .from('monthly_automation_usage')
    .select('auto_applies_used, tailored_resumes_used')
    .eq('tenant_id', tenantId)
    .eq('user_id', userId)
    .eq('usage_month', usageMonth)
    .single();

  const autoAppliesUsed = Number(data?.auto_applies_used || 0);
  const tailoredResumesUsed = Number(data?.tailored_resumes_used || 0);
  return {
    usageMonth,
    autoAppliesUsed,
    tailoredResumesUsed,
    monthlyApplyLimit,
    monthlyTailorLimit,
    appliesRemaining: monthlyApplyLimit == null ? null : Math.max(0, monthlyApplyLimit - autoAppliesUsed),
    tailorsRemaining: monthlyTailorLimit == null ? null : Math.max(0, monthlyTailorLimit - tailoredResumesUsed),
  };
}

export async function consumeMonthlyAutomationQuota(
  supabase: SupabaseClient,
  tenantId: string,
  userId: string,
  delta: { applies?: number; tailors?: number },
  limits: { monthlyApplyLimit: number | null; monthlyTailorLimit: number | null }
): Promise<{ ok: true; usage: MonthlyAutomationSnapshot } | { ok: false; code: 'MONTHLY_APPLY_LIMIT_REACHED' | 'MONTHLY_TAILOR_LIMIT_REACHED'; usage: MonthlyAutomationSnapshot }> {
  const current = await getMonthlyAutomationUsage(
    supabase,
    tenantId,
    userId,
    limits.monthlyApplyLimit,
    limits.monthlyTailorLimit
  );
  const addApplies = Math.max(0, delta.applies || 0);
  const addTailors = Math.max(0, delta.tailors || 0);

  if (addApplies > 0 && limits.monthlyApplyLimit != null && current.autoAppliesUsed + addApplies > limits.monthlyApplyLimit) {
    return { ok: false, code: 'MONTHLY_APPLY_LIMIT_REACHED', usage: current };
  }
  if (addTailors > 0 && limits.monthlyTailorLimit != null && current.tailoredResumesUsed + addTailors > limits.monthlyTailorLimit) {
    return { ok: false, code: 'MONTHLY_TAILOR_LIMIT_REACHED', usage: current };
  }

  const nextApplies = current.autoAppliesUsed + addApplies;
  const nextTailors = current.tailoredResumesUsed + addTailors;
  await supabase.from('monthly_automation_usage').upsert(
    {
      tenant_id: tenantId,
      user_id: userId,
      usage_month: current.usageMonth,
      auto_applies_used: nextApplies,
      tailored_resumes_used: nextTailors,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'tenant_id,user_id,usage_month' }
  );

  return {
    ok: true,
    usage: {
      ...current,
      autoAppliesUsed: nextApplies,
      tailoredResumesUsed: nextTailors,
      appliesRemaining: limits.monthlyApplyLimit == null ? null : Math.max(0, limits.monthlyApplyLimit - nextApplies),
      tailorsRemaining: limits.monthlyTailorLimit == null ? null : Math.max(0, limits.monthlyTailorLimit - nextTailors),
    },
  };
}

export type EntitlementFeature =
  | 'autoApplyEnabled'
  | 'remoteHighSurplusFilter'
  | 'factLockedTailoringEnabled'
  | 'watermarkFreeExport'
  | 'roiEmbedEnabled'
  | 'cohortDedupDashboard';

/**
 * Fail-closed Express middleware enforcing a paid feature flag.
 * Returns HTTP 402 Payment Required when the tenant/user plan lacks the feature,
 * or HTTP 503 if the entitlement lookup itself fails (never fails open).
 */
export function requireEntitlement(
  supabase: SupabaseClient,
  redis: Redis | null | undefined,
  feature: EntitlementFeature,
  friendlyName: string
) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    try {
      const ent = await resolveEntitlement(supabase, redis, {
        userId: req.user.id,
        role: req.user.role,
        instituteId: req.user.institute_id,
        employerId: req.user.employer_id,
      });
      if (!ent[feature]) {
        return res.status(402).json({
          error: `${friendlyName} requires an upgraded plan (current plan: ${ent.displayName}).`,
          code: 'ENTITLEMENT_REQUIRED',
          feature,
          currentPlan: ent.planCode,
          upgradePath: '/billing',
        });
      }
      return next();
    } catch (err) {
      return res.status(503).json({
        error: 'Entitlement verification temporarily unavailable; paid action denied fail-closed.',
        detail: err instanceof Error ? err.message : 'unknown',
      });
    }
  };
}
