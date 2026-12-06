import { Queue, Worker } from 'bullmq';
import { createRedisClient, createSupabaseAdmin, loadEnv } from '@autoshortlist/shared-core';
import { runPermissionGatedDispatch } from './dispatcher';

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);

  const dispatchQueue = new Queue('autoshortlist-dispatch', { connection: redis });
  const moduleQueues = {
    naukri: new Queue('worker-naukri', { connection: redis }),
    indeed: new Queue('worker-indeed', { connection: redis }),
    global: new Queue('worker-global', { connection: redis }),
  };

  await dispatchQueue.upsertJobScheduler(
    'daily-9am-ist-dispatch',
    { pattern: '0 9 * * *', tz: 'Asia/Kolkata' },
    { name: 'scheduled-dispatch', data: {} }
  );

  const worker = new Worker(
    'autoshortlist-dispatch',
    async () => runPermissionGatedDispatch(supabase, moduleQueues),
    { connection: redis, concurrency: 1 }
  );

  worker.on('failed', (job, err) => {
    console.error(`[dispatch-scheduler] Job ${job?.id} failed:`, err.message);
  });

  console.log('[dispatch-scheduler] Running (0 9 * * * Asia/Kolkata)');
}

start().catch((err) => {
  console.error('[FATAL] dispatch-scheduler failed:', err);
  process.exit(1);
});
