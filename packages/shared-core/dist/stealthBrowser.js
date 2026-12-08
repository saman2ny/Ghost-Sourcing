"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseProxyUrl = parseProxyUrl;
exports.launchStealthContext = launchStealthContext;
exports.navigateWithTlsFallback = navigateWithTlsFallback;
const BLOCKED_ANALYTICS_HOSTS = [
    'googletagmanager.com',
    'doubleclick.net',
    'facebook.com',
    'hotjar.com',
    'google-analytics.com',
];
async function attachFastPageRouting(context) {
    if (typeof context.route !== 'function')
        return;
    await context.route('**/*', (route) => {
        const url = route.request().url().toLowerCase();
        if (url.includes('naukri.com') ||
            url.includes('static.naukimg.com') ||
            url.includes('indeed.com') ||
            url.includes('akam')) {
            return route.continue();
        }
        if (BLOCKED_ANALYTICS_HOSTS.some((h) => url.includes(h))) {
            return route.abort();
        }
        return route.continue();
    });
}
function parseProxyUrl(proxyUrl) {
    const raw = String(proxyUrl || '').trim();
    if (!raw)
        return undefined;
    try {
        const parsed = new URL(raw);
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
 * Launches an isolated Playwright browser + context with anti-detection init scripts
 * and region-matched locale, timezone, and sticky residential proxy.
 * Supports Chromium and Firefox launchers (Firefox preferred for Naukri in Docker).
 */
async function launchStealthContext(browserLauncher, options) {
    const isIndia = options.region === 'IN';
    const envProxy = isIndia ? process.env.PROXY_IN_URL : process.env.PROXY_GLOBAL_URL;
    const proxy = parseProxyUrl(options.proxyUrl || envProxy);
    const headless = options.headless ?? process.env.HEADLESS_BROWSER !== 'false';
    const chromiumArgs = [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--disable-dev-shm-usage',
    ];
    let browser;
    try {
        browser = await browserLauncher.launch({
            channel: 'chrome',
            headless,
            args: chromiumArgs,
        });
    }
    catch {
        try {
            browser = await browserLauncher.launch({
                headless,
                args: chromiumArgs,
            });
        }
        catch {
            browser = await browserLauncher.launch({
                headless,
            });
        }
    }
    let parsedState;
    if (typeof options.storageState === 'string' && options.storageState.trim()) {
        try {
            parsedState = JSON.parse(options.storageState);
        }
        catch {
            parsedState = undefined;
        }
    }
    else if (options.storageState && typeof options.storageState === 'object') {
        parsedState = options.storageState;
    }
    const locale = isIndia ? 'en-IN' : 'en-US';
    const timezoneId = isIndia ? 'Asia/Kolkata' : 'America/New_York';
    const languages = isIndia ? ['en-IN', 'en-US', 'en'] : ['en-US', 'en'];
    const context = await browser.newContext({
        viewport: { width: 1366, height: 820 },
        locale,
        timezoneId,
        proxy,
        storageState: parsedState,
    });
    await attachFastPageRouting(context);
    await context.addInitScript((langs) => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        Object.defineProperty(navigator, 'languages', { get: () => langs });
        Object.defineProperty(navigator, 'plugins', {
            get: () => [
                { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer' },
                { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai' },
                { name: 'Native Client', filename: 'internal-nacl-plugin' },
            ],
        });
        if (!window.chrome) {
            Object.defineProperty(window, 'chrome', {
                value: { runtime: {} },
                writable: true,
                configurable: true,
            });
        }
    }, languages);
    return {
        browser,
        context,
        close: async () => {
            await context.close().catch(() => { });
            await browser.close().catch(() => { });
        },
    };
}
/**
 * Navigates to `url`; if Chromium hits ERR_HTTP2_PROTOCOL_ERROR or ERR_CONNECTION_RESET,
 * closes the Chromium context and retries on Firefox (NSS TLS) with identical region/proxy/state.
 */
async function navigateWithTlsFallback(options) {
    const gotoOpts = {
        waitUntil: options.gotoOptions?.waitUntil || 'commit',
        timeout: options.gotoOptions?.timeout || 60000,
    };
    try {
        await options.page.goto(options.url, gotoOpts);
        return { page: options.page, context: options.page.context(), usedFirefox: false };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const shouldFallback = /ERR_EMPTY_RESPONSE|ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET|Timeout/i.test(msg);
        if (!shouldFallback)
            throw err;
        if (!options.firefoxLauncher) {
            await options.page.waitForTimeout(2000);
            await options.page.goto(options.url, gotoOpts);
            return { page: options.page, context: options.page.context(), usedFirefox: false };
        }
        const oldCtx = options.page.context();
        const oldBrowser = oldCtx?.browser?.();
        await oldCtx?.close?.().catch(() => { });
        await oldBrowser?.close?.().catch(() => { });
        const isIndia = options.stealthOptions.region === 'IN';
        const envProxy = isIndia ? process.env.PROXY_IN_URL : process.env.PROXY_GLOBAL_URL;
        const proxy = parseProxyUrl(options.stealthOptions.proxyUrl || envProxy);
        const headless = options.stealthOptions.headless ?? process.env.HEADLESS_BROWSER !== 'false';
        let parsedState;
        if (typeof options.stealthOptions.storageState === 'string' && options.stealthOptions.storageState.trim()) {
            try {
                parsedState = JSON.parse(options.stealthOptions.storageState);
            }
            catch {
                parsedState = undefined;
            }
        }
        else if (options.stealthOptions.storageState && typeof options.stealthOptions.storageState === 'object') {
            parsedState = options.stealthOptions.storageState;
        }
        const ffBrowser = await options.firefoxLauncher.launch({ headless });
        const ffContext = await ffBrowser.newContext({
            viewport: { width: 1366, height: 820 },
            locale: isIndia ? 'en-IN' : 'en-US',
            timezoneId: isIndia ? 'Asia/Kolkata' : 'America/New_York',
            proxy,
            storageState: parsedState,
        });
        await attachFastPageRouting(ffContext);
        const ffPage = (await ffContext.newPage());
        await ffPage.goto(options.url, gotoOpts);
        return {
            page: ffPage,
            context: ffContext,
            usedFirefox: true,
            closeFallback: async () => {
                await ffContext.close().catch(() => { });
                await ffBrowser.close().catch(() => { });
            },
        };
    }
}
//# sourceMappingURL=stealthBrowser.js.map