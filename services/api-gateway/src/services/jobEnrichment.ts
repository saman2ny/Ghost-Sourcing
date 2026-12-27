/**
 * ============================================================================
 * Job Enrichment: India CTC Normalization & Cross-Track Application Guardrails
 * ============================================================================
 */

import { SupabaseClient } from '@autoshortlist/shared-core';
import Redis from 'ioredis';
import { NormalizedSalary } from '../adapters/jobSourceAdapter';

export interface FxRatesConfig {
  USD_TO_INR: number;
  EUR_TO_INR: number;
  GBP_TO_INR: number;
}

export const DEFAULT_FX_RATES: FxRatesConfig = {
  USD_TO_INR: Number(process.env.FX_USD_TO_INR || 84),
  EUR_TO_INR: Number(process.env.FX_EUR_TO_INR || 91),
  GBP_TO_INR: Number(process.env.FX_GBP_TO_INR || 106),
};

export const DEFAULT_DAILY_APPLY_SOFT_CAP = Number(process.env.DAILY_APPLY_SOFT_CAP || 30);

function roundLpa(val: number): number {
  return Math.round(val * 10) / 10;
}

function clampSaneRange(minVal: number, maxVal: number): [number, number] {
  const lo = Math.min(minVal, maxVal);
  const hi = Math.max(minVal, maxVal);
  return [roundLpa(lo), roundLpa(hi)];
}

/**
 * Extracts and normalizes compensation strings into India LPA (`salaryMinInrLpa`, `salaryMaxInrLpa`).
 * Supports INR Lakhs/LPA, INR Crores, raw INR annual figures, and rough USD/EUR/GBP conversions.
 */
