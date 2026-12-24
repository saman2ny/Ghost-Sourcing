/**
 * ============================================================================
 * Seed Company Directory Loader — `storesignalhq/ats-job-boards` (`boards.csv`)
 * ============================================================================
 * Imports 31,000+ free public ATS company board tokens (`ats`, `slug`,
 * `company_name`, `board_url`, `api_url`, `open_jobs`) and prioritizes by
 * `ats` and `open_jobs` count so we sync fast without hitting rate limits.
 *
 * Usage:
 *   node services/api-gateway/dist/scripts/seedAtsDirectory.js \
 *     --ats=greenhouse,lever,ashby,workable,smartrecruiters,recruitee,personio,teamtailor,pinpoint,breezy,bamboohr,rippling \
 *     --min-jobs=5 --limit=200
 *
 * Optional flags:
 *   --url=<csv_url>     (defaults to storesignalhq/ats-job-boards main/boards.csv)
 *   --file=<local.csv>  (read from local CSV file instead of GitHub)
 *   --dry-run           (preview top prioritized boards without writing to Redis/DB)
 * ============================================================================
 */

import fs from 'fs';
import Redis from 'ioredis';
import { createSupabaseAdmin, loadEnv } from '@autoshortlist/shared-core';
import { AtsBoardConfig, AtsProvider } from '../config/atsBoards';
import { listAtsBoards } from '../services/atsRegistry';

const DEFAULT_CSV_URL =
  'https://raw.githubusercontent.com/storesignalhq/ats-job-boards/main/boards.csv';

const SUPPORTED_SEED_ATS = new Set<AtsProvider>([
  'greenhouse',
  'lever',
  'ashby',
  'workable',
  'smartrecruiters',
  'recruitee',
  'personio',
  'teamtailor',
  'pinpoint',
  'breezy',
  'bamboohr',
  'rippling',
]);

export interface ParsedSeedBoard extends AtsBoardConfig {
  openJobs: number;
  boardUrl?: string;
  apiUrl?: string;
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

export function parseBoardsCsv(
  csvText: string,
  opts: { allowedAts?: Set<AtsProvider>; minJobs?: number; limit?: number } = {}
): ParsedSeedBoard[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));
  const idxOf = (...names: string[]) => headers.findIndex((h) => names.includes(h));

  const iAts = idxOf('ats', 'provider', 'platform');
  const iSlug = idxOf('slug', 'token', 'board_token', 'board_slug');
  const iCompany = idxOf('company_name', 'company', 'name');
  const iBoardUrl = idxOf('board_url', 'url', 'careers_url');
  const iApiUrl = idxOf('api_url', 'feed_url');
  const iOpenJobs = idxOf('open_jobs', 'job_count', 'jobs', 'active_jobs');

  if (iAts < 0 || iSlug < 0) {
    throw new Error(`Invalid boards.csv headers: expected ats and slug columns, got [${headers.join(', ')}]`);
  }

  const allowed = opts.allowedAts || SUPPORTED_SEED_ATS;
  const minJobs = opts.minJobs ?? 1;
  const dedup = new Map<string, ParsedSeedBoard>();

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const rawAts = String(cols[iAts] || '').trim().toLowerCase() as AtsProvider;
    const slug = String(cols[iSlug] || '').trim();
    if (!allowed.has(rawAts) || !slug) continue;

    const openJobs = iOpenJobs >= 0 ? Math.max(0, parseInt(cols[iOpenJobs] || '0', 10) || 0) : 1;
    if (openJobs < minJobs) continue;

    const company =
      (iCompany >= 0 ? String(cols[iCompany] || '').trim() : '') ||
      slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    const key = `${rawAts}:${slug.toLowerCase()}`;
    const existing = dedup.get(key);
    if (!existing || openJobs > existing.openJobs) {
      dedup.set(key, {
        ats: rawAts,
        slug,
        company,
        openJobs,
        boardUrl: iBoardUrl >= 0 ? cols[iBoardUrl] || undefined : undefined,
        apiUrl: iApiUrl >= 0 ? cols[iApiUrl] || undefined : undefined,
        industry: 'Mid-Market & Startups',
        tier: openJobs >= 150 ? 'Tier-2 (Growth / GCC)' : 'Tier-3 / SMB & Startups',
        enabled: true,
      });
    }
  }

  // Prioritize highest open_jobs while ensuring a balanced mix across all 12 ATS platforms
  const sorted = Array.from(dedup.values()).sort((a, b) => b.openJobs - a.openJobs);
  if (!opts.limit || opts.limit <= 0 || sorted.length <= opts.limit) return sorted;

  const byAts = new Map<AtsProvider, ParsedSeedBoard[]>();
  for (const b of sorted) {
    const arr = byAts.get(b.ats) || [];
    arr.push(b);
    byAts.set(b.ats, arr);
  }
  const perAtsQuota = Math.max(10, Math.ceil(opts.limit / Math.max(1, byAts.size)));
  const picked: ParsedSeedBoard[] = [];
  const pickedKeys = new Set<string>();

  for (const list of byAts.values()) {
    for (const b of list.slice(0, perAtsQuota)) {
      if (picked.length >= opts.limit) break;
      const k = `${b.ats}:${b.slug.toLowerCase()}`;
      if (!pickedKeys.has(k)) {
        pickedKeys.add(k);
        picked.push(b);
      }
    }
  }
  for (const b of sorted) {
    if (picked.length >= opts.limit) break;
    const k = `${b.ats}:${b.slug.toLowerCase()}`;
    if (!pickedKeys.has(k)) {
      pickedKeys.add(k);
      picked.push(b);
    }
  }
  return picked;
}

