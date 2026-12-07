"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const bullmq_1 = require("bullmq");
const shared_core_1 = require("@autoshortlist/shared-core");
const lanePool_1 = require("./lanePool");
const sessionSeeding_1 = require("./sessionSeeding");
const naukriRunner_1 = require("./naukriRunner");
const naukriSetupRunner_1 = require("./naukriSetupRunner");
async function start() {
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const redis = (0, shared_core_1.createRedisClient)(env.REDIS_URL);
    const worker = new bullmq_1.Worker('worker-naukri', async (job) => {
        const { candidateId } = job.data;
        const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
        if (error || !data)
            return { skipped: true };
        const candidate = data;
        if (job.name === 'setup-naukri') {
            const context = await (0, lanePool_1.openIsolatedLaneContext)(env, `setup_${job.id}`, undefined);
            return (0, naukriSetupRunner_1.runNaukriSetup)(env, supabase, redis, context, candidate, job.data);
        }
        const stateJson = await (0, naukriRunner_1.decryptCandidateState)(supabase, candidate, env.DB_ENCRYPTION_SECRET);
        const context = await (0, lanePool_1.openIsolatedLaneContext)(env, String(job.id), stateJson);
        if (job.name === 'profile-sync') {
            try {
                const page = await context.newPage();
                await (0, naukriSetupRunner_1.syncNaukriProfile)(page, candidate, '');
                return { ok: true, synced: 'naukri' };
            }
            finally {
                await context.close().catch(() => { });
            }
        }
        if (job.name === 'session-seed') {
            try {
                const page = await context.newPage();
                return await (0, sessionSeeding_1.runSessionSeeding)(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
            }
            finally {
                await context.close().catch(() => { });
            }
        }
        return (0, naukriRunner_1.runNaukriCandidateLane)(env, supabase, context, candidate);
    }, { connection: redis, concurrency: 4, lockDuration: 5400000 });
    const shutdown = async () => {
        await worker.close();
        await (0, lanePool_1.closeSharedBrowser)();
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
//# sourceMappingURL=index.js.map