export function normalizeIndiaCtc(
  text: string,
  fx: FxRatesConfig = DEFAULT_FX_RATES
): NormalizedSalary {
  const src = String(text || '');
  if (!src.trim()) {
    return { salaryMinInrLpa: null, salaryMaxInrLpa: null, salarySource: 'unknown', rawMatched: null };
  }

  // 1. INR Lakhs / LPA (e.g. "25 - 40 LPA", "₹30L - ₹45L", "18-24 Lakhs", "35 LPA")
  const lpaRange = src.match(
    /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:l|lakhs?|lacs?|lpa)?\s*(?:-|–|—|to)\s*(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:\.\d+)?)\s*(lpa|lakhs?|lacs?)\b/i
  );
  if (lpaRange) {
    const a = parseFloat(lpaRange[1]);
    const b = parseFloat(lpaRange[2]);
    if (a >= 1 && b <= 400) {
      const [minLpa, maxLpa] = clampSaneRange(a, b);
      return { salaryMinInrLpa: minLpa, salaryMaxInrLpa: maxLpa, salarySource: 'parsed', rawMatched: lpaRange[0].trim() };
    }
  }

  const lpaSingle = src.match(/(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:\.\d+)?)\s*(lpa|lakhs?\s*(?:per\s*annum|p\.?a\.?)?)\b/i);
  if (lpaSingle) {
    const val = parseFloat(lpaSingle[1]);
    if (val >= 2 && val <= 400) {
      return { salaryMinInrLpa: roundLpa(val), salaryMaxInrLpa: roundLpa(val), salarySource: 'parsed', rawMatched: lpaSingle[0].trim() };
    }
  }

  // 2. INR Crores (e.g. "1.2 - 1.8 Cr", "₹1.5 Crore")
  const crRange = src.match(
    /(?:₹|rs\.?|inr)?\s*(\d(?:\.\d+)?)\s*(?:cr|crores?)?\s*(?:-|–|—|to)\s*(?:₹|rs\.?|inr)?\s*(\d(?:\.\d+)?)\s*(cr|crores?)\b/i
  );
  if (crRange) {
    const [minLpa, maxLpa] = clampSaneRange(parseFloat(crRange[1]) * 100, parseFloat(crRange[2]) * 100);
    return { salaryMinInrLpa: minLpa, salaryMaxInrLpa: maxLpa, salarySource: 'parsed', rawMatched: crRange[0].trim() };
  }

  const crSingle = src.match(/(?:₹|rs\.?|inr)?\s*(\d(?:\.\d+)?)\s*(cr|crores?)\b/i);
  if (crSingle) {
    const val = roundLpa(parseFloat(crSingle[1]) * 100);
    return { salaryMinInrLpa: val, salaryMaxInrLpa: val, salarySource: 'parsed', rawMatched: crSingle[0].trim() };
  }

  // 3. Raw INR annual (e.g. "₹24,00,000 - ₹36,00,000" or "INR 2500000 - 3500000")
  const inrRaw = src.match(
    /(?:₹|inr|rs\.?)\s*([\d,]{6,10})\s*(?:-|–|—|to)\s*(?:₹|inr|rs\.?)?\s*([\d,]{6,10})/i
  );
  if (inrRaw) {
    const a = parseFloat(inrRaw[1].replace(/,/g, '')) / 100_000;
    const b = parseFloat(inrRaw[2].replace(/,/g, '')) / 100_000;
    if (a >= 2 && b <= 500) {
      const [minLpa, maxLpa] = clampSaneRange(a, b);
      return { salaryMinInrLpa: minLpa, salaryMaxInrLpa: maxLpa, salarySource: 'parsed', rawMatched: inrRaw[0].trim() };
    }
  }

  // 4. USD / EUR / GBP annual -> rough India LPA estimate
  const fxRange = src.match(
    /(\$|usd|€|eur|£|gbp)\s*(\d{2,3}(?:\.\d+)?k|\d{2,3}(?:,\d{3})+)\s*(?:-|–|—|to)\s*(?:\$|usd|€|eur|£|gbp)?\s*(\d{2,3}(?:\.\d+)?k|\d{2,3}(?:,\d{3})+)/i
  );
  if (fxRange) {
    const sym = fxRange[1].toLowerCase();
    const rate =
      sym === '€' || sym === 'eur'
        ? fx.EUR_TO_INR
        : sym === '£' || sym === 'gbp'
          ? fx.GBP_TO_INR
          : fx.USD_TO_INR;

    const parseAmt = (token: string): number => {
      const clean = token.toLowerCase().replace(/,/g, '');
      return clean.endsWith('k') ? parseFloat(clean.slice(0, -1)) * 1000 : parseFloat(clean);
    };

    const a = parseAmt(fxRange[2]);
    const b = parseAmt(fxRange[3]);
    if (a >= 20_000 && b <= 1_000_000) {
      const [minLpa, maxLpa] = clampSaneRange((a * rate) / 100_000, (b * rate) / 100_000);
      return {
        salaryMinInrLpa: minLpa,
        salaryMaxInrLpa: maxLpa,
        salarySource: 'estimated',
        rawMatched: fxRange[0].trim(),
      };
    }
  }

  return { salaryMinInrLpa: null, salaryMaxInrLpa: null, salarySource: 'unknown', rawMatched: null };
}

/**
 * Deterministic cross-track dedupe key for `(company, title)` so Track 1 (ATS)
 * and Track 2 (Naukri) detect double-applications to the same role.
 */
export function buildApplicationDedupeKey(company: string, title: string): string {
  const norm = (s: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/\b(pvt|ltd|private|limited|inc|llc|india|technologies|software|solutions)\b/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, '-');
  return `${norm(company)}::${norm(title)}`;
}

export interface ApplicationGuardrailStatus {
  dedupeKey: string;
  alreadyApplied: boolean;
  previousApplication: {
    track: string;
    source: string;
    company: string;
    title: string;
    appliedAt: string;
  } | null;
  todayAppliedCount: number;
  dailySoftCap: number;
  softCapReached: boolean;
}

const AUDIT_REDIS_PREFIX = 'autoshortlist:app_audit:';

