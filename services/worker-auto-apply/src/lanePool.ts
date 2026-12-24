import crypto from 'crypto';
import { Browser, BrowserContext, Page, firefox } from 'playwright';
import { AppEnv } from '@autoshortlist/shared-core';

let browserPromise: Promise<Browser> | null = null;
let browserRuns = 0;
let browserSerial = 0;
const MAX_BROWSER_RUNS = 10;

function proxiesEnabled(env: AppEnv): boolean {
  return process.env.ENABLE_PROXIES === 'true' && env.LANE_PROXIES.length > 0;
}

async function launchBrowser(enableProxies: boolean): Promise<Browser> {
  browserSerial += 1;
  const serial = browserSerial;
  console.log(`[lanePool] launching firefox browser serial=${serial} proxies=${enableProxies}`);
  const b = await firefox.launch({
    headless: true,
    ...(enableProxies ? { proxy: { server: 'http://per-context' } } : {}),
  });
  b.on('disconnected', () => {
    console.warn(`[lanePool] firefox disconnected serial=${serial}`);
    // Force next acquire to relaunch.
    if (browserPromise) {
      browserPromise.catch(() => {});
      browserPromise = null;
    }
  });
  browserRuns = 0;
  return b;
}

export async function getSharedBrowser(enableProxies = false): Promise<Browser> {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b && b.isConnected()) {
      if (browserRuns >= MAX_BROWSER_RUNS) {
        console.warn(`[lanePool] recycling firefox after ${browserRuns} runs`);
        await resetLaneBrowser('max_runs_reached');
      } else {
        return b;
      }
    } else {
      browserPromise = null;
    }
  }
  if (!browserPromise) browserPromise = launchBrowser(enableProxies);
  return browserPromise;
}

export async function resetLaneBrowser(reason = 'manual'): Promise<void> {
  const prev = browserPromise;
  browserPromise = null;
  browserRuns = 0;
  if (prev) {
    try {
      const b = await prev.catch(() => null);
      if (b) {
        console.warn(`[lanePool] closing firefox browser reason=${reason}`);
        await b.close().catch(() => {});
      }
    } catch {}
  }
}

export async function closeSharedBrowser(): Promise<void> {
  await resetLaneBrowser('shutdown');
}

export function pickStickyProxy(jobId: string, proxies: string[]) {
  if (!proxies.length) return undefined;
  const digest = crypto.createHash('sha256').update(jobId).digest();
  const proxyUrl = proxies[digest.readUInt32BE(0) % proxies.length];
  try {
    const parsed = new URL(proxyUrl);
    return {
      server: `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`,
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    };
  } catch {
    return undefined;
  }
}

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
export async function openIsolatedLaneContext(
  env: AppEnv,
  jobId: string,
  storageStateJson?: string | null
): Promise<LaneLease> {
  let storageState: any;
  if (storageStateJson) {
    try { storageState = JSON.parse(storageStateJson); } catch { storageState = undefined; }
  }

  const enableProxies = proxiesEnabled(env);

  const make = async (): Promise<{ context: BrowserContext; page: Page }> => {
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

  const lease: LaneLease = {
    context,
    page,
    recreate: async (nextStorageStateJson?: string | null) => {
      if (nextStorageStateJson) {
        try { storageState = JSON.parse(nextStorageStateJson); } catch { /* keep previous */ }
      }
      try { if (!page.isClosed()) await page.close().catch(() => {}); } catch {}
      try { await context.close().catch(() => {}); } catch {}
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
      try { if (!page.isClosed()) await page.close().catch(() => {}); } catch {}
      try { await context.close().catch(() => {}); } catch {}
    },
  };

  return lease;
}