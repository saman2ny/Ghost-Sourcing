export interface StealthLaunchOptions {
    region: 'IN' | 'GLOBAL';
    proxyUrl?: string;
    storageState?: Record<string, unknown> | string;
    headless?: boolean;
}
export interface StealthBrowserSession<TBrowser = any, TContext = any> {
    browser: TBrowser;
    context: TContext;
    close: () => Promise<void>;
}
export declare function parseProxyUrl(proxyUrl?: string): {
    server: string;
    username?: string;
    password?: string;
} | undefined;
/**
 * Launches an isolated Playwright Chromium browser + context with anti-detection init scripts
 * and region-matched locale, timezone, user-agent, and sticky residential proxy.
 */
export declare function launchStealthContext<TBrowser extends {
    newContext: (opts: any) => Promise<any>;
    close: () => Promise<void>;
}>(chromiumLauncher: {
    launch: (opts: any) => Promise<TBrowser>;
}, options: StealthLaunchOptions): Promise<StealthBrowserSession<TBrowser, Awaited<ReturnType<TBrowser['newContext']>>>>;
/**
 * Navigates to `url`; if Chromium hits ERR_HTTP2_PROTOCOL_ERROR or ERR_CONNECTION_RESET,
 * closes the Chromium context and retries on Firefox (NSS TLS) with identical region/proxy/state.
 */
export declare function navigateWithTlsFallback<TPage extends {
    goto: (url: string, opts?: any) => Promise<any>;
    waitForTimeout: (ms: number) => Promise<void>;
    context: () => any;
}>(options: {
    page: TPage;
    url: string;
    gotoOptions?: {
        waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | 'commit';
        timeout?: number;
    };
    firefoxLauncher?: {
        launch: (opts: any) => Promise<any>;
    };
    stealthOptions: StealthLaunchOptions;
}): Promise<{
    page: TPage;
    context: any;
    usedFirefox: boolean;
    closeFallback?: () => Promise<void>;
}>;
