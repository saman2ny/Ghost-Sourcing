"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const bullmq_1 = require("bullmq");
const playwright_1 = require("playwright");
const shared_core_1 = require("@autoshortlist/shared-core");
const indeedRunner_1 = require("./indeedRunner");
async function start() {
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const redis = (0, shared_core_1.createRedisClient)(env.REDIS_URL);
    const browser = await playwright_1.chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const worker = new bullmq_1.Worker('worker-indeed', async (job) => {
        const { candidateId } = job.data;
        const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
        if (error || !data)
            return { skipped: true };
        const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
        return (0, indeedRunner_1.runIndeedCandidateLane)(supabase, context, data);
    }, { connection: redis, concurrency: 4, lockDuration: 5400000 });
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
//# sourceMappingURL=index.js.map