import { Browser, BrowserContext } from 'playwright';
import { AppEnv } from '@autoshortlist/shared-core';
export declare function getSharedBrowser(): Promise<Browser>;
export declare function closeSharedBrowser(): Promise<void>;
export declare function pickStickyProxy(jobId: string, proxies: string[]): {
    server: string;
    username: string | undefined;
    password: string | undefined;
} | undefined;
export declare function openIsolatedLaneContext(env: AppEnv, jobId: string, storageStateJson?: string | null): Promise<BrowserContext>;
