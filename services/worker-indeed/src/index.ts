import { Worker } from 'bullmq';
import { chromium } from 'playwright';
import { CandidateRow, createRedisClient, createSupabaseAdmin, decryptVaultText, launchStealthContext, loadEnv } from '@autoshortlist/shared-core';
import { runIndeedCandidateLane } from './indeedRunner';
import { IndeedSetupJob, runIndeedSetup, syncIndeedProfile } from './indeedSetupRunner';

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);

  const worker = new Worker(
    'worker-indeed',
    async (job) => {
      const { candidateId } = job.data as { candidateId: string };
      const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
      if (error || !data) return { skipped: true };

      const candidate = data as CandidateRow;
      if (job.name === 'setup-indeed') {
        const stealth = await launchStealthContext(chromium, {
          region: 'IN',
          proxyUrl: env.PROXY_IN_URL || undefined,
          headless: env.HEADLESS_BROWSER,
        });
        try {
          return await runIndeedSetup(env, supabase, redis, stealth.context, candidate, job.data as IndeedSetupJob);
        } finally {
          await stealth.close();
        }
      }

      const rawCipher = candidate.encrypted_indeed_storage_state || candidate.encrypted_storage_state;
      const stateJson = rawCipher
        ? await decryptVaultText(supabase, rawCipher, env.DB_ENCRYPTION_SECRET).catch(() => null)
        : null;
      const stealth = await launchStealthContext(chromium, {
        region: 'IN',
        proxyUrl: env.PROXY_IN_URL || undefined,
        storageState: stateJson || undefined,
        headless: env.HEADLESS_BROWSER,
      });

      if (job.name === 'profile-sync') {
        try {
          const page = await stealth.context.newPage();
          await syncIndeedProfile(page, candidate, '');
          return { ok: true, synced: 'indeed' };
        } finally {
          await stealth.close();
        }
      }

      try {
        return await runIndeedCandidateLane(supabase, stealth.context, candidate, job);
      } finally {
        await stealth.close();
      }
    },
    { connection: redis, concurrency: 4, lockDuration: 5400000 }
  );

  const shutdown = async () => {
    await worker.close();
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
