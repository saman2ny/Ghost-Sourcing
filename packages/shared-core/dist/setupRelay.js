"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateSetupSession = updateSetupSession;
exports.requestHumanRelay = requestHumanRelay;
const ioredis_1 = __importDefault(require("ioredis"));
async function updateSetupSession(redis, sessionId, patch) {
    const key = `setup:session:${sessionId}`;
    const raw = await redis.get(key);
    const current = raw ? JSON.parse(raw) : { sessionId };
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    await redis.set(key, JSON.stringify(next), 'EX', 900);
}
/**
 * Publishes a live prompt to Redis Pub/Sub (`setup:<sessionId>:prompt`) and waits up to
 * 180 seconds for the human's answer on `setup:<sessionId>:answer`.
 */
async function requestHumanRelay(redisUrl, redis, supabase, sessionId, candidateId, mod, prompt, timeoutMs = 180000) {
    const statusCol = mod === 'naukri' ? 'naukri_status' : 'indeed_status';
    await supabase.from('candidates').update({ [statusCol]: 'OTP_RELAY_PENDING' }).eq('id', candidateId);
    const payload = {
        ...prompt,
        expiresInSec: Math.floor(timeoutMs / 1000),
        requestedAt: new Date().toISOString(),
    };
    await updateSetupSession(redis, sessionId, {
        status: 'OTP_RELAY_PENDING',
        prompt: payload,
    });
    await redis.publish(`setup:${sessionId}:prompt`, JSON.stringify(payload));
    console.log(`[setup-relay] published prompt session=${sessionId} module=${mod} channel=setup:${sessionId}:prompt type=${prompt.promptType}`);
    const sub = new ioredis_1.default(redisUrl, { maxRetriesPerRequest: null });
    const answerChannel = `setup:${sessionId}:answer`;
    try {
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new Error(`Human relay timed out after ${Math.floor(timeoutMs / 1000)}s (${prompt.label})`));
            }, timeoutMs);
            sub.subscribe(answerChannel).then(() => {
                console.log(`[setup-relay] subscribed session=${sessionId} channel=${answerChannel}`);
            }).catch((err) => {
                clearTimeout(timer);
                reject(err);
            });
            sub.on('message', (channel, message) => {
                if (channel !== answerChannel)
                    return;
                clearTimeout(timer);
                try {
                    const parsed = JSON.parse(message);
                    const value = String(parsed.value || '').trim();
                    console.log(`[setup-relay] received answer session=${sessionId} channel=${channel} len=${value.length}`);
                    resolve(value);
                }
                catch {
                    const value = String(message || '').trim();
                    console.log(`[setup-relay] received raw answer session=${sessionId} channel=${channel} len=${value.length}`);
                    resolve(value);
                }
            });
        });
    }
    finally {
        await sub.unsubscribe(answerChannel).catch(() => { });
        await sub.quit().catch(() => { });
        await supabase.from('candidates').update({ [statusCol]: 'SETUP_IN_PROGRESS' }).eq('id', candidateId);
    }
}
//# sourceMappingURL=setupRelay.js.map