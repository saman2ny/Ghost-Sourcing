/**
 * ============================================================================
 * Worldwide Live Rent Sync, FX Sync & Community Median Rollup (`rentSync.service.ts`)
 * ============================================================================
 * - Community Median Rollup (always active, ₹0 cost):
 *     Aggregates `rent_submissions` within the last 180 days per
 *     (country_code, city, area, housing_type). When COUNT(*) >= 5, trims
 *     top/bottom 10% outliers, computes median/p25/p75, and updates
 *     `rent_benchmarks` with `data_source_type = 'community_median'`.
 * - Optional FX Sync (`FX_RATE_API_URL`): refreshes `fx_rates` daily; falls
 *     back cleanly to existing DB rows if offline.
 * - Optional External Providers (env-gated, zero hardcoded keys):
 *     - `RENT_PROVIDER_NUMBEO_API_KEY` -> `data_source_type = 'api_live'`
 *     - `RENT_PROVIDER_RENTCAST_API_KEY` -> US estimates with Redis 45/mo cap
 *     - `ZILLOW_ZORI_CSV_URL` -> US metro open index (`data_source_type = 'open_index'`)
 * - Every run is audited in `rent_sync_runs`.
 * ============================================================================
 */

import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';

export interface SyncRunResult {
  provider: string;
  status: 'ok' | 'skipped' | 'error';
  rowsUpserted: number;
  errorSummary?: string;
}

