/**
 * ============================================================================
 * Phase 1: RealPay Receipt Calculator & Rent Benchmarks (`realpay.routes.ts`)
 * ============================================================================
 * - India FY 2025-26 New Tax Regime (₹75,000 standard deduction, Section 87A
 *   rebate up to ₹12,00,000 taxable income, 4% health & education cess) +
 *   EPF (12% capped at ₹1,800/mo statutory option or 12% of basic) + PT (₹200/mo).
 * - Combines monthly in-hand with live `rent_benchmarks` (city/area/housing_type)
 *   + commute (adjusted by work_mode: onsite 100%, hybrid 60%, remote 0%) +
 *   living baseline to output transparent Net Monthly Surplus ("RealPay Receipt").
 * ============================================================================
 */

import { Router, Request, Response } from 'express';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { runCommunityMedianRollup } from '../services/rentSync.service';

const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;
function stripHtml(s: unknown, max = 80): string {
  return String(s || '')
    .replace(/[<>"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export interface RealPayReceipt {
  annualCtcInr: number;
  fixedAnnualInr: number;
  variablePct: number;
  city: string;
  area: string;
  housingType: 'pg_shared' | 'shared_2bhk' | 'solo_1bhk';
  workMode: 'onsite' | 'hybrid' | 'remote';
  monthlyGrossInr: number;
  monthlyTaxInr: number;
  monthlyPfInr: number;
  monthlyPtInr: number;
  monthlyInHandInr: number;
  monthlyRentInr: number;
  monthlyCommuteInr: number;
  monthlyLivingInr: number;
  monthlyNetSurplusInr: number;
  typicalDepositInr: number;
  savingsRatePct: number;
  rentSourceLabel: string;
  taxRegime: string;
}

/**
 * India FY 2025-26 New Tax Regime slab calculator:
 *   0 - 4L:   0%
 *   4L - 8L:  5%
 *   8L - 12L: 10%
 *   12L - 16L: 15%
 *   16L - 20L: 20%
 *   20L - 24L: 25%
 *   > 24L:    30%
 * Standard Deduction: ₹75,000; Section 87A Rebate: ₹0 tax if taxable <= ₹12,00,000.
 */
export function computeIndiaFy2526AnnualTax(grossAnnualInr: number): number {
  const taxable = Math.max(0, grossAnnualInr - 75_000);
  if (taxable <= 1_200_000) return 0;

  const slabs: Array<[number, number, number]> = [
    [400_000, 800_000, 0.05],
    [800_000, 1_200_000, 0.10],
    [1_200_000, 1_600_000, 0.15],
    [1_600_000, 2_000_000, 0.20],
    [2_000_000, 2_400_000, 0.25],
    [2_400_000, Infinity, 0.30],
  ];
  let tax = 0;
  for (const [lo, hi, rate] of slabs) {
    if (taxable > lo) {
      tax += (Math.min(taxable, hi) - lo) * rate;
    }
  }
  // Marginal relief near ₹12L cliff
  const excessOver12L = taxable - 1_200_000;
  if (tax > excessOver12L) tax = excessOver12L;
  // 4% Health & Education Cess
  return Math.round(tax * 1.04);
}

export function computeRealPayReceipt(input: {
  annualCtcInr: number;
  variablePct?: number;
  city: string;
  area: string;
  housingType: 'pg_shared' | 'shared_2bhk' | 'solo_1bhk';
  workMode: 'onsite' | 'hybrid' | 'remote';
  medianRentInr: number;
  commuteMonthlyInr: number;
  depositMonths: number;
  rentSourceLabel: string;
  customLivingInr?: number;
}): RealPayReceipt {
  const annualCtc = Math.max(100_000, Math.round(input.annualCtcInr));
  const variablePct = Math.max(0, Math.min(40, Number(input.variablePct ?? 10)));
  const fixedAnnualInr = Math.round(annualCtc * (1 - variablePct / 100));
  const monthlyGrossInr = Math.round(fixedAnnualInr / 12);

  // Employee PF (statutory ₹1,800/mo standard tech payroll) + Professional Tax (₹200/mo)
  const monthlyPfInr = 1800;
  const monthlyPtInr = 200;
  const annualTaxInr = computeIndiaFy2526AnnualTax(fixedAnnualInr);
  const monthlyTaxInr = Math.round(annualTaxInr / 12);
  const monthlyInHandInr = Math.max(0, monthlyGrossInr - monthlyTaxInr - monthlyPfInr - monthlyPtInr);

  const isRemote = input.workMode === 'remote';
  const monthlyRentInr = isRemote ? 0 : Math.round(input.medianRentInr);
  const commuteFactor = isRemote ? 0 : input.workMode === 'hybrid' ? 0.6 : 1.0;
  const monthlyCommuteInr = Math.round(input.commuteMonthlyInr * commuteFactor);
  const monthlyLivingInr = input.customLivingInr != null
    ? Math.max(0, Math.round(input.customLivingInr))
    : input.housingType === 'pg_shared'
      ? 6500
      : 11500;

  const monthlyNetSurplusInr = monthlyInHandInr - monthlyRentInr - monthlyCommuteInr - monthlyLivingInr;
  const typicalDepositInr = isRemote ? 0 : Math.round(monthlyRentInr * (input.depositMonths || 5));
  const savingsRatePct = monthlyInHandInr > 0 ? Math.round((monthlyNetSurplusInr / monthlyInHandInr) * 100) : 0;

  return {
    annualCtcInr: annualCtc,
    fixedAnnualInr,
    variablePct,
    city: input.city,
    area: input.area,
    housingType: input.housingType,
    workMode: input.workMode,
    monthlyGrossInr,
    monthlyTaxInr,
    monthlyPfInr,
    monthlyPtInr,
    monthlyInHandInr,
    monthlyRentInr,
    monthlyCommuteInr,
    monthlyLivingInr,
    monthlyNetSurplusInr,
    typicalDepositInr,
    savingsRatePct,
    rentSourceLabel: input.rentSourceLabel,
    taxRegime: 'India New Tax Regime (FY 2025-26)',
  };
}

export function createRealPayRoutes(supabase: SupabaseClient, redis?: Redis): Router {
  const router = Router();

  // All 250 global countries (11 curated hubs pinned first) + cached FX rates
  router.get('/countries', async (_req: Request, res: Response) => {
    const cacheKey = 'realpay:countries:v2';
    if (redis) {
      try {
        const cached = await redis.get(cacheKey);
        if (cached) return res.json(JSON.parse(cached));
      } catch { /* fall through */ }
    }

    const [{ data: geoRows }, { data: profiles, error: pErr }, { data: bmRows }, { data: fxRows }] = await Promise.all([
      supabase.from('geo_countries').select('iso2, name, currency, currency_symbol, locale').eq('is_active', true).order('name', { ascending: true }),
      supabase.from('country_tax_profiles').select('*').eq('is_active', true),
      supabase.from('rent_benchmarks').select('country_code, city_slug'),
      supabase.from('fx_rates').select('base_currency, quote_currency, rate, source_label, updated_at').eq('base_currency', 'USD'),
    ]);
    if (pErr) return res.status(500).json({ error: pErr.message });

    const profileMap = new Map<string, Record<string, unknown>>();
    for (const p of (profiles || []) as Array<Record<string, unknown>>) {
      profileMap.set(String(p.country_code || '').toUpperCase(), p);
    }

    const citySets = new Map<string, Set<string>>();
    for (const r of (bmRows || []) as Array<{ country_code: string; city_slug: string }>) {
      const cc = String(r.country_code || 'IN').toUpperCase();
      if (!citySets.has(cc)) citySets.set(cc, new Set());
      if (r.city_slug) citySets.get(cc)!.add(String(r.city_slug));
    }

    const pinned = ['IN', 'US', 'GB', 'CA', 'DE', 'NL', 'IE', 'AE', 'SG', 'AU', 'JP'];
    const baseList = (geoRows && geoRows.length > 0)
      ? (geoRows as Array<Record<string, unknown>>).map((g) => ({
          cc: String(g.iso2 || '').toUpperCase(),
          name: String(g.name || g.iso2 || ''),
          currency: String(g.currency || 'USD').toUpperCase(),
          currencySymbol: String(g.currency_symbol || g.currency || '$'),
          locale: String(g.locale || 'en-US'),
        }))
      : pinned.map((cc) => {
          const p = profileMap.get(cc);
          const rules = (p?.rules_json || {}) as Record<string, unknown>;
          return {
            cc,
            name: String(rules.countryName || cc),
            currency: String(p?.currency || 'USD'),
            currencySymbol: cc === 'IN' ? '₹' : '$',
            locale: String(p?.locale || 'en-US'),
          };
        });

    const countries = baseList
      .map((item) => {
        const p = profileMap.get(item.cc);
        const rules = (p?.rules_json || {}) as Record<string, unknown>;
        const cityCount = citySets.get(item.cc)?.size || 0;
        const curr = String(p?.currency || item.currency || 'USD');
        let sym = item.currencySymbol || curr;
        if (curr === 'INR') sym = '₹';
        else if (curr === 'USD') sym = '$';
        else if (curr === 'GBP') sym = '£';
        else if (curr === 'EUR') sym = '€';
        else if (curr === 'JPY') sym = '¥';

        return {
          countryCode: item.cc,
          countryName: String(rules.countryName || item.name),
          currency: curr,
          currencySymbol: sym,
          locale: String(p?.locale || item.locale || 'en-US'),
          taxYearLabel: String(p?.tax_year_label || 'Manual monthly take-home'),
          calculatorKey: String(p?.calculator_key || 'manual_only'),
          defaultPayPeriod: String(p?.default_pay_period || 'monthly'),
          defaultMonthlyTakeHome: Number(rules.defaultMonthlyTakeHome || (item.cc === 'IN' ? 60000 : 4000)),
          housingLabels: (rules.housingLabels || {
            pg_shared: 'Shared Room',
            shared_2bhk: 'Shared 2-Bed',
            solo_1bhk: 'Studio / 1-Bed',
          }) as Record<string, string>,
          cityCount,
          hasBenchmarks: cityCount > 0,
        };
      })
      .sort((a, b) => {
        const ia = pinned.indexOf(a.countryCode);
        const ib = pinned.indexOf(b.countryCode);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        return a.countryName.localeCompare(b.countryName);
      });

    const fxRates: Record<string, number> = { USD: 1 };
    for (const fx of (fxRows || []) as Array<{ quote_currency: string; rate: number }>) {
      fxRates[String(fx.quote_currency).toUpperCase()] = Number(fx.rate);
    }

    const payload = { ok: true, totalCountries: countries.length, countries, fxRates };
    if (redis && countries.length >= 200) {
      await redis.set(cacheKey, JSON.stringify(payload), 'EX', 600).catch(() => {});
    }
    return res.json(payload);
  });

  // Worldwide searchable city typeahead (combines rent_benchmarks + 150K+ geo_cities)
  router.get('/cities', async (req: Request, res: Response) => {
    const rawCountry = String(req.query.country || 'IN').trim().toUpperCase();
    if (!COUNTRY_RE.test(rawCountry)) {
      return res.status(400).json({ error: 'Invalid country code.' });
    }
    const qStr = stripHtml(req.query.q || '', 60);
    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 25) || 25));

    const [{ data: bmRows }, { data: geoRows }] = await Promise.all([
      supabase
        .from('rent_benchmarks')
        .select('city, area, city_slug, area_slug, data_source_type, source_label')
        .eq('country_code', rawCountry)
        .order('city', { ascending: true }),
      qStr
        ? supabase
            .from('geo_cities')
            .select('id, name, state_name, slug')
            .eq('country_iso2', rawCountry)
            .ilike('name', `%${qStr}%`)
            .order('name', { ascending: true })
            .limit(limit)
        : supabase
            .from('geo_cities')
            .select('id, name, state_name, slug')
            .eq('country_iso2', rawCountry)
            .order('name', { ascending: true })
            .limit(limit),
    ]);

    const items: Array<{
      id: string;
      city: string;
      area: string;
      stateName: string | null;
      citySlug: string;
      areaSlug: string;
      badge: 'Live Index' | 'Community' | 'Baseline' | 'Country Est.' | 'Manual Rent';
      hasExactBenchmark: boolean;
    }> = [];

    const seenBm = new Set<string>();
    const bmCitySlugs = new Set<string>();
    const hasCountryBenchmarks = (bmRows || []).length > 0;
    const qLow = qStr.toLowerCase();

    for (const r of (bmRows || []) as Array<Record<string, unknown>>) {
      const cs = String(r.city_slug || '');
      const as = String(r.area_slug || '');
      const key = `${cs}::${as}`;
      if (seenBm.has(key)) continue;
      seenBm.add(key);
      bmCitySlugs.add(cs);

      const city = String(r.city || '');
      const area = String(r.area || '');
      if (qLow && !city.toLowerCase().includes(qLow) && !area.toLowerCase().includes(qLow)) continue;

      const src = String(r.data_source_type || r.source_label || '');
      const badge: 'Live Index' | 'Community' | 'Baseline' =
        src === 'api_live' || src === 'open_index'
          ? 'Live Index'
          : src === 'community_median' || src.startsWith('community_median')
            ? 'Community'
            : 'Baseline';

      items.push({
        id: `bm:${key}`,
        city,
        area,
        stateName: null,
        citySlug: cs,
        areaSlug: as,
        badge,
        hasExactBenchmark: true,
      });
    }

    const seenGeo = new Set<string>();
    for (const g of (geoRows || []) as Array<Record<string, unknown>>) {
      if (items.length >= limit) break;
      const slug = String(g.slug || '');
      const name = String(g.name || '');
      const stateName = g.state_name ? String(g.state_name) : null;
      const gKey = `${slug}::${(stateName || '').toLowerCase()}`;
      if (bmCitySlugs.has(slug) || seenGeo.has(gKey)) continue;
      seenGeo.add(gKey);
      items.push({
        id: `geo:${g.id}`,
        city: name,
        area: stateName || 'City Typical',
        stateName,
        citySlug: slug,
        areaSlug: 'city-typical',
        badge: hasCountryBenchmarks ? 'Country Est.' : 'Manual Rent',
        hasExactBenchmark: false,
      });
    }

    return res.json({ ok: true, country: rawCountry, hasCountryBenchmarks, cities: items.slice(0, limit) });
  });

  // Alias: GET /api/v1/realpay/locations -> /cities
  router.get('/locations', (req, res, next) => {
    req.url = '/cities' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
    router(req, res, next);
  });

  router.get('/benchmarks', async (req: Request, res: Response) => {
    const rawCountry = String(req.query.country || 'IN').trim().toUpperCase();
    const citySlug = String(req.query.citySlug || '').trim().toLowerCase();
    const areaSlug = String(req.query.areaSlug || '').trim().toLowerCase();
    const housingType = String(req.query.housingType || '').trim();
    const city = String(req.query.city || '').trim();
    const searchQ = stripHtml(req.query.q || '', 60).toLowerCase();

    if (!COUNTRY_RE.test(rawCountry)) {
      return res.status(400).json({ error: 'Invalid country code (expected 2-letter ISO code).' });
    }
    if (citySlug && !SLUG_RE.test(citySlug)) {
      return res.status(400).json({ error: 'Invalid citySlug format.' });
    }
    if (areaSlug && !SLUG_RE.test(areaSlug)) {
      return res.status(400).json({ error: 'Invalid areaSlug format.' });
    }
    if (housingType && !['pg_shared', 'shared_2bhk', 'solo_1bhk'].includes(housingType)) {
      return res.status(400).json({ error: 'Invalid housingType.' });
    }

    const country = rawCountry;
    const cacheKey = `realpay:bm:${country}:${citySlug}:${areaSlug}:${housingType}:${city.toLowerCase()}:${searchQ}`;
    if (redis) {
      try {
        const cached = await redis.get(cacheKey);
        if (cached) return res.json(JSON.parse(cached));
      } catch { /* fall through */ }
    }

    let q = supabase
      .from('rent_benchmarks')
      .select('*')
      .eq('country_code', country)
      .order('city', { ascending: true })
      .order('area', { ascending: true });
    if (citySlug) q = q.eq('city_slug', citySlug);
    if (areaSlug) q = q.eq('area_slug', areaSlug);
    if (housingType) q = q.eq('housing_type', housingType);
    if (city) q = q.ilike('city', city);

    const [{ data, error }, { data: taxProfile }, { data: fxRows }] = await Promise.all([
      q,
      supabase.from('country_tax_profiles').select('*').eq('country_code', country).single(),
      supabase.from('fx_rates').select('quote_currency, rate').eq('base_currency', 'USD'),
    ]);
    if (error) return res.status(500).json({ error: error.message });

    let rows = (data || []) as Array<Record<string, unknown>>;
    if (searchQ) {
      rows = rows.filter(
        (r) =>
          String(r.city || '').toLowerCase().includes(searchQ) ||
          String(r.area || '').toLowerCase().includes(searchQ) ||
          String(r.city_slug || '').toLowerCase().includes(searchQ)
      );
    }

    const fxRates: Record<string, number> = { USD: 1 };
    for (const fx of (fxRows || []) as Array<{ quote_currency: string; rate: number }>) {
      fxRates[String(fx.quote_currency).toUpperCase()] = Number(fx.rate);
    }

    const payload = { ok: true, country, taxProfile: taxProfile || null, fxRates, benchmarks: rows };
    if (redis) {
      await redis.set(cacheKey, JSON.stringify(payload), 'EX', 300).catch(() => {});
    }
    return res.json(payload);
  });

  // Internal/Admin trigger for community median rollup (secured via X-Internal-Secret)
  router.post('/sync/community-rollup', async (req: Request, res: Response) => {
    const secret = String(req.headers['x-internal-secret'] || '');
    const expected = String(process.env.DB_ENCRYPTION_SECRET || '');
    if (!expected || secret !== expected) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const result = await runCommunityMedianRollup(supabase, redis);
    return res.json({ ok: result.status === 'ok', result });
  });

  router.post('/calculate', async (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const annualCtcInr = Number(b.annualCtcInr || 0);
    if (!Number.isFinite(annualCtcInr) || annualCtcInr < 100_000 || annualCtcInr > 500_000_000) {
      return res.status(400).json({ error: 'annualCtcInr must be between ₹1,00,000 and ₹50,00,00,000.' });
    }
    const city = String(b.city || 'Bengaluru').trim();
    const area = String(b.area || 'Bellandur').trim();
    const housingType = (['pg_shared', 'shared_2bhk', 'solo_1bhk'].includes(String(b.housingType))
      ? String(b.housingType)
      : 'solo_1bhk') as 'pg_shared' | 'shared_2bhk' | 'solo_1bhk';
    const workMode = (['onsite', 'hybrid', 'remote'].includes(String(b.workMode))
      ? String(b.workMode)
      : 'hybrid') as 'onsite' | 'hybrid' | 'remote';

    const { data: bm } = await supabase
      .from('rent_benchmarks')
      .select('*')
      .ilike('city', city)
      .ilike('area', area)
      .eq('housing_type', housingType)
      .single();

    const fallbackRent = housingType === 'pg_shared' ? 9500 : housingType === 'shared_2bhk' ? 15500 : 21000;
    const receipt = computeRealPayReceipt({
      annualCtcInr,
      variablePct: b.variablePct != null ? Number(b.variablePct) : 10,
      city: bm?.city || city,
      area: bm?.area || area,
      housingType,
      workMode,
      medianRentInr: bm ? Number(bm.median_monthly_rent_inr) : fallbackRent,
      commuteMonthlyInr: bm ? Number(bm.est_commute_monthly_inr || 1800) : 1800,
      depositMonths: bm ? Number(bm.typical_deposit_months || 5) : 5,
      rentSourceLabel: bm ? String(bm.source_label) : 'city_fallback_estimate',
      customLivingInr: b.customLivingInr != null ? Number(b.customLivingInr) : undefined,
    });

    return res.json({ ok: true, receipt });
  });

  // Crowdsourced anonymous rent submission (rate-limited + honeypot-protected + XSS-sanitized)
  const handleRentSubmission = async (req: Request, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    // Honeypot anti-bot field
    if (String(b.website || b.hp || '').trim().length > 0) {
      return res.status(400).json({ error: 'Invalid submission.' });
    }
    // Redis IP rate limit: 5 submissions per 15 minutes
    if (redis) {
      const ip = String(req.headers['x-forwarded-for'] || req.ip || 'anon').split(',')[0].trim();
      const rlKey = `realpay:rl:rent:${ip}`;
      try {
        const hits = await redis.incr(rlKey);
        if (hits === 1) await redis.expire(rlKey, 900);
        if (hits > 5) {
          return res.status(429).json({ error: 'Too many rent reports from this connection. Please try again later.' });
        }
      } catch { /* non-fatal */ }
    }

    const countryCode = String(b.countryCode || 'IN').trim().toUpperCase();
    const currency = String(b.currency || (countryCode === 'IN' ? 'INR' : 'USD')).trim().toUpperCase().slice(0, 3);
    const city = stripHtml(b.city, 60);
    const area = stripHtml(b.area, 80);
    const housingType = String(b.housingType || '').trim();
    const monthlyRentInr = Math.round(Number(b.monthlyRentInr ?? b.monthlyRent ?? 0));
    const depositInr = (b.depositInr ?? b.depositAmount) != null ? Math.round(Number(b.depositInr ?? b.depositAmount)) : null;

    if (!COUNTRY_RE.test(countryCode)) {
      return res.status(400).json({ error: 'Invalid countryCode.' });
    }
    if (!city || !area || !['pg_shared', 'shared_2bhk', 'solo_1bhk'].includes(housingType)) {
      return res.status(400).json({ error: 'Valid city, area, and housingType are required.' });
    }
    if (!Number.isFinite(monthlyRentInr) || monthlyRentInr < 100 || monthlyRentInr > 2_000_000) {
      return res.status(400).json({ error: 'monthlyRent is outside the valid range.' });
    }
    if (depositInr != null && (!Number.isFinite(depositInr) || depositInr < 0 || depositInr > 10_000_000)) {
      return res.status(400).json({ error: 'depositAmount out of valid range.' });
    }

    const { error } = await supabase.from('rent_submissions').insert({
      country_code: countryCode,
      currency,
      city,
      area,
      housing_type: housingType,
      monthly_rent_inr: monthlyRentInr,
      deposit_inr: depositInr,
      includes_food_or_utilities: Boolean(b.includesFoodOrUtilities),
    });
    if (error) return res.status(500).json({ error: error.message });

    // Trigger lightweight community count check; actual trimmed outlier rollup runs at >= 5 reports
    const { data: subs } = await supabase
      .from('rent_submissions')
      .select('monthly_rent_inr')
      .eq('country_code', countryCode)
      .ilike('city', city)
      .ilike('area', area)
      .eq('housing_type', housingType);
    const count = (subs || []).length;
    if (count >= 5) {
      void runCommunityMedianRollup(supabase, redis);
    }

    return res.status(201).json({ ok: true, submissionsForArea: count });
  };

  router.post('/submissions', handleRentSubmission);
  router.post('/rent-submissions', handleRentSubmission);

  return router;
}
