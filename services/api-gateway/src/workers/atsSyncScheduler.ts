// Automated Direct Career Boards Cron Sync (`atsSyncScheduler.ts`)
// - BullMQ repeatable job every 4 hours (configurable via ATS_SYNC_CRON,
//   default "0 */4 * * *") polling all 12 free public ATS boards in throttled
//   batches (concurrency: 3) and automatically marking >35d jobs as STALE.
// - BullMQ repeatable job every 24 hours (ATS_DAILY_REFRESH_CRON, default
//   "0 2 * * *") refreshing high-priority India + top-city saved filters.
// - Persists lastSyncedAt, nextSyncAt, newRolesToday, and lastSyncStats
//   (scanned, added, updated, skipped) in Redis + Supabase sync_status.

import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import {
  ATS_ACTIVE_INDEX_KEY,
  AtsPollRunResult,
  NormalizedAtsJob,
  runAtsPollerOnce,
  searchLiveJobsByKeyword,
} from './atsPoller';
import { buildJobDedupeKey } from '../adapters/jobSourceAdapter';
import { runEnterprisePortalsSync } from './phenomIngestor';

export const ATS_SYNC_QUEUE_NAME = 'ats-boards-sync';
export const ATS_SYNC_STATUS_KEY = 'autoshortlist:ats_sync_status';
export const JOBSPY_SYNC_STATUS_KEY = 'autoshortlist:jobspy_sync_status';
export const DEFAULT_ATS_SYNC_CRON = process.env.ATS_SYNC_CRON || '0 */2 * * *';
export const DEFAULT_ATS_DAILY_CRON = process.env.ATS_DAILY_REFRESH_CRON || '0 2 * * *';

export interface JobSpySyncStatusRecord {
  key: 'jobspy';
  lastSyncedAt: string | null;
  added: number;
  updated: number;
  skipped: number;
  countsByDepartment: Record<string, number>;
  errorCountsBySite: Record<string, number>;
  errorsBySite: Record<string, string>;
  warningsBySite: Record<string, string>;
}

export async function getJobSpySyncStatus(deps: {
  redis: Redis;
  supabase?: SupabaseClient | null;
}): Promise<JobSpySyncStatusRecord> {
  try {
    const raw = await deps.redis.get(JOBSPY_SYNC_STATUS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<JobSpySyncStatusRecord>;
      return {
        key: 'jobspy',
        lastSyncedAt: parsed.lastSyncedAt || null,
        added: Number(parsed.added || 0),
        updated: Number(parsed.updated || 0),
        skipped: Number(parsed.skipped || 0),
        countsByDepartment: parsed.countsByDepartment || {},
        errorCountsBySite: parsed.errorCountsBySite || {},
        errorsBySite: parsed.errorsBySite || {},
        warningsBySite: parsed.warningsBySite || {},
      };
    }
  } catch {
    // ignore corrupt cache
  }
  return {
    key: 'jobspy',
    lastSyncedAt: null,
    added: 0,
    updated: 0,
    skipped: 0,
    countsByDepartment: {},
    errorCountsBySite: {},
    errorsBySite: {},
    warningsBySite: {},
  };
}