function parseCliArgs(argv: string[]) {
  const getFlag = (name: string): string | undefined => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : undefined;
  };
  const atsRaw = getFlag('ats');
  const allowedAts = atsRaw
    ? new Set(
        atsRaw
          .split(',')
          .map((s) => s.trim().toLowerCase() as AtsProvider)
          .filter((s) => SUPPORTED_SEED_ATS.has(s))
      )
    : SUPPORTED_SEED_ATS;
  return {
    url: getFlag('url') || DEFAULT_CSV_URL,
    file: getFlag('file'),
    allowedAts,
    minJobs: Number(getFlag('min-jobs') || '5'),
    limit: Number(getFlag('limit') || '200'),
    dryRun: argv.includes('--dry-run'),
  };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  let csvText = '';
  if (args.file) {
    csvText = fs.readFileSync(args.file, 'utf8');
  } else {
    console.log(`[seedAtsDirectory] Downloading ${args.url}...`);
    const res = await fetch(args.url, {
      headers: { 'User-Agent': 'AutoShortlist-Directory-Seeder/2.0' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch boards.csv: HTTP ${res.status} ${res.statusText}`);
    }
    csvText = await res.text();
  }

  const boards = parseBoardsCsv(csvText, {
    allowedAts: args.allowedAts,
    minJobs: args.minJobs,
    limit: args.limit,
  });

  const byAts: Record<string, number> = {};
  for (const b of boards) byAts[b.ats] = (byAts[b.ats] || 0) + 1;
  console.log(
    JSON.stringify({
      event: 'seed_directory_parsed',
      totalSelected: boards.length,
      minJobs: args.minJobs,
      byAts,
      top5: boards.slice(0, 5).map((b) => `${b.company} (${b.ats}/${b.slug}, ${b.openJobs} jobs)`),
    })
  );

  if (args.dryRun || boards.length === 0) return;

  let redis: Redis | null = null;
  if (process.env.REDIS_URL) {
    redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
    await redis.ping().catch(() => {
      redis = null;
    });
  }

  let supabase = null;
  try {
    supabase = createSupabaseAdmin(loadEnv());
  } catch {
    supabase = null;
  }

  try {
    const existing = await listAtsBoards({ supabase, redis });
    const existingKeys = new Set(existing.map((b) => `${b.ats}:${b.slug.toLowerCase()}`));
    const now = new Date().toISOString();
    const toAdd = boards.filter((b) => !existingKeys.has(`${b.ats}:${b.slug.toLowerCase()}`));

    if (supabase && toAdd.length > 0) {
      for (let i = 0; i < toAdd.length; i += 100) {
        const chunk = toAdd.slice(i, i + 100);
        await supabase
          .from('ats_boards')
          .upsert(
            chunk.map((b) => ({
              company: b.company,
              ats: b.ats,
              slug: b.slug,
              enabled: true,
              active_job_count: b.openJobs,
              updated_at: now,
            })),
            { onConflict: 'ats,slug' }
          )
          .then(() => {}, () => {});
      }
    }

    if (redis) {
      const merged = [
        ...existing,
        ...toAdd.map((b) => ({
          company: b.company,
          ats: b.ats,
          slug: b.slug,
          industry: b.industry,
          tier: b.tier,
          openJobs: b.openJobs,
          boardUrl: b.boardUrl,
          apiUrl: b.apiUrl,
          enabled: true,
          lastSuccessAt: null,
          consecutiveFailures: 0,
          consecutive404s: 0,
          activeJobCount: b.openJobs,
          lastError: null,
          updatedAt: now,
        })),
      ];
      await redis.set('autoshortlist:ats_board_registry', JSON.stringify(merged));
    }

    console.log(
      JSON.stringify({
        event: 'seed_directory_complete',
        existingCount: existing.length,
        newlyAdded: toAdd.length,
        totalRegistrySize: existing.length + toAdd.length,
      })
    );
  } finally {
    if (redis) await redis.quit().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[seedAtsDirectory] Fatal error:', err);
    process.exit(1);
  });
}
