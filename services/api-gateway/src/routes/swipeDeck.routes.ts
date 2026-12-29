/**
 * ============================================================================
 * Phase 2 & Phase 3: Swipe Deck, RealPay Matching & Safe Auto-Apply Dispatch
 * (`swipeDeck.routes.ts`)
 * ============================================================================
 * - `GET  /api/swipe/deck`: Pulls live jobs from `employer_jobs` + `ats_jobs`,
 *   filters out already-swiped roles, enriches each card with live RealPay
 *   monthly surplus, and enforces fail-closed `402` on `remoteHighSurplus` filter.
 * - `POST /api/swipe/action`: Enforces Phase 4 `daily_right_swipe_limit` (`429`
 *   on 16th right-swipe for Free), records `swipe_events`, updates
 *   `swipe_preferences_vector` on left-swipe skip reasons, creates `matches` on
 *   employer jobs, and writes Phase 3 `swipe_dispatch_queue` respecting mode:
 *     - `save_only` (Free default) -> `status = 'saved'`
 *     - `review_before_send` (Pro/Institute default Co-Pilot) -> `awaiting_review`
 *     - `auto_apply` / `super_tailor_apply` (Pro/Institute opt-in, 402 on Free)
 *       -> dispatches safely through existing BullMQ `globalQueue` with all
 *       AutoShortlist v2 pacing, dedupe, and CAPTCHA/OTP pause guards intact!
 * - `GET  /api/swipe/queue` & `POST /api/swipe/queue/:id/approve`
 * - `GET/PUT /api/swipe/preferences`
 * ============================================================================
 */

import { Router, Response } from 'express';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
import {
  consumeMonthlyAutomationQuota,
  getDailySwipeUsage,
  getTenantDateIso,
  isPortalEnabled,
  resolveEntitlement,
} from '../services/entitlements.service';
import { computeIndiaFy2526AnnualTax, computeRealPayReceipt } from './realpay.routes';
import { emitNotification } from '../services/notification.service';

