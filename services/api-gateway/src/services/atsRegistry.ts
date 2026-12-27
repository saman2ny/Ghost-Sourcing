/**
 * ============================================================================
 * Dynamic ATS Slug Registry & Validation (`atsRegistry.ts`)
 * ============================================================================
 * - Persists ATS board slugs in Supabase `ats_boards` (seeded from `atsBoards.ts`)
 *   with automatic Redis fallback if migration 008 hasn't been executed yet.
 * - Tracks `lastSuccessAt`, `consecutiveFailures`, `consecutive404s`, and
 *   `activeJobCount` per board.
 * - Automatically disables (`enabled = false`) dead/renamed slugs after
 *   MAX_CONSECUTIVE_404S (default 3) repeated 404 responses.
 * - Includes live validation (`validateAtsBoard`) and a CLI entrypoint:
 *     node services/api-gateway/dist/services/atsRegistry.js add "Atlan" lever atlan
 * ============================================================================
 */

import { SupabaseClient } from '@autoshortlist/shared-core';
import Redis from 'ioredis';
import { ATS_BOARDS, AtsBoardConfig, AtsProvider } from '../config/atsBoards';

export interface AtsBoardRecord extends AtsBoardConfig {
  enabled: boolean;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  consecutive404s: number;
  activeJobCount: number;
  lastError: string | null;
  updatedAt: string;
}

export interface ValidateBoardResult {
  ok: boolean;
  statusCode: number;
  activeJobCount: number;
  error?: string;
}

const REGISTRY_REDIS_KEY = 'autoshortlist:ats_board_registry';
export const MAX_CONSECUTIVE_404S = Number(process.env.ATS_MAX_CONSECUTIVE_404S || 3);

function boardKey(ats: AtsProvider, slug: string): string {
  return `${ats}:${slug.trim().toLowerCase()}`;
}

export function buildBoardFeedUrl(ats: AtsProvider, slug: string): string {
  const s = encodeURIComponent(slug.trim());
  if (ats === 'greenhouse') return `https://boards-api.greenhouse.io/v1/boards/${s}/jobs?content=false`;
  if (ats === 'ashby') return `https://api.ashbyhq.com/posting-api/job-board/${s}?includeCompensation=true`;
  if (ats === 'workable') return `https://apply.workable.com/api/v1/widget/accounts/${s}?details=true`;
  if (ats === 'smartrecruiters') return `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=20`;
  if (ats === 'recruitee') return `https://${s}.recruitee.com/api/offers/`;
  if (ats === 'personio') return `https://${s}.jobs.personio.de/xml?language=en`;
  if (ats === 'teamtailor') return `https://${s}.teamtailor.com/jobs.rss`;
  if (ats === 'pinpoint') return `https://${s}.pinpointhq.com/postings.json`;
  if (ats === 'breezy') return `https://${s}.breezy.hr/json?verbose=true`;
  if (ats === 'bamboohr') return `https://${s}.bamboohr.com/careers/list`;
  if (ats === 'rippling') return `https://api.rippling.com/platform/api/ats/v1/board/${s}/jobs`;
  if (ats === 'workday') {
    const [host, tenant, site] = slug.split('|').map((p) => p.trim());
    return `https://${host}/wday/cxs/${encodeURIComponent(tenant || '')}/${encodeURIComponent(site || '')}/jobs`;
  }
  if (ats === 'oraclehcm') {
    const [host, siteNumber] = slug.split('|').map((p) => p.trim());
    return `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&finder=findReqs;siteNumber=${encodeURIComponent(siteNumber || 'CX_1')},limit=5,offset=0`;
  }
  return `https://api.lever.co/v0/postings/${s}?mode=json`;
}

/**
 * Validates a `{ company, ats, slug }` entry live against the public ATS JSON endpoint.
 */
