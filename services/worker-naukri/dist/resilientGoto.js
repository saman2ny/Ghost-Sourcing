"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resilientGoto = resilientGoto;
const RETRYABLE_RE = /<unknown error>|NS_ERROR|net::|Target closed|Timeout|crashed|context.*closed|browser.*closed|ECONNRESET|EPIPE/i;
function isRetryable(err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return RETRYABLE_RE.test(msg);
}
function backoffMs(attempt) {
    if (attempt <= 1)
        return 0;
    if (attempt === 2)
        return 2000;
    return 5000;
}
async function waitForBody(page, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (page.isClosed())
            return false;
        const ok = await page.evaluate(() => {
            const body = document.body;
            const text = (body?.innerText || '').replace(/\s+/g, ' ').trim();
            return Boolean(body) && text.length > 0;
        }).catch(() => false);
        if (ok)
            return true;
        await page.waitForTimeout(250).catch(() => { });
    }
    return false;
}
async function looksCrashed(page) {
    if (page.isClosed())
        return true;
    const ctx = page.context();
    try {
        // playwright throws when browser/page connection is dead
        if (!ctx.browser()?.isConnected())
            return true;
    }
    catch {
        return true;
    }
    // quick probe
    const alive = await page.evaluate(() => 1 + 1).then((v) => v === 2).catch(() => false);
    return !alive;
}
/**
 * Resilient navigation for Naukri (Firefox/Akamai friendly).
 * - Retries up to 3 times on transient/crash errors.
 * - Recreates page (and optionally resets browser lane) on attempt 2+ when crashed.
 * - Final attempt falls back to waitUntil:'commit' + waits for document.body.
 */
async function resilientGoto(page, url, opts = {}) {
    let current = page;
    const totalAttempts = 3;
    let lastErr;
    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
        if (attempt > 1) {
            const delay = backoffMs(attempt);
            console.warn(`[resilientGoto] retry attempt=${attempt}/${totalAttempts} delayMs=${delay} url=${url} label=${opts.label || ''}`);
            if (delay)
                await new Promise((r) => setTimeout(r, delay));
            const crashed = await looksCrashed(current);
            if (crashed) {
                console.warn(`[resilientGoto] page/browser crashed before retry; recreating label=${opts.label || ''}`);
                try {
                    if (opts.resetLaneBrowser)
                        await opts.resetLaneBrowser();
                }
                catch (e) {
                    console.warn('[resilientGoto] resetLaneBrowser failed:', e instanceof Error ? e.message : String(e));
                }
                if (opts.recreatePage) {
                    current = await opts.recreatePage();
                }
                else {
                    // Best-effort: create a fresh page from same context if possible.
                    try {
                        const ctx = current.context();
                        current = await ctx.newPage();
                    }
                    catch {
                        // leave current as-is; next goto will throw and be handled
                    }
                }
            }
            else if (opts.recreatePage && attempt === 3) {
                // final retry: prefer a clean page even if old one looks alive
                try {
                    if (!current.isClosed())
                        await current.close().catch(() => { });
                }
                catch { }
                try {
                    current = await opts.recreatePage();
                }
                catch { }
            }
        }
        const isFinal = attempt === totalAttempts;
        const waitUntil = isFinal ? 'commit' : (opts.waitUntil || 'domcontentloaded');
        const timeout = isFinal ? Math.max(15000, opts.timeout || 30000) : (opts.timeout || 30000);
        try {
            const resp = await current.goto(url, { waitUntil, timeout });
            if (isFinal) {
                // wait for body to be present/rendered
                await current.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => { });
                const hasBody = await waitForBody(current, 10000);
                if (!hasBody) {
                    // one last nudge: if URL landed, accept it; otherwise throw to trigger outer error
                    const landed = !current.isClosed() && current.url() !== 'about:blank';
                    if (!landed)
                        throw new Error(`resilientGoto: body not ready after commit fallback url=${url}`);
                }
            }
            // Non-fatal: resp can be null for some navigations; URL check is enough.
            if (resp && !resp.ok() && resp.status() >= 500) {
                throw new Error(`HTTP ${resp.status()} ${resp.statusText()} for ${url}`);
            }
            return current;
        }
        catch (err) {
            lastErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(`[resilientGoto] attempt=${attempt}/${totalAttempts} failed url=${url} waitUntil=${waitUntil} err=${msg}`);
            if (attempt < totalAttempts && isRetryable(err)) {
                continue;
            }
            // For non-retryable errors, still try commit fallback once on final attempt path.
            if (!isRetryable(err) && attempt < totalAttempts) {
                // don't burn retries on deterministic errors
                throw err;
            }
            if (attempt >= totalAttempts)
                break;
        }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || `resilientGoto failed: ${url}`));
}
//# sourceMappingURL=resilientGoto.js.map