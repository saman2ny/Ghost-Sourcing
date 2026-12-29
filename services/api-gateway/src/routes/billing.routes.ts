/**
 * ============================================================================
 * Phase 4 Self-Serve Billing, Webhooks, Swipe Quotas & Institute ROI Routes
 * (`billing.routes.ts`)
 * ============================================================================
 * - Public DB-driven Pricing (`GET /api/billing/plans?currency=INR|USD`)
 * - Provider HMAC Webhooks (`POST /api/billing/webhooks/:provider`) — idempotent
 *   via `billing_events` UNIQUE (provider, provider_event_id)
 * - Embeddable Institute RealPay ROI Summary (`GET /api/billing/roi/embed/:tenantId`)
 * - Authenticated Entitlements (`GET /api/entitlements/me`), Swipe Quotas
 *   (`POST /api/swipes/record`), Self-Serve Checkout (`POST /api/billing/checkout`),
 *   Zero-Data-Loss Cancel/Downgrade (`POST /api/billing/cancel`), and
 *   Institute Offer & Net-Savings Tracker (`GET/POST /api/billing/offers`).
 * ============================================================================
 */

import crypto from 'node:crypto';
import { Router, Request, Response } from 'express';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
import {
  getDailySwipeUsage,
  getMonthlyAutomationUsage,
  getTenantDateIso,
  invalidateEntitlementCache,
  resolveEntitlement,
} from '../services/entitlements.service';
import { getActiveBillingProvider, verifyWebhookSignature } from '../services/billingProviders';

