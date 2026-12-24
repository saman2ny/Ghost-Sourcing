"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSharedBrowser = getSharedBrowser;
exports.resetLaneBrowser = resetLaneBrowser;
exports.closeSharedBrowser = closeSharedBrowser;
exports.pickStickyProxy = pickStickyProxy;
exports.openIsolatedLaneContext = openIsolatedLaneContext;
const crypto_1 = __importDefault(require("crypto"));
const playwright_1 = require("playwright");
let browserPromise = null;
let browserRuns = 0;
let browserSerial = 0;
const MAX_BROWSER_RUNS = 10;
function proxiesEnabled(env) {
    return process.env.ENABLE_PROXIES === 'true' && env.LANE_PROXIES.length > 0;
}
async function launchBrowser(enableProxies) {
    browserSerial += 1;
    const serial = browserSerial;
    console.log(`[lanePool] launching firefox browser serial=${serial} proxies=${enableProxies}`);
    const b = await playwright_1.firefox.launch({
        headless: true,
        ...(enableProxies ? { proxy: { server: 'http://per-context' } } : {}),
    });
    b.on('disconnected', () => {
        console.warn(`[lanePool] firefox disconnected serial=${serial}`);
        // Force next acquire to relaunch.
        if (browserPromise) {
            browserPromise.catch(() => { });
            browserPromise = null;
        }
    });
    browserRuns = 0;
    return b;
}
async function getSharedBrowser(enableProxies = false) {
    if (browserPromise) {
        const b = await browserPromise.catch(() => null);
        if (b && b.isConnected()) {
            if (browserRuns >= MAX_BROWSER_RUNS) {
                console.warn(`[lanePool] recycling firefox after ${browserRuns} runs`);
                await resetLaneBrowser('max_runs_reached');
            }
            else {
                return b;
            }
        }
        else {
            browserPromise = null;
        }
    }
    if (!browserPromise)
        browserPromise = launchBrowser(enableProxies);
    return browserPromise;
}
async function resetLaneBrowser(reason = 'manual') {
    const prev = browserPromise;
    browserPromise = null;
    browserRuns = 0;
    if (prev) {
        try {
            const b = await prev.catch(() => null);
            if (b) {
                console.warn(`[lanePool] closing firefox browser reason=${reason}`);
                await b.close().catch(() => { });
            }
        }
        catch { }
    }
}
async function closeSharedBrowser() {
    await resetLaneBrowser('shutdown');
}
function pickStickyProxy(jobId, proxies) {
    if (!proxies.length)
        return undefined;
    const digest = crypto_1.default.createHash('sha256').update(jobId).digest();
    const proxyUrl = proxies[digest.readUInt32BE(0) % proxies.length];
    try {
        const parsed = new URL(proxyUrl);
        return {
            server: `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`,
            username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
            password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
        };
    }
    catch {
        return undefined;
    }
}
/**
 * Creates a FRESH BrowserContext+Page for a single job. Never reuse across runs.
 * Verifies browser.isConnected() before issuing; relaunches if disconnected or stale.
 */
async function openIsolatedLaneContext(env, jobId, storageStateJson) {
    let storageState;
    if (storageStateJson) {
        try {
            storageState = JSON.parse(storageStateJson);
        }
        catch {
            storageState = undefined;
        }
    }
    const enableProxies = proxiesEnabled(env);
    const make = async () => {
        const browser = await getSharedBrowser(enableProxies);
        if (!browser.isConnected()) {
            await resetLaneBrowser('disconnected_before_issue');
        }
        const b2 = await getSharedBrowser(enableProxies);
        const context = await b2.newContext({
            storageState,
            ...(enableProxies ? { proxy: pickStickyProxy(jobId, env.LANE_PROXIES) } : {}),
            viewport: { width: 1366, height: 820 },
        });
        const page = await context.newPage();
        return { context, page };
    };
    let { context, page } = await make();
    browserRuns += 1;
    const lease = {
        context,
        page,
        recreate: async (nextStorageStateJson) => {
            if (nextStorageStateJson) {
                try {
                    storageState = JSON.parse(nextStorageStateJson);
                }
                catch { /* keep previous */ }
            }
            try {
                if (!page.isClosed())
                    await page.close().catch(() => { });
            }
            catch { }
            try {
                await context.close().catch(() => { });
            }
            catch { }
            const made = await make();
            context = made.context;
            page = made.page;
            lease.context = context;
            lease.page = page;
            return page;
        },
        resetBrowser: async (reason = 'nav_crash') => {
            await resetLaneBrowser(reason);
        },
        close: async () => {
            try {
                if (!page.isClosed())
                    await page.close().catch(() => { });
            }
            catch { }
            try {
                await context.close().catch(() => { });
            }
            catch { }
        },
    };
    return lease;
}
//# sourceMappingURL=lanePool.js.map