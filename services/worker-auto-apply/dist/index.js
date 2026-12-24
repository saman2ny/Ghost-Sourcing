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
const externalApplyWorker_1 = require("./externalApplyWorker");
const scheduler_1 = require("./scheduler");
const safetyStateMachine_1 = require("./safetyStateMachine");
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
    const externalApplyQueue = new bullmq_1.Queue('external-apply', { connection: redis });
    const naukriQueue = new bullmq_1.Queue('worker-naukri', { connection: redis });
    // Clear any stale per-candidate active locks left over from a prior container crash/restart.
    try {
        const staleLocks = await redis.keys('autoshortlist:active-lock:*:naukri');
        if (staleLocks.length > 0) {
            await redis.del(...staleLocks);
            console.log(`[worker-naukri] cleared ${staleLocks.length} stale active-lock key(s) on boot`);
        }
    }
    catch { }
    try {
        await (0, scheduler_1.registerNaukriSchedulers)({ naukri: naukriQueue });
        console.log('[worker-naukri] schedulers registered (Asia/Kolkata)');
    }
    catch (err) {
        console.warn('[worker-naukri] scheduler registration failed:', err instanceof Error ? err.message : String(err));
    }
    const worker = new bullmq_1.Worker('worker-naukri', async (job) => {
        // Scheduled fan-out: profile freshness boost across active connected candidates.
        if (job.name === 'naukri-profile-boost') {
            const { data: candidates } = await supabase
                .from('candidates')
                .select('*')
                .eq('naukri_status', 'ACTIVE')
                .eq('auto_apply_paused', false)
                .limit(500);
            const list = (candidates || []);
            let boosted = 0;
            let skipped = 0;
            for (const candidate of list) {
                const proxyUrl = pickCandidateProxy(env, candidate.id);
                const stealth = await (0, shared_core_1.launchStealthContext)(playwright_1.firefox, { region: 'IN', proxyUrl, headless: env.HEADLESS_BROWSER });
                try {
                    const res = await (0, naukriRunner_1.runProfileFreshnessBoost)(env, supabase, stealth.context, candidate);
                    if (res.boosted)
                        boosted += 1;
                    else
                        skipped += 1;
                }
                catch {
                    skipped += 1;
                }
                finally {
                    await stealth.close().catch(() => { });
                }
            }
            return { ok: true, boosted, skipped, total: list.length };
        }
        // Scheduled fan-out: paced apply windows (jittered per-candidate jobs).
        if (job.name === 'naukri-apply-window') {
            const windowQuota = Math.max(1, Math.floor(Number(job.data?.windowQuota ?? 15) || 15));
            const windowName = String(job.data?.window || 'window');
            const { data: candidates } = await supabase
                .from('candidates')
                .select('id, locked_full_name, institute_id')
                .eq('naukri_status', 'ACTIVE')
                .eq('auto_apply_paused', false)
                .limit(500);
            const list = (candidates || []);
            let enqueued = 0;
            for (const c of list) {
                const delay = (0, scheduler_1.jitterDelayMs)(90_000);
                await naukriQueue.add('apply-run', {
                    candidateId: c.id,
                    candidateName: c.locked_full_name || null,
                    tenantType: c.institute_id ? 'INSTITUTE' : 'INDIVIDUAL',
                    instituteId: c.institute_id || null,
                    module: 'naukri',
                    source: 'scheduler',
                    window: windowName,
                    windowQuota,
                }, {
                    delay,
                    removeOnComplete: { count: 200 },
                    removeOnFail: { count: 200 },
                });
                enqueued += 1;
            }
            return { ok: true, enqueued, window: windowName, windowQuota };
        }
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
                const setupRes = await (0, naukriSetupRunner_1.runNaukriSetup)(env, supabase, redis, stealth.context, candidate, job.data);
                if (setupRes && setupRes.ok && setupRes.status === 'ACTIVE') {
                    await (0, naukriRunner_1.fetchNaukriProfileFromLive)(redis, supabase, stealth.context, candidate).catch((e) => {
                        console.warn('[worker-naukri] post-setup live profile fetch skipped:', e instanceof Error ? e.message : String(e));
                    });
                }
                return setupRes;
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
        if (job.name === 'scout-counts') {
            try {
                const dataObj = (job.data || {});
                const kws = Array.isArray(dataObj.keywords) && dataObj.keywords.length
                    ? dataObj.keywords
                    : [...(candidate.target_roles || []), ...(candidate.approved_keywords || [])].slice(0, 20);
                return await (0, naukriRunner_1.runNaukriScoutCounts)(redis, stealth.context, candidate, kws, dataObj.location || candidate.current_location || 'India');
            }
            finally {
                await stealth.close().catch(() => { });
            }
        }
        if (job.name === 'fetch-profile') {
            try {
                return await (0, naukriRunner_1.fetchNaukriProfileFromLive)(redis, supabase, stealth.context, candidate);
            }
            finally {
                await stealth.close().catch(() => { });
            }
        }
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
        // Phase 1 Safety State Machine: immediately release BullMQ slot if candidate is paused
        // for CAPTCHA / OTP / RATE_LIMIT (prevents head-of-line blocking for other candidates).
        const pauseState = await (0, safetyStateMachine_1.getCandidatePauseState)(redis, 'naukri', candidate.id);
        if (pauseState?.paused) {
            console.log(`[worker-naukri] releasing slot immediately: candidate=${candidate.id} paused (${pauseState.reason || 'VERIFICATION'})`);
            await stealth.close().catch(() => { });
            return { skipped: true, status: 'PAUSED_FOR_VERIFICATION', pauseReason: pauseState.reason || 'CAPTCHA' };
        }
        // Strict per-candidate active lock: prevent overlapping parallel runs for the same candidate.
        const lockKey = `autoshortlist:active-lock:${candidate.id}:naukri`;
        const lockToken = `${job.id || 'job'}-${Date.now()}`;
        const acquired = await redis.set(lockKey, lockToken, 'EX', 1500, 'NX').catch(() => 'OK');
        if (!acquired) {
            console.log(`[worker-naukri] skipping overlapping apply-run jobId=${job.id || ''} candidateId=${candidate.id} (already active)`);
            await stealth.close().catch(() => { });
            return { skipped: true, reason: 'already_running_for_candidate' };
        }
        try {
            const res = await (0, naukriRunner_1.runNaukriCandidateLane)(env, supabase, stealth.context, candidate, job, externalApplyQueue, naukriQueue, redis);
            // If runner detected a CAPTCHA / OTP / SESSION_EXPIRED / 429 block, record state machine pause
            const failCode = String(res?.failCode || res?.stopReason || '').toUpperCase();
            if (failCode === 'CAPTCHA_BLOCK' || failCode === 'OTP_REQUIRED' || failCode === 'SESSION_EXPIRED') {
                const reason = failCode === 'CAPTCHA_BLOCK'
                    ? 'CAPTCHA'
                    : failCode === 'OTP_REQUIRED'
                        ? 'OTP'
                        : 'AUTH_EXPIRED';
                await (0, safetyStateMachine_1.pauseCandidateSession)(redis, supabase, {
                    candidateId: candidate.id,
                    tenantId: candidate.institute_id || null,
                    portal: 'naukri',
                    reason,
                });
            }
            return res;
        }
        catch (err) {
            const msg = String(err?.message || err || '').toLowerCase();
            // Phase 1: BullMQ manual rate limiting on HTTP 429 (returns job to wait without burning retries)
            if (err?.httpStatus === 429 || msg.includes('429') || msg.includes('too many requests') || msg.includes('rate limit')) {
                const backoffMs = Math.max(30_000, Number(process.env.NAUKRI_429_BACKOFF_MS || 120_000) || 120_000);
                await (0, safetyStateMachine_1.pauseCandidateSession)(redis, supabase, {
                    candidateId: candidate.id,
                    tenantId: candidate.institute_id || null,
                    portal: 'naukri',
                    reason: 'RATE_LIMIT',
                    status: 'COOLDOWN',
                    ttlSeconds: Math.ceil(backoffMs / 1000),
                });
                await worker.rateLimit(backoffMs);
                throw bullmq_1.Worker.RateLimitError();
            }
            throw err;
        }
        finally {
            await stealth.close().catch(() => { });
            const cur = await redis.get(lockKey).catch(() => null);
            if (cur === lockToken)
                await redis.del(lockKey).catch(() => { });
        }
    }, { connection: redis, concurrency: 4, lockDuration: 60000, lockRenewTime: 20000, stalledInterval: 30000, maxStalledCount: 5 });
    const externalWorker = new bullmq_1.Worker('external-apply', async (job) => {
        return await (0, externalApplyWorker_1.processExternalApplyJob)(env, supabase, job.data);
    }, { connection: redis, concurrency: 1, lockDuration: 900000 });
    const shutdown = async () => {
        await worker.close().catch(() => { });
        await externalWorker.close().catch(() => { });
        await (0, lanePool_1.closeSharedBrowser)().catch(() => { });
        await redis.quit().catch(() => { });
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
//# sourceMappingURL=index.js.map