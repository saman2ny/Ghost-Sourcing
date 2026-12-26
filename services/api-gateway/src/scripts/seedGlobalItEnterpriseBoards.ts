/**
 * Append-only seeder & incremental sync for verified Tier-1 IT Services & Global
 * Enterprise boards (Workday + SmartRecruiters). Never wipes existing boards.
 */

import Redis from 'ioredis';
import { createClient } from '@supabase/supabase-js';
import { AtsBoardConfig } from '../config/atsBoards';
import { upsertAtsBoard } from '../services/atsRegistry';
import { loadMergedActiveJobs, runAtsPollerOnce } from '../workers/atsPoller';
import { runEnterprisePortalsSync } from '../workers/phenomIngestor';

const VERIFIED_IT_ENTERPRISE_BOARDS: AtsBoardConfig[] = [
  {
    company: 'DXC Technology',
    ats: 'workday',
    slug: 'dxctechnology.wd1.myworkdayjobs.com|dxctechnology|DXCJobs',
    industry: 'IT Services & Consulting',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Devoteam',
    ats: 'smartrecruiters',
    slug: 'Devoteam',
    industry: 'IT Services & Consulting',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Sutherland',
    ats: 'smartrecruiters',
    slug: 'Sutherland',
    industry: 'IT Services & Consulting',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Bosch',
    ats: 'smartrecruiters',
    slug: 'BoschGroup',
    industry: 'IT Services & Consulting',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Experian',
    ats: 'smartrecruiters',
    slug: 'Experian',
    industry: 'IT Services & Consulting',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Salesforce',
    ats: 'workday',
    slug: 'salesforce.wd12.myworkdayjobs.com|salesforce|External_Career_Site',
    industry: 'Product & Cloud SaaS',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Western Digital',
    ats: 'smartrecruiters',
    slug: 'WesternDigital',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Barclays',
    ats: 'workday',
    slug: 'barclays.wd3.myworkdayjobs.com|barclays|External_Career_Site_Barclays',
    industry: 'FinTech & Banking',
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

  for (const board of VERIFIED_IT_ENTERPRISE_BOARDS) {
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
  }

  const pollResult = await runAtsPollerOnce({
    boards: VERIFIED_IT_ENTERPRISE_BOARDS,
    supabase,
    redis,
    concurrency: 2,
    timeoutMs: 18_000,
    maxRetries: 2,
    preserveExistingBoards: true,
  });

  // Also run active Enterprise Portals (includes newly added Capgemini + HCLTech SuccessFactors)
  const portalResult = await runEnterprisePortalsSync({ redis });

  const merged = await loadMergedActiveJobs(redis);
  const itTotal = merged.filter((j) => j.industry === 'IT Services & Consulting').length;

  console.log('\n=== VERIFIED WORKDAY / SMARTRECRUITERS SYNC ===');
  for (const b of VERIFIED_IT_ENTERPRISE_BOARDS) {
    const s = pollResult.boards.find((x) => x.ats === b.ats && x.slug.toLowerCase() === b.slug.toLowerCase());
    console.log(`${b.company.padEnd(18)} | ${b.ats.padEnd(15)} | ok=${s?.ok ?? false} | fetched=${s?.fetchedTotal ?? 0} | india=${s?.indiaMatched ?? 0} | err=${s?.error || '-'}`);
  }
  console.log('\n=== ENTERPRISE PORTALS (CAPGEMINI / HCLTECH / EY / VIRTUSA) ===');
  console.log(JSON.stringify(portalResult, null, 2));
  console.log(`\nTOTAL MERGED JOBS: ${merged.length} | IT SERVICES & CONSULTING: ${itTotal}`);

  await redis.quit();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
