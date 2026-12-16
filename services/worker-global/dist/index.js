"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const bullmq_1 = require("bullmq");
const shared_core_1 = require("@autoshortlist/shared-core");
const globalRunner_1 = require("./globalRunner");
async function start() {
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const redis = (0, shared_core_1.createRedisClient)(env.REDIS_URL);
    // Clear any stale per-candidate active locks left over from a prior container restart.
    try {
        const staleLocks = await redis.keys('autoshortlist:active-lock:*:global');
        if (staleLocks.length > 0) {
            await redis.del(...staleLocks);
            console.log(`[worker-global] cleared ${staleLocks.length} stale active-lock key(s) on boot`);
        }
    }
    catch { }
    const worker = new bullmq_1.Worker('worker-global', async (job) => {
        const { candidateId } = job.data;
        const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
        if (error || !data)
            return { skipped: true };
        const candidate = data;
        const lockKey = `autoshortlist:active-lock:${candidate.id}:global`;
        const lockToken = `${job.id || 'job'}-${Date.now()}`;
        const acquired = await redis.set(lockKey, lockToken, 'EX', 600, 'NX').catch(() => 'OK');
        if (!acquired) {
            console.log(`[worker-global] skipping overlapping global search for candidateId=${candidate.id}`);
            return { skipped: true, reason: 'already_running_for_candidate' };
        }
        try {
            return await (0, globalRunner_1.runGlobalCandidateLane)(env, supabase, redis, candidate);
        }
        finally {
            const cur = await redis.get(lockKey).catch(() => null);
            if (cur === lockToken)
                await redis.del(lockKey).catch(() => { });
        }
    }, { connection: redis, concurrency: 4, lockDuration: 60000, lockRenewTime: 20000, stalledInterval: 30000 });
    const shutdown = async () => {
        await worker.close().catch(() => { });
        await redis.quit().catch(() => { });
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
//# sourceMappingURL=index.js.map