export async function recordJobSpySyncStatus(
  deps: { redis: Redis; supabase?: SupabaseClient | null },
  input: Omit<JobSpySyncStatusRecord, 'key' | 'lastSyncedAt'>
): Promise<JobSpySyncStatusRecord> {
  const nowIso = new Date().toISOString();
  const rec: JobSpySyncStatusRecord = {
    key: 'jobspy',
    lastSyncedAt: nowIso,
    added: input.added,
    updated: input.updated,
    skipped: input.skipped,
    countsByDepartment: input.countsByDepartment || {},
    errorCountsBySite: input.errorCountsBySite || {},
    errorsBySite: input.errorsBySite || {},
    warningsBySite: input.warningsBySite || {},
  };
  await deps.redis.set(JOBSPY_SYNC_STATUS_KEY, JSON.stringify(rec)).catch(() => {});
  if (deps.supabase) {
    await deps.supabase
      .from('sync_status')
      .upsert(
        {
          key: 'jobspy',
          last_synced_at: nowIso,
          cron_pattern: process.env.JOBSPY_CRON || '0 */6 * * *',
          last_sync_stats: {
            added: rec.added,
            updated: rec.updated,
            skipped: rec.skipped,
            countsByDepartment: rec.countsByDepartment,
            errorCountsBySite: rec.errorCountsBySite,
            errorsBySite: rec.errorsBySite,
            warningsBySite: rec.warningsBySite,
          },
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      )
      .then(() => {}, () => {});
  }
  return rec;
}

const HIGH_PRIORITY_DAILY_KEYWORDS = [
  'Software Engineer',
  'Delivery Manager',
  'Human Resources',
  'Data Engineer',
  'QA Automation',
];

export interface AtsSyncStats {
  scanned: number;
  added: number;
  updated: number;
  skipped: number;
}

export interface AtsSyncStatusRecord {
  key: string;
  lastSyncedAt: string | null;
  nextSyncAt: string | null;
  cronPattern: string;
  lastSyncStats: AtsSyncStats;
  newRolesToday: number;
  todayDate: string;
  running: boolean;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function estimateNextSyncIso(cronPattern: string, fromMs = Date.now()): string {
  // Parse common "0 */N * * *" interval cleanly; default 2 hours
  const m = cronPattern.trim().match(/^\d+\s+\*\/(\d+)\s+\*\s+\*\s+\*$/);
  const hours = m ? Math.max(1, parseInt(m[1], 10)) : 2;
  return new Date(fromMs + hours * 60 * 60 * 1000).toISOString();
}

export async function getAtsSyncStatus(deps: {
  redis: Redis;
  supabase?: SupabaseClient | null;
}): Promise<AtsSyncStatusRecord> {
  const today = todayKey();
  try {
    const raw = await deps.redis.get(ATS_SYNC_STATUS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AtsSyncStatusRecord;
      return {
        ...parsed,
        newRolesToday: parsed.todayDate === today ? Number(parsed.newRolesToday || 0) : 0,
        todayDate: today,
      };
    }
  } catch {
    // ignore corrupt cache
  }

  if (deps.supabase) {
    try {
      const { data } = await deps.supabase
        .from('sync_status')
        .select('*')
        .eq('key', 'direct_career_boards')
        .maybeSingle();
      if (data) {
        const rec: AtsSyncStatusRecord = {
          key: 'direct_career_boards',
          lastSyncedAt: data.last_synced_at || null,
          nextSyncAt: data.next_sync_at || estimateNextSyncIso(data.cron_pattern || DEFAULT_ATS_SYNC_CRON),
          cronPattern: data.cron_pattern || DEFAULT_ATS_SYNC_CRON,
          lastSyncStats: data.last_sync_stats || { scanned: 0, added: 0, updated: 0, skipped: 0 },
          newRolesToday: data.today_date === today ? Number(data.new_roles_today || 0) : 0,
          todayDate: today,
          running: false,
        };
        await deps.redis.set(ATS_SYNC_STATUS_KEY, JSON.stringify(rec)).catch(() => {});
        return rec;
      }
    } catch {
      // table may not exist yet
    }
  }

  return {
    key: 'direct_career_boards',
    lastSyncedAt: null,
    nextSyncAt: estimateNextSyncIso(DEFAULT_ATS_SYNC_CRON),
    cronPattern: DEFAULT_ATS_SYNC_CRON,
    lastSyncStats: { scanned: 0, added: 0, updated: 0, skipped: 0 },
    newRolesToday: 0,
    todayDate: today,
    running: false,
  };
}

export async function recordAtsSyncStatus(
  deps: { redis: Redis; supabase?: SupabaseClient | null },
  stats: AtsSyncStats,
  opts: { running?: boolean } = {}
): Promise<AtsSyncStatusRecord> {
  const prev = await getAtsSyncStatus(deps);
  const nowIso = new Date().toISOString();
  const today = todayKey();
  const newRolesToday =
    (prev.todayDate === today ? prev.newRolesToday : 0) + Math.max(0, stats.added);

  const rec: AtsSyncStatusRecord = {
    key: 'direct_career_boards',
    lastSyncedAt: opts.running ? prev.lastSyncedAt : nowIso,
    nextSyncAt: estimateNextSyncIso(DEFAULT_ATS_SYNC_CRON),
    cronPattern: DEFAULT_ATS_SYNC_CRON,
    lastSyncStats: stats,
    newRolesToday,
    todayDate: today,
    running: Boolean(opts.running),
  };

  await deps.redis.set(ATS_SYNC_STATUS_KEY, JSON.stringify(rec)).catch(() => {});

  if (deps.supabase && !opts.running) {
    await deps.supabase
      .from('sync_status')
      .upsert(
        {
          key: rec.key,
          last_synced_at: rec.lastSyncedAt,
          next_sync_at: rec.nextSyncAt,
          cron_pattern: rec.cronPattern,
          last_sync_stats: rec.lastSyncStats,
          new_roles_today: rec.newRolesToday,
          today_date: rec.todayDate,
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      )
      .then(() => {}, () => {});
  }

  return rec;
}

export function extractSyncStatsFromPoll(result: AtsPollRunResult): AtsSyncStats {
  const scanned = result.boards.reduce((acc, b) => acc + b.fetchedTotal, 0);
  const added = result.boards.reduce((acc, b) => acc + b.newlyAdded, 0);
  const skipped = result.boards.reduce((acc, b) => acc + b.staleGhostRiskCount, 0);
  const updated = Math.max(0, result.totalActiveIndiaJobs - added);
  return { scanned, added, updated, skipped };
}

async function runDailyPriorityRefresh(deps: {
  redis: Redis;
  supabase?: SupabaseClient | null;
}): Promise<AtsSyncStats> {
  const raw = await deps.redis.get(ATS_ACTIVE_INDEX_KEY);
  const existing: NormalizedAtsJob[] = raw ? JSON.parse(raw) : [];
  const byKey = new Map<string, NormalizedAtsJob>();
  for (const j of existing) {
    byKey.set(j.dedupeKey || buildJobDedupeKey(j.company, j.title, j.location), j);
  }

  let scanned = 0;
  let added = 0;
  let updated = 0;

  for (const kw of HIGH_PRIORITY_DAILY_KEYWORDS) {
    try {
      const { jobs } = await searchLiveJobsByKeyword({
        keyword: kw,
        location: 'India',
        country: 'India',
        datePosted: 'week',
      });
      scanned += jobs.length;
      for (const j of jobs) {
        const dk = j.dedupeKey || buildJobDedupeKey(j.company, j.title, j.location);
        if (byKey.has(dk)) updated += 1;
        else added += 1;
        byKey.set(dk, j);
      }
    } catch {
      // continue next priority keyword
    }
  }

  // Retain STALE rows so UI Hide Stale (>35d) toggle controls visibility deterministically
  const merged = Array.from(byKey.values()).sort(
    (a, b) => (a.ageHours ?? a.ageDays * 24) - (b.ageHours ?? b.ageDays * 24)
  );

  await deps.redis.set(ATS_ACTIVE_INDEX_KEY, JSON.stringify(merged), 'EX', 60 * 60 * 24 * 7);
  return { scanned, added, updated, skipped: 0 };
}

/**
 * Starts the BullMQ repeatable cron worker inside `api-gateway`:
 * - Every 4 hours (`ATS_SYNC_CRON`): full throttled free-ATS board sync
 * - Every 24 hours (`ATS_DAILY_REFRESH_CRON`): high-priority India saved search refresh
 */
export async function startAtsSyncScheduler(deps: {
  redisUrl: string;
  redis: Redis;
  supabase?: SupabaseClient | null;
}): Promise<{ queue: Queue; worker: Worker }> {
  const connection = new Redis(deps.redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(ATS_SYNC_QUEUE_NAME, { connection });

  await queue.add(
    'ats-periodic-sync',
    { kind: 'periodic_4h' },
    {
      repeat: { pattern: DEFAULT_ATS_SYNC_CRON },
      jobId: 'ats-periodic-4h',
      removeOnComplete: 10,
      removeOnFail: 10,
    }
  );

  await queue.add(
    'ats-daily-priority-refresh',
    { kind: 'daily_24h' },
    {
      repeat: { pattern: DEFAULT_ATS_DAILY_CRON },
      jobId: 'ats-daily-24h',
      removeOnComplete: 5,
      removeOnFail: 5,
    }
  );

  const worker = new Worker(
    ATS_SYNC_QUEUE_NAME,
    async (job) => {
      const kind = String(job.data?.kind || 'periodic_4h');
      if (kind === 'daily_24h') {
        const stats = await runDailyPriorityRefresh({ redis: deps.redis, supabase: deps.supabase });
        await recordAtsSyncStatus({ redis: deps.redis, supabase: deps.supabase }, stats);
        console.log(JSON.stringify({ event: 'ats_daily_priority_sync_ok', ...stats }));
        return stats;
      }

      // 2-hour throttled full board sync (concurrency: 3 to respect 429 rate limits)
      const result = await runAtsPollerOnce({
        supabase: deps.supabase,
        redis: deps.redis,
        concurrency: 3,
      });
      const stats = extractSyncStatsFromPoll(result);
      await recordAtsSyncStatus({ redis: deps.redis, supabase: deps.supabase }, stats);
      // Run modular Enterprise Career Portal ingestors (Phenom People, etc.) under own Redis lock
      await runEnterprisePortalsSync({ redis: deps.redis }).catch((err) => {
        console.warn(
          JSON.stringify({
            event: 'enterprise_portals_sync_warn',
            errorClass: err instanceof Error ? err.name : 'Error',
          })
        );
      });
      console.log(JSON.stringify({ event: 'ats_cron_sync_ok', ...stats }));
      return stats;
    },
    { connection, concurrency: 1 }
  );

  worker.on('failed', (job, err) => {
    console.warn(`[atsSyncScheduler] Job ${job?.name} failed:`, err?.message || err);
  });

  // Seed initial sync_status if never synced yet so UI immediately shows schedule
  const current = await getAtsSyncStatus({ redis: deps.redis, supabase: deps.supabase });
  if (!current.lastSyncedAt) {
    const raw = await deps.redis.get(ATS_ACTIVE_INDEX_KEY);
    const count = raw ? (JSON.parse(raw) as unknown[]).length : 0;
    if (count > 0) {
      await recordAtsSyncStatus(
        { redis: deps.redis, supabase: deps.supabase },
        { scanned: count, added: 0, updated: count, skipped: 0 }
      );
    }
  }

  console.log(
    `[atsSyncScheduler] Scheduled Direct Career Boards auto-sync (${DEFAULT_ATS_SYNC_CRON}) & daily priority refresh (${DEFAULT_ATS_DAILY_CRON})`
  );

  return { queue, worker };
}