export function createSwipeDeckRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  globalQueue: Queue,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();
  router.use(requireAuth);

  // --------------------------------------------------------------------------
  // 1. PREFERENCES VECTOR (`GET / PUT /api/swipe/preferences`)
  // --------------------------------------------------------------------------
  router.get('/preferences', async (req: AuthedRequest, res: Response) => {
    const { data } = await supabase
      .from('swipe_preferences_vector')
      .select('*')
      .eq('user_id', req.user!.id)
      .single();

    return res.json({
      ok: true,
      preferences: data || {
        user_id: req.user!.id,
        min_surplus_inr: 0,
        preferred_cities: ['Bengaluru', 'Chennai', 'Hyderabad'],
        preferred_work_modes: ['remote', 'hybrid', 'onsite'],
        skill_weights: {},
        company_penalties: {},
        housing_type: 'solo_1bhk',
      },
    });
  });

  router.put('/preferences', async (req: AuthedRequest, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const housingType = ['pg_shared', 'shared_2bhk', 'solo_1bhk'].includes(String(b.housingType))
      ? String(b.housingType)
      : 'solo_1bhk';
    const minSurplusInr = Math.max(0, Number(b.minSurplusInr || 0));
    const preferredCities = Array.isArray(b.preferredCities) ? b.preferredCities.map(String).slice(0, 10) : [];
    const preferredWorkModes = Array.isArray(b.preferredWorkModes)
      ? b.preferredWorkModes.map(String).filter((m) => ['remote', 'hybrid', 'onsite'].includes(m))
      : ['remote', 'hybrid', 'onsite'];

    const { data, error } = await supabase
      .from('swipe_preferences_vector')
      .upsert(
        {
          user_id: req.user!.id,
          min_surplus_inr: minSurplusInr,
          preferred_cities: preferredCities,
          preferred_work_modes: preferredWorkModes,
          housing_type: housingType,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, preferences: data });
  });

  // --------------------------------------------------------------------------
  // 2. REALPAY-ENRICHED SWIPE DECK (`GET /api/swipe/deck`)
  // --------------------------------------------------------------------------
  router.get('/deck', async (req: AuthedRequest, res: Response) => {
    const remoteOnly = req.query.remoteOnly === 'true';
    const remoteHighSurplus = req.query.remoteHighSurplus === 'true' || remoteOnly;
    const minSurplus = Math.max(0, Math.min(500_000, Number(req.query.minSurplus || 0) || 0));
    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 25) || 25));

    let ent;
    try {
      ent = await resolveEntitlement(supabase, redis, {
        userId: req.user!.id,
        role: req.user!.role,
        instituteId: req.user!.institute_id,
        employerId: req.user!.employer_id,
      });
    } catch (err) {
      return res.status(503).json({ error: 'Entitlement lookup unavailable; deck access denied fail-closed.' });
    }

    if ((remoteHighSurplus || minSurplus > 0) && !ent.remoteHighSurplusFilter) {
      return res.status(402).json({
        error: 'Remote & high-savings filter requires Individual Pro or an Institute plan.',
        code: 'ENTITLEMENT_REQUIRED',
        feature: 'remoteHighSurplusFilter',
      });
    }

    const [{ data: swipedRows }, { data: prefRow }, { data: rentRows }, { data: empJobs }, { data: atsJobs }] =
      await Promise.all([
        supabase.from('swipe_events').select('job_id').eq('user_id', req.user!.id).limit(500),
        supabase.from('swipe_preferences_vector').select('*').eq('user_id', req.user!.id).single(),
        supabase.from('rent_benchmarks').select('country_code, currency, city, area, housing_type, median_monthly_rent_inr, est_commute_monthly_inr, typical_deposit_months, source_label, data_source_type'),
        supabase.from('employer_jobs').select('id, employer_id, title, skills, experience_band, location, work_mode, ctc_range, description, created_at').eq('status', 'OPEN').order('created_at', { ascending: false }).limit(20),
        supabase.from('ats_jobs').select('id, company, title, location, salary_min_inr_lpa, salary_max_inr_lpa, apply_url, source, posted_at').eq('status', 'active').eq('is_stale_ghost_risk', false).order('last_seen_at', { ascending: false }).limit(60),
      ]);

    const swipedSet = new Set(((swipedRows || []) as Array<{ job_id: string }>).map((r) => String(r.job_id)));
    const housingType = (prefRow?.housing_type || 'solo_1bhk') as 'pg_shared' | 'shared_2bhk' | 'solo_1bhk';
    const companyPenalties = (prefRow?.company_penalties || {}) as Record<string, number>;
    const rents = (rentRows || []) as Array<Record<string, unknown>>;

    const COUNTRY_META: Record<string, { currency: string; locale: string; name: string }> = {
      IN: { currency: 'INR', locale: 'en-IN', name: 'India' },
      CA: { currency: 'CAD', locale: 'en-CA', name: 'Canada' },
      US: { currency: 'USD', locale: 'en-US', name: 'United States' },
      GB: { currency: 'GBP', locale: 'en-GB', name: 'United Kingdom' },
      DE: { currency: 'EUR', locale: 'de-DE', name: 'Germany' },
      NL: { currency: 'EUR', locale: 'nl-NL', name: 'Netherlands' },
      IE: { currency: 'EUR', locale: 'en-IE', name: 'Ireland' },
      AE: { currency: 'AED', locale: 'en-AE', name: 'UAE' },
      SG: { currency: 'SGD', locale: 'en-SG', name: 'Singapore' },
      AU: { currency: 'AUD', locale: 'en-AU', name: 'Australia' },
      JP: { currency: 'JPY', locale: 'ja-JP', name: 'Japan' },
    };

    const detectJobCountry = (loc: string): string | null => {
      const l = (loc || '').toLowerCase();
      if (/\b(canada|toronto|vancouver|montreal|ottawa|calgary|waterloo|edmonton|winnipeg|ontario|,\s*on\b|,\s*bc\b|,\s*qc\b|,\s*ab\b)\b/.test(l)) return 'CA';
      if (/\b(united states|usa|u\.s\.|new york|san francisco|san antonio|seattle|austin|boston|chicago|los angeles|dallas|denver|atlanta|miami|california|texas|,\s*(ca|ny|tx|wa|ma|il|co|ga|fl|va|nc|az|oh|pa|nj)\b)\b/.test(l)) return 'US';
      if (/\b(united kingdom|uk|london|manchester|edinburgh|birmingham|bristol|glasgow|england|scotland)\b/.test(l)) return 'GB';
      if (/\b(germany|berlin|munich|hamburg|frankfurt|stuttgart)\b/.test(l)) return 'DE';
      if (/\b(netherlands|amsterdam|rotterdam|utrecht|eindhoven)\b/.test(l)) return 'NL';
      if (/\b(ireland|dublin|cork|galway)\b/.test(l)) return 'IE';
      if (/\b(uae|dubai|abu dhabi|united arab emirates)\b/.test(l)) return 'AE';
      if (/\b(singapore)\b/.test(l)) return 'SG';
      if (/\b(australia|sydney|melbourne|brisbane|perth|adelaide)\b/.test(l)) return 'AU';
      if (/\b(japan|tokyo|osaka|yokohama|kyoto)\b/.test(l)) return 'JP';
      if (/\b(india|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|noida|gurugram|gurgaon|delhi|kolkata|kochi|ahmedabad|jaipur|indore|coimbatore|thiruvananthapuram|chandigarh)\b/.test(l)) return 'IN';
      return null;
    };

    // Strict same-country rent resolution: NEVER apply INR rent to a non-IN job,
    // and NEVER default unknown locations to IN / INR.
    const resolveJobRent = (loc: string, workMode: 'remote' | 'hybrid' | 'onsite') => {
      const cc = detectJobCountry(loc);
      const meta = cc ? COUNTRY_META[cc] || null : null;
      if (workMode === 'remote') {
        return {
          countryCode: cc,
          currency: meta ? meta.currency : null,
          locale: meta ? meta.locale : null,
          city: 'Remote',
          area: 'Work from home',
          rent: meta ? 0 : null,
          commute: 0,
          depositMonths: 0,
          rentKnown: Boolean(meta),
          rentResolutionLevel: meta ? 'remote' : 'unavailable',
          rentSourceLabel: meta ? 'Remote (0 rent)' : 'Rent data unavailable',
        };
      }
      if (!cc || !meta) {
        return {
          countryCode: null as string | null,
          currency: null as string | null,
          locale: null as string | null,
          city: loc || 'Location',
          area: 'City',
          rent: null as number | null,
          commute: 0,
          depositMonths: 0,
          rentKnown: false,
          rentResolutionLevel: 'unavailable',
          rentSourceLabel: 'Rent data unavailable',
        };
      }
      const low = (loc || '').toLowerCase();
      const sameCountry = rents.filter((r) => String(r.country_code || '').toUpperCase() === cc && r.housing_type === housingType);
      const exact = sameCountry.find((r) => low.includes(String(r.city).toLowerCase()));
      if (exact) {
        const comm = Math.round(Number(exact.est_commute_monthly_inr || 0) * (workMode === 'hybrid' ? 0.6 : 1));
        return {
          countryCode: cc,
          currency: String(exact.currency || meta.currency),
          locale: meta.locale,
          city: String(exact.city),
          area: String(exact.area),
          rent: Number(exact.median_monthly_rent_inr),
          commute: comm,
          depositMonths: Number(exact.typical_deposit_months || 1),
          rentKnown: true,
          rentResolutionLevel: 'exact_city',
          rentSourceLabel: String(exact.data_source_type || exact.source_label || '2026 Baseline'),
        };
      }
      if (sameCountry.length > 0) {
        const sorted = [...sameCountry].sort((a, b) => Number(a.median_monthly_rent_inr) - Number(b.median_monthly_rent_inr));
        const med = sorted[Math.floor(sorted.length / 2)];
        const comm = Math.round(Number(med.est_commute_monthly_inr || 0) * (workMode === 'hybrid' ? 0.6 : 1));
        return {
          countryCode: cc,
          currency: String(med.currency || meta.currency),
          locale: meta.locale,
          city: loc.split(',')[0].trim() || meta.name,
          area: `${meta.name} avg`,
          rent: Number(med.median_monthly_rent_inr),
          commute: comm,
          depositMonths: Number(med.typical_deposit_months || 1),
          rentKnown: true,
          rentResolutionLevel: 'country_baseline',
          rentSourceLabel: `Estimated from ${meta.name} avg`,
        };
      }
      return {
        countryCode: cc,
        currency: meta.currency,
        locale: meta.locale,
        city: loc.split(',')[0].trim() || meta.name,
        area: meta.name,
        rent: null as number | null,
        commute: 0,
        depositMonths: 0,
        rentKnown: false,
        rentResolutionLevel: 'unavailable',
        rentSourceLabel: 'Rent data unavailable',
      };
    };

    const buildHonestRealPay = (
      bm: ReturnType<typeof resolveJobRent>,
      annualInrLpa: number | null,
      title: string
    ) => {
      const isUnpriced = annualInrLpa == null || annualInrLpa <= 0 || /\bunpaid\b/i.test(title);
      if (isUnpriced || bm.countryCode !== 'IN') {
        return {
          countryCode: bm.countryCode,
          currency: bm.currency,
          locale: bm.locale,
          payKnown: false,
          payListed: false,
          rentKnown: bm.rentKnown,
          rentAvailable: bm.rentKnown,
          rentResolutionLevel: bm.rentResolutionLevel,
          rentSourceLabel: bm.rentSourceLabel,
          monthlyInHand: null as number | null,
          monthlyRent: bm.rent,
          monthlyCommute: bm.commute,
          monthlySurplus: null as number | null,
          monthlyNetSurplus: null as number | null,
          keptPct: null as number | null,
          savingsRatePct: null as number | null,
          monthlyInHandInr: 0,
          monthlyRentInr: bm.rent ?? 0,
          monthlyCommuteInr: bm.commute,
          monthlyNetSurplusInr: 0,
          city: bm.city,
          area: bm.area,
        };
      }
      const grossAnnual = annualInrLpa * 100_000;
      const annualTax = computeIndiaFy2526AnnualTax(grossAnnual);
      const monthlyInHand = Math.max(0, Math.round((grossAnnual - annualTax) / 12 - 1800 - 200));
      const rent = bm.rent ?? 0;
      const commute = bm.commute;
      const surplus = bm.rentKnown ? monthlyInHand - rent - commute : null;
      const keptPct = surplus != null && monthlyInHand > 0 ? Math.round((surplus / monthlyInHand) * 100) : null;
      return {
        countryCode: 'IN',
        currency: 'INR',
        locale: 'en-IN',
        payKnown: true,
        payListed: true,
        rentKnown: bm.rentKnown,
        rentAvailable: bm.rentKnown,
        rentResolutionLevel: bm.rentResolutionLevel,
        rentSourceLabel: bm.rentSourceLabel,
        monthlyInHand,
        monthlyRent: bm.rent,
        monthlyCommute: commute,
        monthlySurplus: surplus,
        monthlyNetSurplus: surplus,
        keptPct,
        savingsRatePct: keptPct,
        monthlyInHandInr: monthlyInHand,
        monthlyRentInr: rent,
        monthlyCommuteInr: commute,
        monthlyNetSurplusInr: surplus ?? 0,
        city: bm.city,
        area: bm.area,
      };
    };

    const cards: Array<Record<string, unknown>> = [];

    for (const j of (empJobs || []) as Array<Record<string, unknown>>) {
      const jobId = `emp:${j.id}`;
      if (swipedSet.has(jobId)) continue;
      const loc = String(j.location || 'Bengaluru');
      const wmLow = String(j.work_mode || 'hybrid').toLowerCase();
      const workMode: 'remote' | 'hybrid' | 'onsite' = wmLow.includes('remote') ? 'remote' : wmLow.includes('on') ? 'onsite' : 'hybrid';
      const ctcMatch = String(j.ctc_range || '').match(/(\d+(?:\.\d+)?)/);
      const parsedLpa = ctcMatch ? Number(ctcMatch[1]) : null;
      const bm = resolveJobRent(loc, workMode);
      const realpay = buildHonestRealPay(bm, parsedLpa, String(j.title || ''));
      cards.push({
        jobId,
        kind: 'employer_direct',
        portal: 'company_direct',
        employerOrgId: j.employer_id,
        company: 'Verified JobScout Employer',
        title: j.title,
        location: loc,
        workMode,
        skills: Array.isArray(j.skills) ? j.skills : [],
        ctcLabel: j.ctc_range ? String(j.ctc_range) : 'Pay not listed',
        realpay,
        score: (realpay.monthlyNetSurplus ?? 0) + 15000,
      });
    }

    for (const j of (atsJobs || []) as Array<Record<string, unknown>>) {
      const jobId = String(j.id);
      if (swipedSet.has(jobId)) continue;
      const loc = String(j.location || 'Remote');
      const workMode: 'remote' | 'hybrid' | 'onsite' = loc.toLowerCase().includes('remote') ? 'remote' : 'hybrid';
      const rawMax = j.salary_max_inr_lpa != null ? Number(j.salary_max_inr_lpa) : null;
      const rawMin = j.salary_min_inr_lpa != null ? Number(j.salary_min_inr_lpa) : null;
      const parsedLpa = (rawMax && rawMax > 0) ? rawMax : (rawMin && rawMin > 0 ? rawMin : null);
      const bm = resolveJobRent(loc, workMode);
      const realpay = buildHonestRealPay(bm, parsedLpa, String(j.title || ''));
      const penalty = Number(companyPenalties[String(j.company || '').toLowerCase()] || 0) * 10000;
      const srcLow = String(j.source || 'company_direct').toLowerCase();
      const portal = srcLow.includes('linkedin') ? 'linkedin_copilot' : srcLow.includes('indeed') ? 'indeed' : srcLow.includes('naukri') ? 'naukri' : 'company_direct';
      cards.push({
        jobId,
        kind: 'ats_market',
        portal,
        company: j.company,
        title: j.title,
        location: loc,
        workMode,
        skills: [],
        applyUrl: j.apply_url,
        source: j.source,
        ctcLabel: parsedLpa ? `${parsedLpa} LPA` : 'Pay not listed',
        realpay,
        score: (realpay.monthlyNetSurplus ?? 0) - penalty,
      });
    }

    let filtered = cards;
    if (remoteOnly) {
      filtered = filtered.filter((c) => c.workMode === 'remote');
    } else if (remoteHighSurplus) {
      filtered = filtered.filter((c) => c.workMode === 'remote' || Number((c.realpay as any).monthlyNetSurplusInr) >= 40000);
    }
    if (minSurplus > 0) {
      filtered = filtered.filter((c) => Number((c.realpay as any).monthlyNetSurplusInr) >= minSurplus);
    }

    filtered.sort((a, b) => Number(b.score) - Number(a.score));
    const swipeUsage = await getDailySwipeUsage(supabase, req.user!.id, ent.dailyRightSwipeLimit);

    return res.json({
      ok: true,
      entitlement: {
        planCode: ent.planCode,
        displayName: ent.displayName,
        autoApplyEnabled: ent.autoApplyEnabled,
        remoteHighSurplusFilter: ent.remoteHighSurplusFilter,
        factLockedTailoringEnabled: ent.factLockedTailoringEnabled,
      },
      swipeUsage,
      cards: filtered.slice(0, limit),
    });
  });

  // --------------------------------------------------------------------------
  // 3. SWIPE ACTION + SAFE DISPATCH HOOK (`POST /api/swipe/action`)
  // --------------------------------------------------------------------------
  router.post('/action', async (req: AuthedRequest, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const jobId = String(b.jobId || '').trim();
    const direction = String(b.direction || '').trim().toLowerCase();
    const skipReason = b.skipReason ? String(b.skipReason).trim().slice(0, 80) : null;
    const companyName = b.company ? String(b.company).trim() : '';
    const employerOrgId = b.employerOrgId ? String(b.employerOrgId).trim() : null;
    const estSurplus = b.estMonthlySurplusInr != null ? Number(b.estMonthlySurplusInr) : null;
    const requestedMode = String(b.mode || '').trim();

    if (!jobId || !['left', 'right', 'super'].includes(direction)) {
      return res.status(400).json({ error: 'jobId and direction (left|right|super) are required.' });
    }

    let ent;
    try {
      ent = await resolveEntitlement(supabase, redis, {
        userId: req.user!.id,
        role: req.user!.role,
        instituteId: req.user!.institute_id,
        employerId: req.user!.employer_id,
      });
    } catch {
      return res.status(503).json({ error: 'Entitlement check unavailable; swipe denied fail-closed.' });
    }

    const tenantId = req.user!.institute_id || req.user!.employer_id || req.user!.id;
    const usageDate = getTenantDateIso();
    const currentUsage = await getDailySwipeUsage(supabase, req.user!.id, ent.dailyRightSwipeLimit);

    // Phase 4 Daily Right-Swipe Quota Enforcement (15/day on Free -> HTTP 402 DAILY_SWIPE_LIMIT_REACHED)
    if ((direction === 'right' || direction === 'super') && ent.dailyRightSwipeLimit != null) {
      const used = currentUsage.rightSwipes + currentUsage.superApplies;
      if (used >= ent.dailyRightSwipeLimit) {
        return res.status(402).json({
          error: "You hit today's 15 free saves! Come back tomorrow or unlock unlimited saves & auto-apply.",
          code: 'DAILY_SWIPE_LIMIT_REACHED',
          limit: ent.dailyRightSwipeLimit,
          used,
          resetsAt: `${usageDate}T23:59:59+05:30`,
          upgradePlan: 'individual_pro',
          swipeUsage: currentUsage,
        });
      }
    }

    // Fail-closed check for paid dispatch modes (`auto_apply`, `super_tailor_apply`)
    const defaultPaidMode = direction === 'super' ? 'super_tailor_apply' : 'review_before_send';
    const effectiveMode =
      requestedMode && ['save_only', 'review_before_send', 'auto_apply', 'super_tailor_apply'].includes(requestedMode)
        ? requestedMode
        : ent.autoApplyEnabled
          ? defaultPaidMode
          : 'save_only';

    if ((effectiveMode === 'auto_apply' || effectiveMode === 'super_tailor_apply') && !ent.autoApplyEnabled) {
      return res.status(402).json({
        error: 'Background auto-apply requires Individual Pro or an Institute plan.',
        code: 'ENTITLEMENT_REQUIRED',
        feature: 'autoApplyEnabled',
      });
    }

    // Record swipe event idempotently
    const { data: ev, error: evErr } = await supabase
      .from('swipe_events')
      .upsert(
        {
          tenant_id: tenantId,
          user_id: req.user!.id,
          job_id: jobId,
          direction,
          skip_reason: skipReason,
          est_monthly_surplus_inr: estSurplus,
        },
        { onConflict: 'user_id,job_id' }
      )
      .select('id')
      .single();
    if (evErr) return res.status(500).json({ error: evErr.message });

    // Increment daily swipe usage
    await supabase.from('daily_swipe_usage').upsert(
      {
        user_id: req.user!.id,
        usage_date: usageDate,
        right_swipes: currentUsage.rightSwipes + (direction === 'right' ? 1 : 0),
        super_applies: currentUsage.superApplies + (direction === 'super' ? 1 : 0),
        left_swipes: currentUsage.leftSwipes + (direction === 'left' ? 1 : 0),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,usage_date' }
    );

    // Update preference penalties on left-swipe
    if (direction === 'left' && companyName) {
      const { data: pref } = await supabase
        .from('swipe_preferences_vector')
        .select('company_penalties')
        .eq('user_id', req.user!.id)
        .single();
      const penalties = { ...((pref?.company_penalties || {}) as Record<string, number>) };
      const key = companyName.toLowerCase();
      penalties[key] = (penalties[key] || 0) + 1;
      await supabase
        .from('swipe_preferences_vector')
        .upsert({ user_id: req.user!.id, company_penalties: penalties, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    }

    // Create anonymous-until-match record for direct employer jobs on right/super swipe
    let matchRecord: Record<string, unknown> | null = null;
    if ((direction === 'right' || direction === 'super') && employerOrgId) {
      const { data: m } = await supabase
        .from('matches')
        .upsert(
          {
            tenant_id: tenantId,
            candidate_user_id: req.user!.id,
            employer_org_id: employerOrgId,
            job_id: jobId,
            is_anonymous_until_match: true,
            status: 'pending_employer',
          },
          { onConflict: 'candidate_user_id,employer_org_id,job_id' }
        )
        .select('*')
        .single();
      matchRecord = m || null;
    }

    // Phase 3 Dispatch Queue Hook (on right / super swipe)
    let dispatchRow: Record<string, unknown> | null = null;
    if (direction === 'right' || direction === 'super') {
      let status: 'saved' | 'awaiting_review' | 'queued' =
        effectiveMode === 'save_only'
          ? 'saved'
          : effectiveMode === 'review_before_send'
            ? 'awaiting_review'
            : 'queued';

      let bullmqJobId: string | null = null;
      if (status === 'queued') {
        // Routes strictly through existing BullMQ `globalQueue` with all AutoShortlist v2 safeguards intact!
        const job = await globalQueue.add(
          'swipe-auto-apply',
          {
            tenantId,
            userId: req.user!.id,
            candidateId: req.user!.candidate_id || null,
            jobId,
            tailoringRequested: effectiveMode === 'super_tailor_apply' && ent.factLockedTailoringEnabled,
            source: 'swipe_deck',
          },
          { removeOnComplete: 100, removeOnFail: 200 }
        );
        bullmqJobId = String(job.id || '');
      }

      const { data: dq } = await supabase
        .from('swipe_dispatch_queue')
        .upsert(
          {
            tenant_id: tenantId,
            user_id: req.user!.id,
            job_id: jobId,
            swipe_event_id: ev?.id || null,
            mode: effectiveMode,
            tailoring_requested: effectiveMode === 'super_tailor_apply',
            status,
            bullmq_job_id: bullmqJobId,
            screening_preview: {
              company: companyName || 'JobScout Role',
              estMonthlySurplusInr: estSurplus,
              safetyControls: ['pacing_jitter', 'captcha_otp_pause', 'fact_locked_cv', 'cohort_dedupe'],
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,job_id' }
        )
        .select('*')
        .single();
      dispatchRow = dq || null;
    }

    const updatedUsage = await getDailySwipeUsage(supabase, req.user!.id, ent.dailyRightSwipeLimit);
    return res.status(201).json({
      ok: true,
      direction,
      swipeEventId: ev?.id,
      match: matchRecord,
      dispatch: dispatchRow,
      swipeUsage: updatedUsage,
    });
  });

  // --------------------------------------------------------------------------
  // 4. PHASE 3 SWIPE DISPATCH QUEUE & CO-PILOT APPROVE (`GET / POST`)
  // --------------------------------------------------------------------------
  router.get('/queue', async (req: AuthedRequest, res: Response) => {
    const { data, error } = await supabase
      .from('swipe_dispatch_queue')
      .select('*')
      .eq('user_id', req.user!.id)
      .order('updated_at', { ascending: false })
      .limit(50);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, items: data || [] });
  });

  router.post('/queue/:id/approve', async (req: AuthedRequest, res: Response) => {
    let ent;
    try {
      ent = await resolveEntitlement(supabase, redis, {
        userId: req.user!.id,
        role: req.user!.role,
        instituteId: req.user!.institute_id,
        employerId: req.user!.employer_id,
      });
    } catch {
      return res.status(503).json({ error: 'Entitlement lookup unavailable.' });
    }
    if (!ent.autoApplyEnabled) {
      return res.status(402).json({ error: 'Upgrade to Individual Pro or an Institute plan to dispatch queued applications.' });
    }

    const { data: item, error: fErr } = await supabase
      .from('swipe_dispatch_queue')
      .select('*')
      .eq('id', req.params.id)
      .eq('user_id', req.user!.id)
      .single();
    if (fErr || !item) return res.status(404).json({ error: 'Queued swipe item not found.' });

    // Strict Safety Rule: LinkedIn Co-Pilot is NEVER auto-submitted via Playwright!
    const portalHint = String(
      (req.body as Record<string, unknown>)?.portal ||
        (item.screening_preview as Record<string, unknown>)?.portal ||
        (String(item.job_id || '').toLowerCase().includes('linkedin') ? 'linkedin_copilot' : 'company_direct')
    ).toLowerCase();

    if (portalHint === 'linkedin' || portalHint === 'linkedin_copilot') {
      return res.status(400).json({
        error: 'LinkedIn Co-Pilot is manual-review only. Open the job link directly to submit without unattended browser automation.',
        code: 'COPILOT_MANUAL_ONLY',
        portalMode: 'copilot_manual',
      });
    }

    if (!isPortalEnabled(ent, portalHint)) {
      return res.status(403).json({
        error: `Portal "${portalHint}" is not included in your current ${ent.displayName} (${ent.marketScope}) plan.`,
        code: 'PORTAL_NOT_IN_PLAN',
        portal: portalHint,
        enabledPortals: ent.enabledPortals,
      });
    }

    const tailoringRequested = Boolean(item.tailoring_requested) && ent.factLockedTailoringEnabled;
    const quota = await consumeMonthlyAutomationQuota(
      supabase,
      ent.tenantId,
      req.user!.id,
      { applies: 1, tailors: tailoringRequested ? 1 : 0 },
      { monthlyApplyLimit: ent.monthlyApplyLimit, monthlyTailorLimit: ent.monthlyTailorLimit }
    );
    if (!quota.ok) {
      return res.status(402).json({
        error: 'Monthly automation quota reached for your current plan.',
        code: quota.code,
        monthlyUsage: quota.usage,
      });
    }

    const job = await globalQueue.add(
      'swipe-auto-apply',
      {
        tenantId: item.tenant_id,
        userId: req.user!.id,
        candidateId: req.user!.candidate_id || null,
        jobId: item.job_id,
        portal: portalHint,
        tailoringRequested,
        source: 'swipe_copilot_approved',
      },
      { removeOnComplete: 100, removeOnFail: 200 }
    );

    const { data: updated, error: uErr } = await supabase
      .from('swipe_dispatch_queue')
      .update({
        status: 'queued',
        bullmq_job_id: String(job.id || ''),
        updated_at: new Date().toISOString(),
      })
      .eq('id', item.id)
      .select('*')
      .single();
    if (uErr) return res.status(500).json({ error: uErr.message });

    // Non-intrusive notification hook (does not alter BullMQ pacing or safety guards)
    void emitNotification(supabase, redis, {
      tenantId: String(item.tenant_id || req.user!.institute_id || req.user!.id),
      recipientUserId: req.user!.id,
      audience: 'candidate',
      eventType: 'application_submitted',
      title: 'Application queued for safe submission',
      body: `Your application for ${item.job_id} is now in the paced submission queue.`,
      actionUrl: '/swipe',
      entityType: 'swipe_dispatch_queue',
      entityId: String(item.id),
      dedupeKey: `swipe_queued:${item.id}`,
    });

    return res.json({ ok: true, item: updated });
  });

  // Alias: POST /queue/:id/confirm -> same as approve
  router.post('/queue/:id/confirm', (req, res, next) => {
    req.url = `/queue/${req.params.id}/approve`;
    router(req, res, next);
  });

  // Manual submission confirmation for LinkedIn Co-Pilot items (zero Playwright automation)
  router.post('/queue/:id/mark-submitted', async (req: AuthedRequest, res: Response) => {
    const { data: item, error: fErr } = await supabase
      .from('swipe_dispatch_queue')
      .select('id, status')
      .eq('id', req.params.id)
      .eq('user_id', req.user!.id)
      .single();
    if (fErr || !item) return res.status(404).json({ error: 'Queued swipe item not found.' });

    const { data: updated, error: uErr } = await supabase
      .from('swipe_dispatch_queue')
      .update({ status: 'submitted', updated_at: new Date().toISOString() })
      .eq('id', item.id)
      .select('*')
      .single();
    if (uErr) return res.status(500).json({ error: uErr.message });
    return res.json({ ok: true, item: updated });
  });

  // Alias: POST / (for /api/v1/swipe) -> /action
  router.post('/', (req, res, next) => {
    req.url = '/action';
    router(req, res, next);
  });

  // Undo last swipe ONLY if left or unsent (saved / awaiting_review)
  router.post('/undo', async (req: AuthedRequest, res: Response) => {
    const { data: latest } = await supabase
      .from('swipe_events')
      .select('*')
      .eq('user_id', req.user!.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (!latest) return res.status(404).json({ error: 'No swipe to undo.' });

    const { data: dq } = await supabase
      .from('swipe_dispatch_queue')
      .select('id, status')
      .eq('user_id', req.user!.id)
      .eq('job_id', latest.job_id)
      .single();

    if (dq && !['saved', 'awaiting_review'].includes(String(dq.status))) {
      return res.status(409).json({
        error: 'Cannot undo an application that is already queued or sent.',
        status: dq.status,
      });
    }

    if (dq) {
      await supabase.from('swipe_dispatch_queue').delete().eq('id', dq.id);
    }
    await supabase.from('swipe_events').delete().eq('id', latest.id);
    return res.json({ ok: true, undoneJobId: latest.job_id, direction: latest.direction });
  });

  // Delete an unsent item from dispatch queue
  router.delete('/queue/:id', async (req: AuthedRequest, res: Response) => {
    const { data: item } = await supabase
      .from('swipe_dispatch_queue')
      .select('id, status')
      .eq('id', req.params.id)
      .eq('user_id', req.user!.id)
      .single();

    if (!item) return res.status(404).json({ error: 'Queue item not found.' });
    if (!['saved', 'awaiting_review'].includes(String(item.status))) {
      return res.status(409).json({ error: 'Cannot remove an item that is already queued or submitted.' });
    }

    await supabase.from('swipe_dispatch_queue').delete().eq('id', item.id);
    return res.json({ ok: true, deleted: true });
  });

  // Two-sided B2B Employer Match Swipe (anonymized until mutual match)
  router.post('/employer-swipe', async (req: AuthedRequest, res: Response) => {
    if (!['EMPLOYER_USER', 'INSTITUTE_ADMIN', 'FATHER_ADMIN'].includes(req.user!.role)) {
      return res.status(403).json({ error: 'Employer or Institute access required.' });
    }
    const matchId = String(req.body?.matchId || '').trim();
    const decision = String(req.body?.decision || 'matched').trim();
    if (!matchId || !['matched', 'declined', 'scheduled'].includes(decision)) {
      return res.status(400).json({ error: 'Valid matchId and decision (matched|declined|scheduled) required.' });
    }

    const { data: row } = await supabase.from('matches').select('*').eq('id', matchId).single();
    if (!row) return res.status(404).json({ error: 'Match record not found.' });
    if (req.user!.role === 'EMPLOYER_USER' && row.employer_org_id !== req.user!.employer_id) {
      return res.status(403).json({ error: 'Cross-tenant match access denied.' });
    }

    const { data: updated, error } = await supabase
      .from('matches')
      .update({
        status: decision,
        is_anonymous_until_match: decision === 'matched' || decision === 'scheduled' ? false : true,
        matched_at: decision === 'matched' ? new Date().toISOString() : row.matched_at,
      })
      .eq('id', matchId)
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, match: updated });
  });

  return router;
}