export async function recordApplicationAudit(
  supabase: SupabaseClient,
  redis: Redis,
  entry: {
    candidateId: string;
    track: 'ats' | 'naukri' | 'global';
    source: string;
    company: string;
    title: string;
    url?: string;
  }
): Promise<{ dedupeKey: string }> {
  const dedupeKey = buildApplicationDedupeKey(entry.company, entry.title);
  const nowIso = new Date().toISOString();

  // 1. Write to Supabase `application_audit` (safe if migration 008 not yet applied)
  try {
    await supabase.from('application_audit').upsert(
      {
        candidate_id: entry.candidateId,
        dedupe_key: dedupeKey,
        track: entry.track,
        source: entry.source,
        company: entry.company,
        title: entry.title,
        url: entry.url || null,
        applied_at: nowIso,
      },
      { onConflict: 'candidate_id,dedupe_key' }
    );
  } catch {
    // fallback handled by Redis below
  }

  // 2. Mirror to Redis hash for instant cross-track lookup
  try {
    await redis.hset(
      `${AUDIT_REDIS_PREFIX}${entry.candidateId}`,
      dedupeKey,
      JSON.stringify({
        track: entry.track,
        source: entry.source,
        company: entry.company,
        title: entry.title,
        appliedAt: nowIso,
      })
    );
  } catch {
    // ignore redis error
  }

  return { dedupeKey };
}

export async function checkApplicationGuardrails(
  supabase: SupabaseClient,
  redis: Redis,
  candidateId: string,
  company: string,
  title: string,
  dailySoftCap = DEFAULT_DAILY_APPLY_SOFT_CAP
): Promise<ApplicationGuardrailStatus> {
  const dedupeKey = buildApplicationDedupeKey(company, title);
  let previousApplication: ApplicationGuardrailStatus['previousApplication'] = null;

  // 1. Check Redis audit hash first
  if (company && title) {
    try {
      const raw = await redis.hget(`${AUDIT_REDIS_PREFIX}${candidateId}`, dedupeKey);
      if (raw) {
        previousApplication = JSON.parse(raw);
      }
    } catch {
      // ignore
    }
  }

  // 2. Check Supabase `application_audit` table if available
  if (!previousApplication && company && title) {
    try {
      const { data } = await supabase
        .from('application_audit')
        .select('track, source, company, title, applied_at')
        .eq('candidate_id', candidateId)
        .eq('dedupe_key', dedupeKey)
        .maybeSingle();
      if (data) {
        previousApplication = {
          track: String(data.track || 'ats'),
          source: String(data.source || ''),
          company: String(data.company || company),
          title: String(data.title || title),
          appliedAt: String(data.applied_at || ''),
        };
      }
    } catch {
      // table may not exist yet
    }
  }

  // 3. Fallback cross-track check against `applied_jobs` (covers Track 2 Naukri history!)
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  let todayAppliedCount = 0;

  try {
    const { data: recentApps } = await supabase
      .from('applied_jobs')
      .select('module, company, title, applied_at')
      .eq('candidate_id', candidateId)
      .order('applied_at', { ascending: false })
      .limit(200);

    for (const row of recentApps || []) {
      if (row.applied_at && Date.parse(row.applied_at) >= todayStart.getTime()) {
        todayAppliedCount += 1;
      }
      if (!previousApplication && company && title) {
        const rowKey = buildApplicationDedupeKey(String(row.company || ''), String(row.title || ''));
        if (rowKey === dedupeKey) {
          previousApplication = {
            track: row.module === 'naukri' ? 'naukri' : 'ats',
            source: String(row.module || 'naukri'),
            company: String(row.company || ''),
            title: String(row.title || ''),
            appliedAt: String(row.applied_at || ''),
          };
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    dedupeKey,
    alreadyApplied: Boolean(previousApplication),
    previousApplication,
    todayAppliedCount,
    dailySoftCap,
    softCapReached: todayAppliedCount >= dailySoftCap,
  };
}
