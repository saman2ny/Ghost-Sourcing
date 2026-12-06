import crypto from 'crypto';
import { Browser, BrowserContext, chromium } from 'playwright';
import { AppEnv } from '@autoshortlist/shared-core';

let browserPromise: Promise<Browser> | null = null;

export async function getSharedBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({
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

export async function closeSharedBrowser(): Promise<void> {
  if (browserPromise) {
    const b = await browserPromise;
    await b.close();
    browserPromise = null;
  }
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

export async function openIsolatedLaneContext(
  env: AppEnv,
  jobId: string,
  storageStateJson?: string | null
): Promise<BrowserContext> {
  const browser = await getSharedBrowser();
  let storageState;
  if (storageStateJson) {
    try {
      storageState = JSON.parse(storageStateJson);
    } catch {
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
