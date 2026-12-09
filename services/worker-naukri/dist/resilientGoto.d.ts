import type { Page } from 'playwright';
export type ResilientGotoOptions = {
    waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | 'commit';
    timeout?: number;
    /** Called when browser/page is likely crashed and a lane reset is needed (attempt 2+). */
    resetLaneBrowser?: () => Promise<void>;
    /** Called to recreate context+page after reset/crash. Must return the new page. */
    recreatePage?: () => Promise<Page>;
    /** Optional label for logs */
    label?: string;
};
/**
 * Resilient navigation for Naukri (Firefox/Akamai friendly).
 * - Retries up to 3 times on transient/crash errors.
 * - Recreates page (and optionally resets browser lane) on attempt 2+ when crashed.
 * - Final attempt falls back to waitUntil:'commit' + waits for document.body.
 */
export declare function resilientGoto(page: Page, url: string, opts?: ResilientGotoOptions): Promise<Page>;
