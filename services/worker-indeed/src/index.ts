import { Worker } from 'bullmq';
import { chromium } from 'playwright';
import { CandidateRow, createRedisClient, createSupabaseAdmin, decryptVaultText, loadEnv } from '@autoshortlist/shared-core';
import { runIndeedCandidateLane } from './indeedRunner';
import { IndeedSetupJob, runIndeedSetup, syncIndeedProfile } from './indeedSetupRunner';

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

  const worker = new Worker(
    'worker-indeed',
    async (job) => {
      const { candidateId } = job.data as { candidateId: string };
      const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
      if (error || !data) return { skipped: true };

      const candidate = data as CandidateRow;
      if (job.name === 'setup-indeed') {
        const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
        return runIndeedSetup(env, supabase, redis, context, candidate, job.data as IndeedSetupJob);
      }

      const rawCipher = candidate.encrypted_indeed_storage_state || candidate.encrypted_storage_state;
      const stateJson = rawCipher
        ? await decryptVaultText(supabase, rawCipher, env.DB_ENCRYPTION_SECRET).catch(() => null)
        : null;
      const storageState = stateJson ? JSON.parse(stateJson) : undefined;
      const context = await browser.newContext({ viewport: { width: 1366, height: 820 }, storageState });

      if (job.name === 'profile-sync') {
        try {
          const page = await context.newPage();
          await syncIndeedProfile(page, candidate, '');
          return { ok: true, synced: 'indeed' };
        } finally {
          await context.close().catch(() => {});
        }
      }

      return runIndeedCandidateLane(supabase, context, candidate);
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
  console.log('[worker-indeed] 4-lane worker online');
}

start().catch((err) => {
  console.error('[FATAL] worker-indeed failed:', err);
  process.exit(1);
});
