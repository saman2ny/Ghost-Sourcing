import { Browser, BrowserContext, Page } from 'playwright';
import { AppEnv } from '@autoshortlist/shared-core';
export declare function getSharedBrowser(enableProxies?: boolean): Promise<Browser>;
export declare function resetLaneBrowser(reason?: string): Promise<void>;
export declare function closeSharedBrowser(): Promise<void>;
export declare function pickStickyProxy(jobId: string, proxies: string[]): {
    server: string;
    username: string | undefined;
    password: string | undefined;
} | undefined;
export type LaneLease = {
    context: BrowserContext;
    page: Page;
    /** Recreate context+page (e.g. after crash). Restores storageState when provided. */
    recreate: (storageStateJson?: string | null) => Promise<Page>;
    /** Call on navigation/tab crash to force-restart browser. */
    resetBrowser: (reason?: string) => Promise<void>;
    close: () => Promise<void>;
};
/**
 * Creates a FRESH BrowserContext+Page for a single job. Never reuse across runs.
 * Verifies browser.isConnected() before issuing; relaunches if disconnected or stale.
 */
export declare function openIsolatedLaneContext(env: AppEnv, jobId: string, storageStateJson?: string | null): Promise<LaneLease>;