function slugify(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function trimmedStats(values: number[]): { median: number; p25: number; p75: number; count: number } {
  const sorted = [...values].filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return { median: 0, p25: 0, p75: 0, count: 0 };
  const trim = Math.floor(n * 0.1);
  const sliced = n >= 5 && trim > 0 ? sorted.slice(trim, n - trim) : sorted;
  const pick = (p: number) => {
    const idx = (sliced.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return Math.round(sliced[lo]);
    return Math.round(sliced[lo] + (sliced[hi] - sliced[lo]) * (idx - lo));
  };
  return { median: pick(0.5), p25: pick(0.25), p75: pick(0.75), count: n };
}

async function recordSyncRun(supabase: SupabaseClient, result: SyncRunResult): Promise<void> {
  try {
    await supabase.from('rent_sync_runs').insert({
      provider: result.provider,
      status: result.status,
      rows_upserted: result.rowsUpserted,
      error_summary: result.errorSummary ? result.errorSummary.slice(0, 500) : null,
      ran_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal audit write
  }
}

/**
 * Always-active ₹0 Community Median Rollup:
 * Checks `rent_submissions` over the last 180 days. When >= 5 valid reports
 * exist for a (country_code, city_slug, area_slug, housing_type), trims
 * top/bottom 10% outliers and updates `rent_benchmarks` to `community_median`.
 */
export async function runCommunityMedianRollup(
  supabase: SupabaseClient,
  redis?: Redis
): Promise<SyncRunResult> {
  const provider = 'community_median_rollup';
  try {
    const cutoffIso = new Date(Date.now() - 180 * 86_400_000).toISOString();
    const { data: rows, error } = await supabase
      .from('rent_submissions')
      .select('country_code, city, area, housing_type, monthly_rent_inr, submitted_at')
      .gte('submitted_at', cutoffIso)
      .limit(10000);

    if (error) {
      const res: SyncRunResult = { provider, status: 'error', rowsUpserted: 0, errorSummary: error.message };
      await recordSyncRun(supabase, res);
      return res;
    }

    const groups = new Map<
      string,
      { countryCode: string; citySlug: string; areaSlug: string; housingType: string; rents: number[] }
    >();

    for (const r of (rows || []) as Array<Record<string, unknown>>) {
      const countryCode = String(r.country_code || 'IN').toUpperCase();
      const citySlug = slugify(String(r.city || ''));
      const areaSlug = slugify(String(r.area || ''));
      const housingType = String(r.housing_type || 'solo_1bhk');
      const rent = Number(r.monthly_rent_inr || 0);
      if (!citySlug || !areaSlug || rent <= 0) continue;

      const key = `${countryCode}|${citySlug}|${areaSlug}|${housingType}`;
      let g = groups.get(key);
      if (!g) {
        g = { countryCode, citySlug, areaSlug, housingType, rents: [] };
        groups.set(key, g);
      }
      g.rents.push(rent);
    }

    let updated = 0;
    for (const g of groups.values()) {
      if (g.rents.length < 5) continue;
      const stats = trimmedStats(g.rents);
      if (stats.median <= 0) continue;

      const { data: existing } = await supabase
        .from('rent_benchmarks')
        .select('id')
        .eq('country_code', g.countryCode)
        .eq('city_slug', g.citySlug)
        .eq('area_slug', g.areaSlug)
        .eq('housing_type', g.housingType)
        .single();

      if (existing?.id) {
        const { error: uErr } = await supabase
          .from('rent_benchmarks')
          .update({
            median_monthly_rent_inr: stats.median,
            p25_monthly_rent_inr: stats.p25,
            p75_monthly_rent_inr: stats.p75,
            source_label: `community_median (${stats.count} reports)`,
            data_source_type: 'community_median',
            last_verified_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
        if (!uErr) updated += 1;
      }
    }

    if (updated > 0 && redis) {
      try {
        const keys = await redis.keys('realpay:bm:*');
        if (keys.length) await redis.del(...keys);
      } catch { /* ignore */ }
    }

    const res: SyncRunResult = { provider, status: 'ok', rowsUpserted: updated };
    await recordSyncRun(supabase, res);
    return res;
  } catch (err) {
    const res: SyncRunResult = {
      provider,
      status: 'error',
      rowsUpserted: 0,
      errorSummary: err instanceof Error ? err.message : String(err),
    };
    await recordSyncRun(supabase, res);
    return res;
  }
}

/**
 * Daily FX Sync (optional `FX_RATE_API_URL`, e.g. Frankfurter/OpenER JSON returning `{ rates: { INR: ... } }`).
 * Falls back cleanly to existing DB `fx_rates` if offline or unconfigured.
 */
export async function runFxRateSync(supabase: SupabaseClient): Promise<SyncRunResult> {
  const provider = 'fx_rate_sync';
  const url = String(process.env.FX_RATE_API_URL || '').trim();
  if (!url) {
    const res: SyncRunResult = { provider, status: 'skipped', rowsUpserted: 0, errorSummary: 'FX_RATE_API_URL not set' };
    await recordSyncRun(supabase, res);
    return res;
  }
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = (await resp.json()) as { rates?: Record<string, number> };
    const rates = body.rates || {};
    const supported = ['USD', 'INR', 'GBP', 'CAD', 'EUR', 'AED', 'SGD', 'AUD', 'JPY'];
    let count = 0;
    for (const quote of supported) {
      const val = quote === 'USD' ? 1 : Number(rates[quote]);
      if (!Number.isFinite(val) || val <= 0) continue;
      const { error } = await supabase.from('fx_rates').upsert(
        {
          base_currency: 'USD',
          quote_currency: quote,
          rate: val,
          source_label: 'fx_api_live',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'base_currency,quote_currency' }
      );
      if (!error) count += 1;
    }
    const res: SyncRunResult = { provider, status: 'ok', rowsUpserted: count };
    await recordSyncRun(supabase, res);
    return res;
  } catch (err) {
    const res: SyncRunResult = {
      provider,
      status: 'error',
      rowsUpserted: 0,
      errorSummary: err instanceof Error ? err.message : String(err),
    };
    await recordSyncRun(supabase, res);
    return res;
  }
}

/**
 * Optional Numbeo live city rent sync (`RENT_PROVIDER_NUMBEO_API_KEY`).
 */
export async function runNumbeoSync(supabase: SupabaseClient): Promise<SyncRunResult> {
  const provider = 'numbeo_api';
  const apiKey = String(process.env.RENT_PROVIDER_NUMBEO_API_KEY || '').trim();
  if (!apiKey) {
    const res: SyncRunResult = { provider, status: 'skipped', rowsUpserted: 0, errorSummary: 'RENT_PROVIDER_NUMBEO_API_KEY not set' };
    await recordSyncRun(supabase, res);
    return res;
  }
  try {
    const { data: rows } = await supabase
      .from('rent_benchmarks')
      .select('id, country_code, city, currency, housing_type')
      .eq('housing_type', 'solo_1bhk')
      .limit(30);
    let updated = 0;
    for (const row of (rows || []) as Array<Record<string, unknown>>) {
      const city = String(row.city || '');
      const currency = String(row.currency || 'USD');
      if (!city || city.toLowerCase() === 'remote') continue;
      const u = `https://www.numbeo.com/api/city_prices?api_key=${encodeURIComponent(apiKey)}&query=${encodeURIComponent(city)}&currency=${encodeURIComponent(currency)}`;
      const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const data = (await r.json()) as { prices?: Array<{ item_id?: number; average_price?: number; lowest_price?: number; highest_price?: number }> };
      const oneBedCentre = (data.prices || []).find((p) => p.item_id === 26);
      if (oneBedCentre?.average_price && oneBedCentre.average_price > 0) {
        const { error } = await supabase
          .from('rent_benchmarks')
          .update({
            median_monthly_rent_inr: Math.round(oneBedCentre.average_price),
            p25_monthly_rent_inr: oneBedCentre.lowest_price ? Math.round(oneBedCentre.lowest_price) : undefined,
            p75_monthly_rent_inr: oneBedCentre.highest_price ? Math.round(oneBedCentre.highest_price) : undefined,
            data_source_type: 'api_live',
            source_label: 'numbeo_live',
            source_url: 'https://www.numbeo.com',
            last_verified_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        if (!error) updated += 1;
      }
    }
    const res: SyncRunResult = { provider, status: 'ok', rowsUpserted: updated };
    await recordSyncRun(supabase, res);
    return res;
  } catch (err) {
    const res: SyncRunResult = {
      provider,
      status: 'error',
      rowsUpserted: 0,
      errorSummary: err instanceof Error ? err.message : String(err),
    };
    await recordSyncRun(supabase, res);
    return res;
  }
}

/**
 * Optional RentCast US sync (`RENT_PROVIDER_RENTCAST_API_KEY`) with strict
 * Redis monthly call budget (<= 45 calls/mo so the 50/mo free tier is never blown).
 */
export async function runRentCastSync(supabase: SupabaseClient, redis: Redis): Promise<SyncRunResult> {
  const provider = 'rentcast_api';
  const apiKey = String(process.env.RENT_PROVIDER_RENTCAST_API_KEY || '').trim();
  if (!apiKey) {
    const res: SyncRunResult = { provider, status: 'skipped', rowsUpserted: 0, errorSummary: 'RENT_PROVIDER_RENTCAST_API_KEY not set' };
    await recordSyncRun(supabase, res);
    return res;
  }
  const ym = new Date().toISOString().slice(0, 7);
  const budgetKey = `rentcast:calls:${ym}`;
  try {
    const used = Number((await redis.get(budgetKey)) || 0);
    if (used >= 45) {
      const res: SyncRunResult = { provider, status: 'skipped', rowsUpserted: 0, errorSummary: `Monthly budget cap reached (${used}/45)` };
      await recordSyncRun(supabase, res);
      return res;
    }
    const targets = [
      { city: 'New York', state: 'NY', slug: 'new-york' },
      { city: 'San Francisco', state: 'CA', slug: 'san-francisco' },
      { city: 'Seattle', state: 'WA', slug: 'seattle' },
      { city: 'Austin', state: 'TX', slug: 'austin' },
    ];
    let updated = 0;
    for (const t of targets) {
      const nextCount = await redis.incr(budgetKey);
      if (nextCount === 1) await redis.expire(budgetKey, 35 * 86400);
      if (nextCount > 45) break;
      const u = `https://api.rentcast.io/v1/markets?city=${encodeURIComponent(t.city)}&state=${encodeURIComponent(t.state)}&dataType=Rental`;
      const r = await fetch(u, { headers: { 'X-Api-Key': apiKey }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const body = (await r.json()) as { rentalData?: { medianRent?: number } };
      const med = Number(body?.rentalData?.medianRent || 0);
      if (med > 0) {
        const { error } = await supabase
          .from('rent_benchmarks')
          .update({
            median_monthly_rent_inr: Math.round(med),
            data_source_type: 'api_live',
            source_label: 'rentcast_live',
            source_url: 'https://www.rentcast.io',
            last_verified_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('country_code', 'US')
          .eq('city_slug', t.slug)
          .eq('housing_type', 'solo_1bhk');
        if (!error) updated += 1;
      }
    }
    const res: SyncRunResult = { provider, status: 'ok', rowsUpserted: updated };
    await recordSyncRun(supabase, res);
    return res;
  } catch (err) {
    const res: SyncRunResult = {
      provider,
      status: 'error',
      rowsUpserted: 0,
      errorSummary: err instanceof Error ? err.message : String(err),
    };
    await recordSyncRun(supabase, res);
    return res;
  }
}

/**
 * Optional Zillow ZORI CSV sync (`ZILLOW_ZORI_CSV_URL`) for US metros (`open_index`).
 */
export async function runZillowZoriSync(supabase: SupabaseClient): Promise<SyncRunResult> {
  const provider = 'zillow_zori_csv';
  const csvUrl = String(process.env.ZILLOW_ZORI_CSV_URL || '').trim();
  if (!csvUrl) {
    const res: SyncRunResult = { provider, status: 'skipped', rowsUpserted: 0, errorSummary: 'ZILLOW_ZORI_CSV_URL not set' };
    await recordSyncRun(supabase, res);
    return res;
  }
  try {
    const r = await fetch(csvUrl, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new Error('Empty ZORI CSV');
    const metros = new Map<string, string>([
      ['New York, NY', 'new-york'],
      ['San Francisco, CA', 'san-francisco'],
      ['Seattle, WA', 'seattle'],
      ['Austin, TX', 'austin'],
    ]);
    let updated = 0;
    for (const line of lines.slice(1)) {
      for (const [metroName, slug] of metros.entries()) {
        if (!line.includes(metroName)) continue;
        const cols = line.split(',');
        const lastVal = Number(cols[cols.length - 1]);
        if (Number.isFinite(lastVal) && lastVal > 0) {
          const { error } = await supabase
            .from('rent_benchmarks')
            .update({
              median_monthly_rent_inr: Math.round(lastVal),
              data_source_type: 'open_index',
              source_label: 'zillow_zori',
              source_url: csvUrl,
              last_verified_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('country_code', 'US')
            .eq('city_slug', slug)
            .eq('housing_type', 'solo_1bhk');
          if (!error) updated += 1;
        }
      }
    }
    const res: SyncRunResult = { provider, status: 'ok', rowsUpserted: updated };
    await recordSyncRun(supabase, res);
    return res;
  } catch (err) {
    const res: SyncRunResult = {
      provider,
      status: 'error',
      rowsUpserted: 0,
      errorSummary: err instanceof Error ? err.message : String(err),
    };
    await recordSyncRun(supabase, res);
    return res;
  }
}

export function startScheduledRentSync(supabase: SupabaseClient, redis: Redis): void {
  const runAll = async () => {
    await runCommunityMedianRollup(supabase, redis);
    await runFxRateSync(supabase);
    await runNumbeoSync(supabase);
    await runRentCastSync(supabase, redis);
    await runZillowZoriSync(supabase);
  };
  // Initial community rollup 45s after boot, then every 24 hours
  setTimeout(() => { void runAll(); }, 45_000).unref();
  setInterval(() => { void runAll(); }, 24 * 60 * 60 * 1000).unref();
}
