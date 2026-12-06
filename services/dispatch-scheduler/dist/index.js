"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const bullmq_1 = require("bullmq");
const shared_core_1 = require("@autoshortlist/shared-core");
const dispatcher_1 = require("./dispatcher");
async function start() {
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const redis = (0, shared_core_1.createRedisClient)(env.REDIS_URL);
    const dispatchQueue = new bullmq_1.Queue('autoshortlist-dispatch', { connection: redis });
    const moduleQueues = {
        naukri: new bullmq_1.Queue('worker-naukri', { connection: redis }),
        indeed: new bullmq_1.Queue('worker-indeed', { connection: redis }),
        global: new bullmq_1.Queue('worker-global', { connection: redis }),
    };
    await dispatchQueue.upsertJobScheduler('daily-9am-ist-dispatch', { pattern: '0 9 * * *', tz: 'Asia/Kolkata' }, { name: 'scheduled-dispatch', data: {} });
    const worker = new bullmq_1.Worker('autoshortlist-dispatch', async () => (0, dispatcher_1.runPermissionGatedDispatch)(supabase, moduleQueues), { connection: redis, concurrency: 1 });
    worker.on('failed', (job, err) => {
        console.error(`[dispatch-scheduler] Job ${job?.id} failed:`, err.message);
    });
    console.log('[dispatch-scheduler] Running (0 9 * * * Asia/Kolkata)');
}
start().catch((err) => {
    console.error('[FATAL] dispatch-scheduler failed:', err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map