import { Worker } from 'bullmq';
import { chromium } from 'playwright';
import { CandidateRow, createRedisClient, createSupabaseAdmin, loadEnv } from '@autoshortlist/shared-core';
import { runGlobalCandidateLane } from './globalRunner';

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

  const worker = new Worker(
    'worker-global',
    async (job) => {
      const { candidateId } = job.data as { candidateId: string };
      const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
      if (error || !data) return { skipped: true };

      const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
      return runGlobalCandidateLane(supabase, context, data as CandidateRow);
    },
    { connection: redis, concurrency: 4, lockDuration: 5400000 }
  );

  const shutdown = async () => {
    await worker.close();
    await browser.close();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  console.log('[worker-global] 4-lane worker online');
}

start().catch((err) => {
  console.error('[FATAL] worker-global failed:', err);
  process.exit(1);
});