export async function validateAtsBoard(
  entry: Pick<AtsBoardConfig, 'ats' | 'slug'>,
  timeoutMs = 10_000
): Promise<ValidateBoardResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const isWorkday = entry.ats === 'workday';
    const res = await fetch(buildBoardFeedUrl(entry.ats, entry.slug), {
      method: isWorkday ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(isWorkday ? { 'Content-Type': 'application/json' } : {}),
        'User-Agent': 'AutoShortlist-ATS-Validator/2.0',
      },
      ...(isWorkday ? { body: JSON.stringify({ appliedFacets: {}, limit: 5, offset: 0, searchText: '' }) } : {}),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, statusCode: res.status, activeJobCount: 0, error: `HTTP ${res.status} ${res.statusText}` };
    }

    const data = (await res.json()) as unknown;
    const count =
      entry.ats === 'greenhouse' || entry.ats === 'ashby'
        ? Array.isArray((data as { jobs?: unknown[] })?.jobs)
          ? (data as { jobs: unknown[] }).jobs.length
          : 0
        : entry.ats === 'smartrecruiters'
          ? Number((data as { totalFound?: number })?.totalFound || 0)
          : entry.ats === 'workday'
            ? Number((data as { total?: number })?.total || 0)
            : entry.ats === 'oraclehcm'
              ? Number((data as { items?: Array<{ TotalJobsCount?: number }> })?.items?.[0]?.TotalJobsCount || 0)
              : Array.isArray(data)
                ? data.length
                : 0;

    return { ok: true, statusCode: res.status, activeJobCount: count };
  } catch (err) {
    return {
      ok: false,
      statusCode: 0,
      activeJobCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function defaultSeedRecords(): AtsBoardRecord[] {
  const now = new Date().toISOString();
  return ATS_BOARDS.map((b) => ({
    company: b.company,
    ats: b.ats,
    slug: b.slug.trim(),
    industry: b.industry,
    tier: b.tier,
    enabled: b.enabled !== false,
    lastSuccessAt: null,
    consecutiveFailures: 0,
    consecutive404s: 0,
    activeJobCount: 0,
    lastError: null,
    updatedAt: now,
  }));
}

async function loadFromRedis(redis?: Redis | null): Promise<AtsBoardRecord[] | null> {
  if (!redis) return null;
  try {
    const raw = await redis.get(REGISTRY_REDIS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AtsBoardRecord[];
    return Array.isArray(parsed) && parsed.length ? parsed : null;
  } catch {
    return null;
  }
}

async function saveToRedis(redis: Redis | null | undefined, records: AtsBoardRecord[]): Promise<void> {
  if (!redis) return;
  try {
    await redis.set(REGISTRY_REDIS_KEY, JSON.stringify(records));
  } catch {
    // ignore
  }
}

/**
 * Loads all ATS boards from Supabase `ats_boards` (seeding from `atsBoards.ts` if empty),
 * falling back cleanly to Redis or the static seed list.
 */
export async function listAtsBoards(deps: {
  supabase?: SupabaseClient | null;
  redis?: Redis | null;
}): Promise<AtsBoardRecord[]> {
  const seeds = defaultSeedRecords();

  if (deps.supabase) {
    try {
      const { data, error } = await deps.supabase
        .from('ats_boards')
        .select('*')
        .order('company', { ascending: true });

      if (!error && Array.isArray(data)) {
        if (data.length === 0 && seeds.length > 0) {
          await deps.supabase.from('ats_boards').upsert(
            seeds.map((s) => ({
              company: s.company,
              ats: s.ats,
              slug: s.slug,
              enabled: s.enabled,
            })),
            { onConflict: 'ats,slug' }
          );
          await saveToRedis(deps.redis, seeds);
          return seeds;
        }
        const mapped: AtsBoardRecord[] = data.map((row: any) => ({
          company: String(row.company),
          ats:
            row.ats === 'lever'
              ? 'lever'
              : row.ats === 'ashby'
                ? 'ashby'
                : row.ats === 'smartrecruiters'
                  ? 'smartrecruiters'
                  : row.ats === 'workday'
                    ? 'workday'
                    : row.ats === 'oraclehcm'
                      ? 'oraclehcm'
                      : 'greenhouse',
          slug: String(row.slug),
          enabled: Boolean(row.enabled),
          lastSuccessAt: row.last_success_at || null,
          consecutiveFailures: Number(row.consecutive_failures || 0),
          consecutive404s: Number(row.consecutive_404s || 0),
          activeJobCount: Number(row.active_job_count || 0),
          lastError: row.last_error || null,
          updatedAt: row.updated_at || new Date().toISOString(),
        }));
        await saveToRedis(deps.redis, mapped);
        return mapped;
      }
    } catch {
      // fall back to Redis / seeds
    }
  }

  const fromRedis = await loadFromRedis(deps.redis);
  if (fromRedis) {
    // Sync industry/tier metadata from seeds and merge any newly added seed boards
    const seedMap = new Map(seeds.map((s) => [boardKey(s.ats, s.slug), s]));
    const existingKeys = new Set<string>();
    const merged: AtsBoardRecord[] = [];
    let changed = false;

    for (const item of fromRedis) {
      const k = boardKey(item.ats, item.slug);
      // Drop removed broken Workday corporate board if cached
      if (item.ats === 'workday' && item.slug === 'workday.wd5.myworkdayjobs.com|workday|Workday') {
        changed = true;
        continue;
      }
      existingKeys.add(k);
      const seed = seedMap.get(k);
      if (seed && (item.industry !== seed.industry || item.tier !== seed.tier)) {
        merged.push({ ...item, industry: seed.industry, tier: seed.tier });
        changed = true;
      } else {
        merged.push(item);
      }
    }
    for (const seed of seeds) {
      if (!existingKeys.has(boardKey(seed.ats, seed.slug))) {
        merged.push(seed);
        changed = true;
      }
    }
    if (changed) await saveToRedis(deps.redis, merged);
    return merged;
  }

  await saveToRedis(deps.redis, seeds);
  return seeds;
}

export async function loadActiveAtsBoards(deps: {
  supabase?: SupabaseClient | null;
  redis?: Redis | null;
}): Promise<AtsBoardRecord[]> {
  const all = await listAtsBoards(deps);
  return all.filter((b) => b.enabled && b.slug.trim().length > 0);
}

/**
 * Adds or updates a board in the dynamic registry after optional live validation.
 */
export async function upsertAtsBoard(
  deps: { supabase?: SupabaseClient | null; redis?: Redis | null },
  input: {
    company: string;
    ats: AtsProvider;
    slug: string;
    industry?: AtsBoardConfig['industry'];
    tier?: AtsBoardConfig['tier'];
    enabled?: boolean;
    validate?: boolean;
  }
): Promise<{ record: AtsBoardRecord; validation?: ValidateBoardResult }> {
  const slug = input.slug.trim();
  const company = input.company.trim();
  if (!company || !slug) {
    throw new Error('company and slug are required');
  }

  let validation: ValidateBoardResult | undefined;
  if (input.validate !== false) {
    validation = await validateAtsBoard({ ats: input.ats, slug });
    if (!validation.ok) {
      throw new Error(`ATS board validation failed for ${input.ats}/${slug}: ${validation.error}`);
    }
  }

  const now = new Date().toISOString();
  const record: AtsBoardRecord = {
    company,
    ats: input.ats,
    slug,
    industry: input.industry,
    tier: input.tier,
    enabled: input.enabled !== false,
    lastSuccessAt: validation?.ok ? now : null,
    consecutiveFailures: 0,
    consecutive404s: 0,
    activeJobCount: validation?.activeJobCount ?? 0,
    lastError: null,
    updatedAt: now,
  };

  if (deps.supabase) {
    try {
      await deps.supabase.from('ats_boards').upsert(
        {
          company: record.company,
          ats: record.ats,
          slug: record.slug,
          enabled: record.enabled,
          last_success_at: record.lastSuccessAt,
          consecutive_failures: 0,
          consecutive_404s: 0,
          active_job_count: record.activeJobCount,
          last_error: null,
          updated_at: now,
        },
        { onConflict: 'ats,slug' }
      );
    } catch {
      // fallback to Redis
    }
  }

  const current = await listAtsBoards({ redis: deps.redis });
  const key = boardKey(record.ats, record.slug);
  const idx = current.findIndex((b) => boardKey(b.ats, b.slug) === key);
  if (idx >= 0) current[idx] = record;
  else current.push(record);
  await saveToRedis(deps.redis, current);

  return { record, validation };
}

/**
 * Updates board health metrics after a polling run; auto-disables dead slugs after repeated 404s.
 */
export async function recordBoardPollOutcome(
  deps: { supabase?: SupabaseClient | null; redis?: Redis | null },
  outcome: {
    ats: AtsProvider;
    slug: string;
    ok: boolean;
    activeJobCount: number;
    error?: string;
  }
): Promise<{ autoDisabled: boolean }> {
  const now = new Date().toISOString();
  const is404 = !outcome.ok && /\b404\b/.test(String(outcome.error || ''));
  const current = await listAtsBoards(deps);
  const key = boardKey(outcome.ats, outcome.slug);
  const existing = current.find((b) => boardKey(b.ats, b.slug) === key);
  if (!existing) return { autoDisabled: false };

  let autoDisabled = false;
  if (outcome.ok) {
    existing.lastSuccessAt = now;
    existing.consecutiveFailures = 0;
    existing.consecutive404s = 0;
    existing.activeJobCount = outcome.activeJobCount;
    existing.lastError = null;
  } else {
    existing.consecutiveFailures += 1;
    existing.consecutive404s = is404 ? existing.consecutive404s + 1 : 0;
    existing.lastError = outcome.error || 'Poll failed';
    if (existing.consecutive404s >= MAX_CONSECUTIVE_404S && existing.enabled) {
      existing.enabled = false;
      autoDisabled = true;
      console.warn(
        JSON.stringify({
          event: 'ats_board_auto_disabled',
          company: existing.company,
          ats: existing.ats,
          slug: existing.slug,
          consecutive404s: existing.consecutive404s,
        })
      );
    }
  }
  existing.updatedAt = now;

  if (deps.supabase) {
    try {
      await deps.supabase
        .from('ats_boards')
        .update({
          enabled: existing.enabled,
          last_success_at: existing.lastSuccessAt,
          consecutive_failures: existing.consecutiveFailures,
          consecutive_404s: existing.consecutive404s,
          active_job_count: existing.activeJobCount,
          last_error: existing.lastError,
          updated_at: now,
        })
        .eq('ats', existing.ats)
        .eq('slug', existing.slug);
    } catch {
      // ignore if table not migrated yet
    }
  }

  await saveToRedis(deps.redis, current);
  return { autoDisabled };
}

// Lightweight CLI:
//   node services/api-gateway/dist/services/atsRegistry.js validate greenhouse razorpaysoftwareprivatelimited
//   node services/api-gateway/dist/services/atsRegistry.js add "Atlan" lever atlan
if (require.main === module) {
  (async () => {
    const [, , cmd, arg1, arg2, arg3] = process.argv;
    if (cmd === 'validate' && arg1 && arg2) {
      const ats: AtsProvider = arg1 === 'lever' ? 'lever' : arg1 === 'ashby' ? 'ashby' : 'greenhouse';
      const res = await validateAtsBoard({ ats, slug: arg2 });
      console.log(JSON.stringify({ cmd, ats, slug: arg2, ...res }, null, 2));
      process.exit(res.ok ? 0 : 1);
    }
    if (cmd === 'add' && arg1 && arg2 && arg3) {
      const ats: AtsProvider = arg2 === 'lever' ? 'lever' : arg2 === 'ashby' ? 'ashby' : 'greenhouse';
      let redis: Redis | null = null;
      if (process.env.REDIS_URL) {
        try {
          redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
          await redis.ping();
        } catch {
          redis = null;
        }
      }
      try {
        const res = await upsertAtsBoard({ redis }, { company: arg1, ats, slug: arg3, validate: true });
        console.log(JSON.stringify(res, null, 2));
      } finally {
        if (redis) await redis.quit().catch(() => {});
      }
      process.exit(0);
    }
    console.log('Usage:\n  atsRegistry validate <greenhouse|lever> <slug>\n  atsRegistry add "<Company>" <greenhouse|lever> <slug>');
  })().catch((err) => {
    console.error('[atsRegistry]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
