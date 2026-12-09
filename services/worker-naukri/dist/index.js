"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const crypto_1 = __importDefault(require("crypto"));
const bullmq_1 = require("bullmq");
const playwright_1 = require("playwright");
const shared_core_1 = require("@autoshortlist/shared-core");
const sessionSeeding_1 = require("./sessionSeeding");
const naukriRunner_1 = require("./naukriRunner");
const naukriSetupRunner_1 = require("./naukriSetupRunner");
const lanePool_1 = require("./lanePool");
function pickCandidateProxy(env, candidateId) {
    if (env.PROXY_IN_URL)
        return env.PROXY_IN_URL;
    if (!env.LANE_PROXIES.length)
        return undefined;
    const idx = crypto_1.default.createHash('sha256').update(candidateId).digest().readUInt32BE(0) % env.LANE_PROXIES.length;
    return env.LANE_PROXIES[idx];
}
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
        const proxyUrl = pickCandidateProxy(env, candidate.id);
        if (job.name === 'setup-naukri') {
            console.log(`[worker-naukri] job started jobId=${job.id || ''} name=${job.name} mode=${job.data.mode || ''} candidateId=${candidateId}`);
            const stealth = await (0, shared_core_1.launchStealthContext)(playwright_1.firefox, {
                region: 'IN',
                proxyUrl,
                headless: env.HEADLESS_BROWSER,
            });
            try {
                return await (0, naukriSetupRunner_1.runNaukriSetup)(env, supabase, redis, stealth.context, candidate, job.data);
            }
            finally {
                await stealth.close().catch(() => { });
            }
        }
        const stateJson = await (0, naukriRunner_1.decryptCandidateState)(supabase, candidate, env.DB_ENCRYPTION_SECRET).catch(() => null);
        // Fresh context per job (never reused). Browser is recycled by lanePool policy.
        const browser = await (0, lanePool_1.getSharedBrowser)();
        if (!browser.isConnected())
            await (0, lanePool_1.resetLaneBrowser)('disconnected_before_job');
        const stealth = await (0, shared_core_1.launchStealthContext)(playwright_1.firefox, {
            region: 'IN',
            proxyUrl,
            storageState: stateJson || undefined,
            headless: env.HEADLESS_BROWSER,
        });
        if (job.name === 'profile-sync') {
            try {
                const page = await stealth.context.newPage();
                await (0, naukriSetupRunner_1.syncNaukriProfile)(page, candidate, '');
                return { ok: true, synced: 'naukri' };
            }
            finally {
                await stealth.close().catch(() => { });
            }
        }
        if (job.name === 'session-seed') {
            try {
                const page = await stealth.context.newPage();
                return await (0, sessionSeeding_1.runSessionSeeding)(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
            }
            finally {
                await stealth.close().catch(() => { });
            }
        }
        try {
            return await (0, naukriRunner_1.runNaukriCandidateLane)(env, supabase, stealth.context, candidate, job);
        }
        finally {
            await stealth.close().catch(() => { });
        }
    }, { connection: redis, concurrency: 4, lockDuration: 5400000 });
    const shutdown = async () => {
        await worker.close().catch(() => { });
        await (0, lanePool_1.closeSharedBrowser)().catch(() => { });
        await redis.quit().catch(() => { });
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