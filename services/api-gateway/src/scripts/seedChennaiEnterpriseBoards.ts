/**
 * Append-only seeder & incremental sync for verified Chennai enterprise Oracle HCM
 * and Workday career boards. Never wipes existing boards or cached jobs.
 */

import Redis from 'ioredis';
import { createClient } from '@supabase/supabase-js';
import { AtsBoardConfig } from '../config/atsBoards';
import { buildBoardFeedUrl, listAtsBoards, upsertAtsBoard } from '../services/atsRegistry';
import { loadMergedActiveJobs, runAtsPollerOnce } from '../workers/atsPoller';

const CHENNAI_ENTERPRISE_BOARDS: AtsBoardConfig[] = [
  {
    company: 'Ford Business Solutions',
    ats: 'oraclehcm',
    slug: 'efds.fa.em5.oraclecloud.com|CX_1',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Caterpillar',
    ats: 'workday',
    slug: 'cat.wd5.myworkdayjobs.com|cat|CaterpillarCareers',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'AstraZeneca',
    ats: 'workday',
    slug: 'astrazeneca.wd3.myworkdayjobs.com|astrazeneca|Careers',
    industry: 'Healthcare & Life Sciences',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Maersk',
    ats: 'workday',
    slug: 'maersk.wd3.myworkdayjobs.com|maersk|Maersk_Careers',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Verizon',
    ats: 'workday',
    slug: 'verizon.wd12.myworkdayjobs.com|verizon|verizon-careers',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Pfizer',
    ats: 'workday',
    slug: 'pfizer.wd1.myworkdayjobs.com|pfizer|PfizerCareers',
    industry: 'Healthcare & Life Sciences',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
];

async function run(): Promise<void> {
  const redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
  const supabase =
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
      ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
      : null;

  const beforeBoards = await listAtsBoards({ supabase, redis });
  const beforeActiveCount = beforeBoards.filter((b) => b.enabled !== false).length;

  const appended: AtsBoardConfig[] = [];
  for (const board of CHENNAI_ENTERPRISE_BOARDS) {
    // Upsert append-only (never deletes existing boards); pace 350ms to avoid Workday burst 429s
    await new Promise((r) => setTimeout(r, 350));
    await upsertAtsBoard(
      { supabase, redis },
      {
        company: board.company,
        ats: board.ats,
        slug: board.slug,
        industry: board.industry,
        tier: board.tier,
        validate: false,
      }
    );
    appended.push(board);
  }

  // Incremental poll for ONLY the newly added enterprise boards, preserving all existing boards' jobs.
  const pollResult = await runAtsPollerOnce({
    boards: appended,
    supabase,
    redis,
    concurrency: 1,
    timeoutMs: 15_000,
    maxRetries: 2,
    preserveExistingBoards: true,
  });

  const afterBoards = await listAtsBoards({ supabase, redis });
  const afterActiveCount = afterBoards.filter((b) => b.enabled !== false).length;
  const merged = await loadMergedActiveJobs(redis);

  const sourceCounts = { oraclehcm: 0, workday: 0 };
  for (const j of merged) {
    if (j.source === 'oraclehcm') sourceCounts.oraclehcm += 1;
    if (j.source === 'workday') sourceCounts.workday += 1;
  }

  const rows = appended.map((b) => {
    const summary = pollResult.boards.find(
      (s) => s.ats === b.ats && s.slug.toLowerCase() === b.slug.toLowerCase()
    );
    const boardJobs = merged.filter(
      (j) => j.source === b.ats && j.boardSlug.toLowerCase() === b.slug.toLowerCase()
    );
    const chennaiJobs = boardJobs.filter((j) =>
      /chennai|tamil nadu/i.test(`${j.city || ''} ${j.location || ''}`)
    ).length;
    return {
      company: b.company,
      atsType: b.ats,
      endpoint: buildBoardFeedUrl(b.ats, b.slug),
      status: summary?.ok ? '200' : `skip (${summary?.error || 'error'})`,
      jobsAdded: summary?.indiaMatched ?? boardJobs.length,
      chennaiJobs,
    };
  });

  console.log(
    JSON.stringify(
      {
        beforeActiveBoards: beforeActiveCount,
        afterActiveBoards: afterActiveCount,
        totalMergedJobs: merged.length,
        sourceCounts,
        rows,
      },
      null,
      2
    )
  );

  await redis.quit();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
