import crypto from 'crypto';
import { Queue, Worker } from 'bullmq';
import { firefox } from 'playwright';
import { CandidateRow, createRedisClient, createSupabaseAdmin, launchStealthContext, loadEnv } from '@autoshortlist/shared-core';
import { runSessionSeeding } from './sessionSeeding';
import { decryptCandidateState, runNaukriCandidateLane } from './naukriRunner';
import { NaukriSetupJob, runNaukriSetup, syncNaukriProfile } from './naukriSetupRunner';
import { closeSharedBrowser, getSharedBrowser, openIsolatedLaneContext, resetLaneBrowser } from './lanePool';
import { processExternalApplyJob } from './externalApplyWorker';

function pickCandidateProxy(env: ReturnType<typeof loadEnv>, candidateId: string): string | undefined {
  if (env.PROXY_IN_URL) return env.PROXY_IN_URL;
  if (!env.LANE_PROXIES.length) return undefined;
  const idx = crypto.createHash('sha256').update(candidateId).digest().readUInt32BE(0) % env.LANE_PROXIES.length;
  return env.LANE_PROXIES[idx];
}

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);
  const externalApplyQueue = new Queue('external-apply', { connection: redis });

  const worker = new Worker(
    'worker-naukri',
    async (job) => {
      const { candidateId } = job.data as { candidateId: string };
      const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
      if (error || !data) return { skipped: true };

      const candidate = data as CandidateRow;
      const proxyUrl = pickCandidateProxy(env, candidate.id);

      if (job.name === 'setup-naukri') {
        console.log(`[worker-naukri] job started jobId=${job.id || ''} name=${job.name} mode=${(job.data as { mode?: string }).mode || ''} candidateId=${candidateId}`);
        const stealth = await launchStealthContext(firefox, {
          region: 'IN',
          proxyUrl,
          headless: env.HEADLESS_BROWSER,
        });
        try {
          return await runNaukriSetup(env, supabase, redis, stealth.context, candidate, job.data as NaukriSetupJob);
        } finally {
          await stealth.close().catch(() => {});
        }
      }

      const stateJson = await decryptCandidateState(supabase, candidate, env.DB_ENCRYPTION_SECRET).catch(() => null);

      // Fresh context per job (never reused). Browser is recycled by lanePool policy.
      const browser = await getSharedBrowser();
      if (!browser.isConnected()) await resetLaneBrowser('disconnected_before_job');
      const stealth = await launchStealthContext(firefox, {
        region: 'IN',
        proxyUrl,
        storageState: stateJson || undefined,
        headless: env.HEADLESS_BROWSER,
      });

      if (job.name === 'profile-sync') {
        try {
          const page = await stealth.context.newPage();
          await syncNaukriProfile(page, candidate, '');
          return { ok: true, synced: 'naukri' };
        } finally {
          await stealth.close().catch(() => {});
        }
      }

      if (job.name === 'session-seed') {
        try {
          const page = await stealth.context.newPage();
          return await runSessionSeeding(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
        } finally {
          await stealth.close().catch(() => {});
        }
      }

      try {
        return await runNaukriCandidateLane(env, supabase, stealth.context, candidate, job, externalApplyQueue);
      } finally {
        await stealth.close().catch(() => {});
      }
    },
    { connection: redis, concurrency: 4, lockDuration: 5400000 }
  );

  const externalWorker = new Worker(
    'external-apply',
    async (job) => {
      return await processExternalApplyJob(env, supabase, job.data as any);
    },
    { connection: redis, concurrency: 1, lockDuration: 900000 }
  );

  const shutdown = async () => {
    await worker.close().catch(() => {});
    await externalWorker.close().catch(() => {});
    await closeSharedBrowser().catch(() => {});
    await redis.quit().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  console.log('[worker-naukri] 4-lane worker online (+ external-apply worker)');
}

start().catch((err) => {
  console.error('[FATAL] worker-naukri failed:', err);
  process.exit(1);
});
