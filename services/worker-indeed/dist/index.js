"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const bullmq_1 = require("bullmq");
const playwright_1 = require("playwright");
const shared_core_1 = require("@autoshortlist/shared-core");
const indeedRunner_1 = require("./indeedRunner");
const indeedSetupRunner_1 = require("./indeedSetupRunner");
async function start() {
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const redis = (0, shared_core_1.createRedisClient)(env.REDIS_URL);
    const worker = new bullmq_1.Worker('worker-indeed', async (job) => {
        const { candidateId } = job.data;
        const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
        if (error || !data)
            return { skipped: true };
        const candidate = data;
        if (job.name === 'setup-indeed') {
            const stealth = await (0, shared_core_1.launchStealthContext)(playwright_1.chromium, {
                region: 'IN',
                proxyUrl: env.PROXY_IN_URL || undefined,
                headless: env.HEADLESS_BROWSER,
            });
            try {
                return await (0, indeedSetupRunner_1.runIndeedSetup)(env, supabase, redis, stealth.context, candidate, job.data);
            }
            finally {
                await stealth.close();
            }
        }
        const rawCipher = candidate.encrypted_indeed_storage_state || candidate.encrypted_storage_state;
        const stateJson = rawCipher
            ? await (0, shared_core_1.decryptVaultText)(supabase, rawCipher, env.DB_ENCRYPTION_SECRET).catch(() => null)
            : null;
        const stealth = await (0, shared_core_1.launchStealthContext)(playwright_1.chromium, {
            region: 'IN',
            proxyUrl: env.PROXY_IN_URL || undefined,
            storageState: stateJson || undefined,
            headless: env.HEADLESS_BROWSER,
        });
        if (job.name === 'profile-sync') {
            try {
                const page = await stealth.context.newPage();
                await (0, indeedSetupRunner_1.syncIndeedProfile)(page, candidate, '');
                return { ok: true, synced: 'indeed' };
            }
            finally {
                await stealth.close();
            }
        }
        try {
            return await (0, indeedRunner_1.runIndeedCandidateLane)(supabase, stealth.context, candidate, job);
        }
        finally {
            await stealth.close();
        }
    }, { connection: redis, concurrency: 4, lockDuration: 5400000 });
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
//# sourceMappingURL=index.js.map