import { Worker } from 'bullmq';
import { CandidateRow, createRedisClient, createSupabaseAdmin, loadEnv } from '@autoshortlist/shared-core';
import { closeSharedBrowser, openIsolatedLaneContext } from './lanePool';
import { runSessionSeeding } from './sessionSeeding';
import { decryptCandidateState, runNaukriCandidateLane } from './naukriRunner';
import { NaukriSetupJob, runNaukriSetup, syncNaukriProfile } from './naukriSetupRunner';

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);

  const worker = new Worker(
    'worker-naukri',
    async (job) => {
      const { candidateId } = job.data as { candidateId: string };
      const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
      if (error || !data) return { skipped: true };

      const candidate = data as CandidateRow;
      if (job.name === 'setup-naukri') {
        const context = await openIsolatedLaneContext(env, `setup_${job.id}`, undefined);
        return runNaukriSetup(env, supabase, redis, context, candidate, job.data as NaukriSetupJob);
      }

      const stateJson = await decryptCandidateState(supabase, candidate, env.DB_ENCRYPTION_SECRET);
      const context = await openIsolatedLaneContext(env, String(job.id), stateJson);

      if (job.name === 'profile-sync') {
        try {
          const page = await context.newPage();
          await syncNaukriProfile(page, candidate, '');
          return { ok: true, synced: 'naukri' };
        } finally {
          await context.close().catch(() => {});
        }
      }

      if (job.name === 'session-seed') {
        try {
          const page = await context.newPage();
          return await runSessionSeeding(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
        } finally {
          await context.close().catch(() => {});
        }
      }

      return runNaukriCandidateLane(env, supabase, context, candidate);
    },
    { connection: redis, concurrency: 4, lockDuration: 5400000 }
  );

  const shutdown = async () => {
    await worker.close();
    await closeSharedBrowser();
    await redis.quit();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  console.log('[worker-naukri] 4-lane worker online');
}

start().catch((err) => {
  console.error('[FATAL] worker-naukri failed:', err);
  process.exit(1);
});
