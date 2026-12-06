"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSharedBrowser = getSharedBrowser;
exports.closeSharedBrowser = closeSharedBrowser;
exports.pickStickyProxy = pickStickyProxy;
exports.openIsolatedLaneContext = openIsolatedLaneContext;
const crypto_1 = __importDefault(require("crypto"));
const playwright_1 = require("playwright");
let browserPromise = null;
async function getSharedBrowser() {
    if (!browserPromise) {
        browserPromise = playwright_1.chromium.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-blink-features=AutomationControlled',
            ],
        });
    }
    return browserPromise;
}
async function closeSharedBrowser() {
    if (browserPromise) {
        const b = await browserPromise;
        await b.close();
        browserPromise = null;
    }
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
async function openIsolatedLaneContext(env, jobId, storageStateJson) {
    const browser = await getSharedBrowser();
    let storageState;
    if (storageStateJson) {
        try {
            storageState = JSON.parse(storageStateJson);
        }
        catch {
            storageState = undefined;
        }
    }
    const context = await browser.newContext({
        storageState,
        proxy: pickStickyProxy(jobId, env.LANE_PROXIES),
        viewport: { width: 1366, height: 820 },
    });
    await context.route('**/*', (route) => {
        const url = route.request().url().toLowerCase();
        if (/\.(png|jpe?g|gif|webp|svg|mp4|woff2?)(\?|$)/i.test(url)) {
            return route.abort();
        }
        return route.continue();
    });
    return context;
}
//# sourceMappingURL=lanePool.js.map