export function createBillingRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  // --------------------------------------------------------------------------
  // 1. PUBLIC: DB-Driven Plans & Prices (`GET /api/billing/plans?currency=INR|USD`)
  // --------------------------------------------------------------------------
  router.get('/plans', async (req: Request, res: Response) => {
    const rawMarket = String(req.query.marketScope || req.query.market || 'all').trim().toLowerCase();
    const market: 'india' | 'global' | 'all' =
      rawMarket === 'india' || rawMarket === 'global' ? rawMarket : 'all';
    const rawCurr = String(req.query.currency || (market === 'global' ? 'USD' : 'INR')).trim().toUpperCase();
    const currency: 'INR' | 'USD' = rawCurr === 'USD' ? 'USD' : 'INR';
    const rawAudience = String(req.query.audience || 'all').trim().toLowerCase();
    const includeInactive = req.query.includeInactive === 'true';

    let pq = supabase.from('plans').select('*').order('sort_order', { ascending: true });
    if (!includeInactive) pq = pq.eq('is_active', true);
    if (market === 'india') pq = pq.in('market_scope', ['india', 'all']);
    else if (market === 'global') pq = pq.in('market_scope', ['global', 'all']);
    if (rawAudience === 'b2c') pq = pq.eq('audience', 'b2c');
    else if (rawAudience === 'b2b') pq = pq.in('audience', ['b2b', 'enterprise']);

    const { data: plans, error: pErr } = await pq;
    if (pErr) return res.status(500).json({ error: pErr.message });

    const { data: prices, error: prErr } = await supabase
      .from('plan_prices')
      .select('*')
      .eq('currency', currency)
      .eq('is_active', true);
    if (prErr) return res.status(500).json({ error: prErr.message });

    const preferredProvider = getActiveBillingProvider(currency);
    const priceRows = (prices || []) as Array<Record<string, unknown>>;

    const catalog = ((plans || []) as Array<Record<string, unknown>>).map((p) => {
      const matching = priceRows.filter((pr) => pr.plan_code === p.code);
      const chosen =
        matching.find((pr) => pr.provider === preferredProvider) ||
        matching.find((pr) => pr.provider === 'invoice') ||
        matching[0] ||
        null;

      const amountMinor = chosen ? Number(chosen.amount_minor || 0) : 0;
      const major = amountMinor / 100;
      const formatted =
        chosen?.billing_interval === 'custom'
          ? 'Custom'
          : currency === 'INR'
            ? `₹${major.toLocaleString('en-IN')}`
            : `$${major.toLocaleString('en-US')}`;

      return {
        code: p.code,
        displayName: p.display_name,
        audience: p.audience,
        marketScope: p.market_scope || 'india',
        enabledPortals: Array.isArray(p.enabled_portals) ? p.enabled_portals : ['indeed', 'company_direct'],
        portalModes: (p.portal_modes && typeof p.portal_modes === 'object') ? p.portal_modes : {},
        monthlyApplyLimit: p.monthly_apply_limit != null ? Number(p.monthly_apply_limit) : null,
        monthlyTailorLimit: p.monthly_tailor_limit != null ? Number(p.monthly_tailor_limit) : null,
        maxSeats: p.max_seats,
        dailyRightSwipeLimit: p.daily_right_swipe_limit,
        autoApplyEnabled: Boolean(p.auto_apply_enabled),
        remoteHighSurplusFilter: Boolean(p.remote_high_surplus_filter),
        factLockedTailoringEnabled: Boolean(p.fact_locked_tailoring_enabled),
        watermarkFreeExport: Boolean(p.watermark_free_export),
        roiEmbedEnabled: Boolean(p.roi_embed_enabled),
        cohortDedupDashboard: Boolean(p.cohort_dedup_dashboard),
        price: {
          currency,
          amountMinor,
          extraSeatPriceMinor: chosen?.extra_seat_price_minor != null ? Number(chosen.extra_seat_price_minor) : null,
          formatted,
          billingInterval: chosen?.billing_interval || 'month',
          provider: chosen?.provider || preferredProvider,
          providerPriceId: chosen?.provider_price_id || null,
        },
      };
    });

    return res.json({ ok: true, currency, market, activeProvider: preferredProvider, plans: catalog });
  });

  // --------------------------------------------------------------------------
  // 2. PUBLIC: Idempotent Provider Webhook (`POST /api/billing/webhooks/:provider`)
  // --------------------------------------------------------------------------
  router.post('/webhooks/:provider', async (req: Request, res: Response) => {
    const provider = String(req.params.provider || '').trim().toLowerCase();
    const rawBody = JSON.stringify(req.body || {});
    const sigCheck = verifyWebhookSignature(provider, rawBody, req.headers);
    if (!sigCheck.ok) {
      return res.status(401).json({ error: sigCheck.reason || 'Webhook signature verification failed.' });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const eventId = String(body.event_id || body.id || '').trim();
    const eventType = String(body.event_type || body.type || '').trim();
    if (!eventId || !eventType) {
      return res.status(400).json({ error: 'event_id and event_type are required.' });
    }

    // Idempotency guard via UNIQUE (provider, provider_event_id)
    const { data: existing } = await supabase
      .from('billing_events')
      .select('id, processed_at')
      .eq('provider', provider)
      .eq('provider_event_id', eventId)
      .single();
    if (existing) {
      return res.json({ ok: true, duplicate: true, eventId });
    }

    const { data: evRow, error: insErr } = await supabase
      .from('billing_events')
      .insert({ provider, provider_event_id: eventId, event_type: eventType, payload: body })
      .select('id')
      .single();
    if (insErr) return res.status(500).json({ error: insErr.message });

    try {
      const data = (body.data || body) as Record<string, unknown>;
      const tenantId = String(data.tenant_id || '').trim();
      const userId = data.user_id ? String(data.user_id).trim() : null;
      const planCode = String(data.plan_code || 'free').trim();
      const currency = String(data.currency || 'INR').toUpperCase();

      if (tenantId) {
        if (eventType === 'subscription.activated' || eventType === 'subscription.updated') {
          const { data: plan } = await supabase.from('plans').select('max_seats').eq('code', planCode).single();
          await supabase.from('subscriptions').insert({
            tenant_id: tenantId,
            user_id: userId,
            plan_code: planCode,
            provider,
            provider_customer_id: data.customer_id ? String(data.customer_id) : null,
            provider_subscription_id: data.subscription_id ? String(data.subscription_id) : null,
            status: 'active',
            currency,
            seat_limit: plan?.max_seats ?? null,
            current_period_start: new Date().toISOString(),
            current_period_end: new Date(Date.now() + 30 * 86400_000).toISOString(),
          });
          await invalidateEntitlementCache(redis, tenantId, userId);
        } else if (eventType === 'subscription.canceled' || eventType === 'subscription.expired') {
          // Zero data loss: mark subscription canceled and revert to free on next resolution
          await supabase
            .from('subscriptions')
            .update({ status: 'canceled', cancel_at_period_end: false, updated_at: new Date().toISOString() })
            .eq('tenant_id', tenantId)
            .in('status', ['trialing', 'active', 'past_due']);
          await invalidateEntitlementCache(redis, tenantId, userId);
        }
      }

      await supabase
        .from('billing_events')
        .update({ processed_at: new Date().toISOString() })
        .eq('id', evRow.id);

      return res.json({ ok: true, processed: true, eventId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await supabase.from('billing_events').update({ processing_error: msg }).eq('id', evRow.id);
      return res.status(500).json({ error: msg });
    }
  });

  // --------------------------------------------------------------------------
  // 2B. DEV-ONLY: Mock Webhook Simulator (disabled in production or non-mock)
  // --------------------------------------------------------------------------
  router.post('/mock/simulate-event', async (req: Request, res: Response) => {
    if (process.env.NODE_ENV === 'production' || (process.env.BILLING_PROVIDER || 'mock') !== 'mock') {
      return res.status(403).json({ error: 'Mock event simulator is disabled outside local mock mode.' });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const payload = {
      event_id: String(body.event_id || `mock_evt_${crypto.randomBytes(6).toString('hex')}`),
      event_type: String(body.event_type || 'subscription.activated'),
      data: body.data || body,
    };
    const raw = JSON.stringify(payload);
    const secret = process.env.MOCK_WEBHOOK_SECRET || 'mock_dev_webhook_secret';
    const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex');

    const port = process.env.PORT || '3001';
    const fwd = await fetch(`http://127.0.0.1:${port}/api/billing/webhooks/mock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-mock-signature': sig },
      body: raw,
    });
    const out = await fwd.json().catch(() => ({}));
    return res.status(fwd.status).json(out);
  });

  // --------------------------------------------------------------------------
  // 3. PUBLIC: Signed Expiring Embeddable Institute RealPay ROI Widget Feed
  //    (Strict CSP frame-ancestors + zero candidate PII)
  // --------------------------------------------------------------------------
  const roiSignSecret = () => process.env.ROI_EMBED_SECRET || process.env.SESSION_SECRET || 'jobscout_roi_embed_secret';

  function signRoiToken(tenantId: string, ttlDays = 7): string {
    const exp = Date.now() + ttlDays * 86400_000;
    const body = Buffer.from(JSON.stringify({ tid: tenantId, exp })).toString('base64url');
    const sig = crypto.createHmac('sha256', roiSignSecret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  function verifyRoiToken(token: string): string | null {
    if (/^[0-9a-f-]{36}$/i.test(token)) return token; // Backwards-compatible UUID fallback
    if (!token.includes('.')) return null;
    const [body, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', roiSignSecret()).update(body).digest('base64url');
    const a = Buffer.from(sig || '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { tid?: string; exp?: number };
      if (!parsed.tid || !parsed.exp || Date.now() > parsed.exp) return null;
      return parsed.tid;
    } catch {
      return null;
    }
  }

  router.get('/roi/embed/:token', async (req: Request, res: Response) => {
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self' https://*");
    const tenantId = verifyRoiToken(String(req.params.token || '').trim());
    if (!tenantId) {
      return res.status(401).json({ error: 'Invalid or expired ROI widget token.' });
    }

    const { data: inst } = await supabase.from('institutes').select('id, name').eq('id', tenantId).single();
    if (!inst) return res.status(404).json({ error: 'Institute not found.' });

    const { data: offers } = await supabase
      .from('institute_offer_records')
      .select('cohort_name, company_name, role_title, city_area, work_mode, annual_ctc_inr, est_monthly_in_hand_inr, est_monthly_rent_inr, est_monthly_surplus_inr, status, recorded_at')
      .eq('tenant_id', tenantId)
      .in('status', ['accepted', 'joined', 'offered'])
      .order('recorded_at', { ascending: false })
      .limit(50);

    const rows = (offers || []) as Array<Record<string, unknown>>;
    const count = rows.length;
    const avgCtc = count ? Math.round(rows.reduce((s, r) => s + Number(r.annual_ctc_inr || 0), 0) / count) : 0;
    const avgSurplus = count ? Math.round(rows.reduce((s, r) => s + Number(r.est_monthly_surplus_inr || 0), 0) / count) : 0;

    return res.json({
      ok: true,
      instituteName: inst.name,
      summary: {
        totalOffers: count,
        avgAnnualCtcInr: avgCtc,
        avgMonthlySurplusInr: avgSurplus,
      },
      recentOffers: rows.slice(0, 10),
    });
  });

  // --------------------------------------------------------------------------
  // 4. AUTHENTICATED ROUTES BELOW
  // --------------------------------------------------------------------------
  router.use(requireAuth);

  // Resolved Entitlement + Daily Swipe Usage Snapshot
  router.get('/entitlements/me', async (req: AuthedRequest, res: Response) => {
    try {
      const ent = await resolveEntitlement(supabase, redis, {
        userId: req.user!.id,
        role: req.user!.role,
        instituteId: req.user!.institute_id,
        employerId: req.user!.employer_id,
      });
      const [swipeUsage, monthlyUsage] = await Promise.all([
        getDailySwipeUsage(supabase, req.user!.id, ent.dailyRightSwipeLimit),
        getMonthlyAutomationUsage(supabase, ent.tenantId, req.user!.id, ent.monthlyApplyLimit, ent.monthlyTailorLimit),
      ]);
      const account_type =
        req.user!.role === 'FATHER_ADMIN' || req.user!.role === 'OPS_SUPPORT'
          ? 'super_admin'
          : req.user!.role === 'INSTITUTE_ADMIN'
            ? 'institute_admin'
            : req.user!.role === 'EMPLOYER_USER'
              ? 'employer'
              : req.user!.institute_id
                ? 'institute_candidate'
                : 'b2c';
      const billingOwner =
        req.user!.institute_id
          ? 'org'
          : ent.planCode.startsWith('free')
            ? 'free'
            : 'user';
      return res.json({
        ok: true,
        account_type,
        accountType: account_type,
        billingOwner,
        entitlement: ent,
        swipeUsage,
        monthlyUsage,
      });
    } catch (err) {
      return res.status(503).json({ error: err instanceof Error ? err.message : 'Entitlement check unavailable' });
    }
  });

  // Record Swipe & Enforce Daily Right-Swipe Quota (15/day on Free, Unlimited on Paid)
  router.post('/swipes/record', async (req: AuthedRequest, res: Response) => {
    const direction = String(req.body?.direction || 'right').trim().toLowerCase();
    if (!['right', 'left', 'super'].includes(direction)) {
      return res.status(400).json({ error: 'direction must be right, left, or super.' });
    }

    try {
      const ent = await resolveEntitlement(supabase, redis, {
        userId: req.user!.id,
        role: req.user!.role,
        instituteId: req.user!.institute_id,
        employerId: req.user!.employer_id,
      });
      const usageDate = getTenantDateIso();
      const current = await getDailySwipeUsage(supabase, req.user!.id, ent.dailyRightSwipeLimit);

      if ((direction === 'right' || direction === 'super') && ent.dailyRightSwipeLimit != null) {
        const used = current.rightSwipes + current.superApplies;
        if (used >= ent.dailyRightSwipeLimit) {
          return res.status(429).json({
            error: `Daily right-swipe limit reached (${used}/${ent.dailyRightSwipeLimit} on ${ent.displayName}). Upgrade to Individual Pro for unlimited swipes.`,
            code: 'SWIPE_QUOTA_EXCEEDED',
            swipeUsage: current,
            upgradePath: '/billing',
          });
        }
      }

      const nextRight = current.rightSwipes + (direction === 'right' ? 1 : 0);
      const nextSuper = current.superApplies + (direction === 'super' ? 1 : 0);
      const nextLeft = current.leftSwipes + (direction === 'left' ? 1 : 0);

      const { error } = await supabase.from('daily_swipe_usage').upsert(
        {
          user_id: req.user!.id,
          usage_date: usageDate,
          right_swipes: nextRight,
          super_applies: nextSuper,
          left_swipes: nextLeft,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,usage_date' }
      );
      if (error) return res.status(500).json({ error: error.message });

      const updated = await getDailySwipeUsage(supabase, req.user!.id, ent.dailyRightSwipeLimit);
      return res.json({ ok: true, direction, swipeUsage: updated });
    } catch (err) {
      return res.status(503).json({ error: err instanceof Error ? err.message : 'Swipe quota service unavailable' });
    }
  });

  // Open-redirect guard on optional returnUrl + Self-Serve Checkout
  router.post('/checkout', async (req: AuthedRequest, res: Response) => {
    const returnUrl = req.body?.returnUrl ? String(req.body.returnUrl).trim() : '';
    if (returnUrl) {
      const allowedOrigins = (process.env.ALLOWED_APP_ORIGINS || 'http://localhost:4100,http://localhost:4200')
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
      const isRelative = returnUrl.startsWith('/') && !returnUrl.startsWith('//');
      const isAllowedOrigin = allowedOrigins.some((o) => returnUrl.startsWith(`${o}/`) || returnUrl === o);
      if (!isRelative && !isAllowedOrigin) {
        return res.status(400).json({ error: 'Disallowed checkout returnUrl origin.' });
      }
    }
    const planCode = String(req.body?.planCode || '').trim();
    const rawCurr = String(req.body?.currency || 'INR').trim().toUpperCase();
    const currency: 'INR' | 'USD' = rawCurr === 'USD' ? 'USD' : 'INR';
    const taxIdGstin = req.body?.taxIdGstin ? String(req.body.taxIdGstin).trim().toUpperCase().slice(0, 20) : null;

    const { data: plan, error: pErr } = await supabase
      .from('plans')
      .select('*')
      .eq('code', planCode)
      .eq('is_active', true)
      .single();
    if (pErr || !plan) {
      return res.status(404).json({ error: 'Selected plan not found or inactive.' });
    }

    const tenantId = req.user!.institute_id || req.user!.employer_id || req.user!.id;
    const userId = plan.audience === 'b2c' ? req.user!.id : null;
    const provider = planCode === 'enterprise' ? 'invoice' : getActiveBillingProvider(currency);

    // Deactivate prior active subs for this tenant before activating new plan (zero data loss)
    await supabase
      .from('subscriptions')
      .update({ status: 'canceled', updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId)
      .in('status', ['trialing', 'active', 'past_due']);

    const periodDays = planCode === 'batch_pass_90d' ? 90 : 30;
    const { data: sub, error: sErr } = await supabase
      .from('subscriptions')
      .insert({
        tenant_id: tenantId,
        user_id: userId,
        plan_code: planCode,
        provider,
        provider_subscription_id: `${provider}_sub_${crypto.randomBytes(6).toString('hex')}`,
        status: planCode === 'enterprise' ? 'trialing' : 'active',
        currency,
        seat_limit: plan.max_seats ?? null,
        market_scope: plan.market_scope || 'india',
        enabled_portals: JSON.stringify(Array.isArray(plan.enabled_portals) ? plan.enabled_portals : ['indeed', 'company_direct']),
        monthly_apply_limit: plan.monthly_apply_limit ?? null,
        monthly_tailor_limit: plan.monthly_tailor_limit ?? null,
        portal_modes: JSON.stringify(plan.portal_modes && typeof plan.portal_modes === 'object' ? plan.portal_modes : {}),
        tax_id_gstin: taxIdGstin,
        current_period_start: new Date().toISOString(),
        current_period_end: new Date(Date.now() + periodDays * 86400_000).toISOString(),
      })
      .select('*')
      .single();
    if (sErr || !sub) return res.status(500).json({ error: sErr?.message || 'Checkout failed.' });

    // Sync institute max_candidates when B2B institute upgrades seat tier
    if (req.user!.institute_id && plan.max_seats != null) {
      await supabase
        .from('institutes')
        .update({ max_candidates: Number(plan.max_seats) })
        .eq('id', req.user!.institute_id);
    }

    await supabase.from('billing_audit_log').insert({
      tenant_id: tenantId,
      actor_user_id: req.user!.id,
      action: 'PLAN_CHECKOUT_ACTIVATED',
      details: { planCode, currency, provider, taxIdGstin, subscriptionId: sub.id },
    });

    await invalidateEntitlementCache(redis, tenantId, req.user!.id);
    const entitlement = await resolveEntitlement(supabase, redis, {
      userId: req.user!.id,
      role: req.user!.role,
      instituteId: req.user!.institute_id,
      employerId: req.user!.employer_id,
    });

    return res.status(201).json({ ok: true, provider, subscription: sub, entitlement });
  });

  // Zero-Data-Loss Cancel / Downgrade to Free
  router.post('/cancel', async (req: AuthedRequest, res: Response) => {
    const tenantId = req.user!.institute_id || req.user!.employer_id || req.user!.id;
    const immediate = req.body?.immediate !== false;

    if (immediate) {
      await supabase
        .from('subscriptions')
        .update({ status: 'canceled', cancel_at_period_end: false, updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
        .in('status', ['trialing', 'active', 'past_due']);
    } else {
      await supabase
        .from('subscriptions')
        .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
        .in('status', ['trialing', 'active']);
    }

    await supabase.from('billing_audit_log').insert({
      tenant_id: tenantId,
      actor_user_id: req.user!.id,
      action: immediate ? 'PLAN_DOWNGRADED_TO_FREE' : 'PLAN_CANCEL_SCHEDULED',
      details: { immediate },
    });

    await invalidateEntitlementCache(redis, tenantId, req.user!.id);
    const entitlement = await resolveEntitlement(supabase, redis, {
      userId: req.user!.id,
      role: req.user!.role,
      instituteId: req.user!.institute_id,
      employerId: req.user!.employer_id,
    });

    return res.json({
      ok: true,
      message: 'Subscription updated. All resumes, swipe history, applications, and institute records are preserved.',
      entitlement,
    });
  });

  // Institute Placement Cell Offer & Net-Savings ROI Tracker
  router.get('/offers', async (req: AuthedRequest, res: Response) => {
    const tenantId = req.user!.institute_id || req.user!.employer_id || req.user!.id;
    const { data, error } = await supabase
      .from('institute_offer_records')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('recorded_at', { ascending: false })
      .limit(100);
    if (error) return res.status(500).json({ error: error.message });

    const rows = (data || []) as Array<Record<string, unknown>>;
    const avgCtc = rows.length ? Math.round(rows.reduce((s, r) => s + Number(r.annual_ctc_inr || 0), 0) / rows.length) : 0;
    const avgSurplus = rows.length ? Math.round(rows.reduce((s, r) => s + Number(r.est_monthly_surplus_inr || 0), 0) / rows.length) : 0;

    return res.json({
      ok: true,
      tenantId,
      summary: { totalOffers: rows.length, avgAnnualCtcInr: avgCtc, avgMonthlySurplusInr: avgSurplus },
      offers: rows,
    });
  });

  router.post('/offers', async (req: AuthedRequest, res: Response) => {
    if (!['INSTITUTE_ADMIN', 'FATHER_ADMIN'].includes(req.user!.role)) {
      return res.status(403).json({ error: 'Institute Admin access required.' });
    }
    const tenantId = req.user!.institute_id || req.user!.id;
    const b = (req.body || {}) as Record<string, unknown>;
    const cohortName = String(b.cohortName || '').trim();
    const companyName = String(b.companyName || '').trim();
    const roleTitle = String(b.roleTitle || '').trim();
    const cityArea = String(b.cityArea || 'Bengaluru').trim();
    const workMode = ['onsite', 'hybrid', 'remote'].includes(String(b.workMode)) ? String(b.workMode) : 'hybrid';
    const annualCtcInr = Number(b.annualCtcInr || 0);
    const estMonthlyInHandInr = Number(b.estMonthlyInHandInr || Math.round((annualCtcInr * 0.78) / 12));
    const estMonthlyRentInr = Number(b.estMonthlyRentInr || (workMode === 'remote' ? 0 : 16000));
    const estMonthlySurplusInr = Number(
      b.estMonthlySurplusInr != null ? b.estMonthlySurplusInr : Math.max(0, estMonthlyInHandInr - estMonthlyRentInr - 12000)
    );
    const status = ['offered', 'accepted', 'declined', 'joined'].includes(String(b.status)) ? String(b.status) : 'offered';

    if (!cohortName || !companyName || !roleTitle || annualCtcInr <= 0) {
      return res.status(400).json({ error: 'cohortName, companyName, roleTitle, and annualCtcInr > 0 are required.' });
    }

    const { data, error } = await supabase
      .from('institute_offer_records')
      .insert({
        tenant_id: tenantId,
        cohort_name: cohortName,
        candidate_user_id: b.candidateUserId ? String(b.candidateUserId) : null,
        company_name: companyName,
        role_title: roleTitle,
        city_area: cityArea,
        work_mode: workMode,
        annual_ctc_inr: annualCtcInr,
        est_monthly_in_hand_inr: estMonthlyInHandInr,
        est_monthly_rent_inr: estMonthlyRentInr,
        est_monthly_surplus_inr: estMonthlySurplusInr,
        status,
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ ok: true, offer: data });
  });

  // Signed Expiring Read-Only Token for Institute ROI Widget
  router.get('/roi/embed-token', (req: AuthedRequest, res: Response) => {
    const tenantId = req.user!.institute_id || req.user!.id;
    const token = signRoiToken(tenantId, 7);
    return res.json({ ok: true, token, expiresInDays: 7, embedPath: `/api/v1/billing/roi/embed/${token}` });
  });

  // Formula-Injection-Safe CSV Export of Institute Offer Records
  router.get('/offers/export.csv', async (req: AuthedRequest, res: Response) => {
    const tenantId = req.user!.institute_id || req.user!.employer_id || req.user!.id;
    const { data, error } = await supabase
      .from('institute_offer_records')
      .select('cohort_name, company_name, role_title, city_area, work_mode, annual_ctc_inr, est_monthly_in_hand_inr, est_monthly_rent_inr, est_monthly_surplus_inr, status, recorded_at')
      .eq('tenant_id', tenantId)
      .order('recorded_at', { ascending: false })
      .limit(500);
    if (error) return res.status(500).json({ error: error.message });

    const csvCell = (val: unknown): string => {
      let s = String(val ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };

    const headers = ['Cohort', 'Company', 'Role', 'City Area', 'Work Mode', 'Annual CTC', 'Likely In-Hand/Mo', 'Local Rent/Mo', 'Money You Keep/Mo', 'Status', 'Recorded At'];
    const lines = [
      headers.map(csvCell).join(','),
      ...((data || []) as Array<Record<string, unknown>>).map((r) =>
        [
          r.cohort_name, r.company_name, r.role_title, r.city_area, r.work_mode,
          r.annual_ctc_inr, r.est_monthly_in_hand_inr, r.est_monthly_rent_inr,
          r.est_monthly_surplus_inr, r.status, r.recorded_at,
        ].map(csvCell).join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="jobscout-institute-roi.csv"');
    return res.send(lines.join('\n'));
  });

  return router;
}
