import { Worker } from 'bullmq';
import { CandidateRow, createRedisClient, createSupabaseAdmin, loadEnv } from '@autoshortlist/shared-core';
import { runGlobalCandidateLane } from './globalRunner';

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);

  // Clear any stale per-candidate active locks left over from a prior container restart.
  try {
    const staleLocks = await redis.keys('autoshortlist:active-lock:*:global');
    if (staleLocks.length > 0) {
      await redis.del(...staleLocks);
      console.log(`[worker-global] cleared ${staleLocks.length} stale active-lock key(s) on boot`);
    }
  } catch {}

  const worker = new Worker(
    'worker-global',
    async (job) => {
      const { candidateId } = job.data as { candidateId: string };
      const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
      if (error || !data) return { skipped: true };

      const candidate = data as CandidateRow;
      const lockKey = `autoshortlist:active-lock:${candidate.id}:global`;
      const lockToken = `${job.id || 'job'}-${Date.now()}`;
      const acquired = await redis.set(lockKey, lockToken, 'EX', 600, 'NX').catch(() => 'OK');
      if (!acquired) {
        console.log(`[worker-global] skipping overlapping global search for candidateId=${candidate.id}`);
        return { skipped: true, reason: 'already_running_for_candidate' };
      }

      try {
        return await runGlobalCandidateLane(env, supabase, redis, candidate);
      } finally {
        const cur = await redis.get(lockKey).catch(() => null);
        if (cur === lockToken) await redis.del(lockKey).catch(() => {});
      }
    },
    { connection: redis, concurrency: 4, lockDuration: 60000, lockRenewTime: 20000, stalledInterval: 30000 }
  );

  const shutdown = async () => {
    await worker.close().catch(() => {});
    await redis.quit().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  console.log('[worker-global] MOAT multi-source AI global search worker online (4 lanes)');
}

start().catch((err) => {
  console.error('[FATAL] worker-global failed:', err);
  process.exit(1);
});
