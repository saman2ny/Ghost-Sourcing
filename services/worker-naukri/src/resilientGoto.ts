import type { BrowserContext, Page } from 'playwright';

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

const RETRYABLE_RE = /<unknown error>|NS_ERROR|net::|Target closed|Timeout|crashed|context.*closed|browser.*closed|ECONNRESET|EPIPE/i;

function isRetryable(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return RETRYABLE_RE.test(msg);
}

function backoffMs(attempt: number): number {
  if (attempt <= 1) return 0;
  if (attempt === 2) return 2000;
  return 5000;
}

async function waitForBody(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.isClosed()) return false;
    const ok = await page.evaluate(() => {
      const body = document.body;
      const text = (body?.innerText || '').replace(/\s+/g, ' ').trim();
      return Boolean(body) && text.length > 0;
    }).catch(() => false);
    if (ok) return true;
    await page.waitForTimeout(250).catch(() => {});
  }
  return false;
}

async function looksCrashed(page: Page): Promise<boolean> {
  if (page.isClosed()) return true;
  const ctx = page.context();
  try {
    // playwright throws when browser/page connection is dead
    if (!ctx.browser()?.isConnected()) return true;
  } catch {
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
export async function resilientGoto(
  page: Page,
  url: string,
  opts: ResilientGotoOptions = {}
): Promise<Page> {
  let current = page;
  const totalAttempts = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    if (attempt > 1) {
      const delay = backoffMs(attempt);
      console.warn(`[resilientGoto] retry attempt=${attempt}/${totalAttempts} delayMs=${delay} url=${url} label=${opts.label || ''}`);
      if (delay) await new Promise((r) => setTimeout(r, delay));

      const crashed = await looksCrashed(current);
      if (crashed) {
        console.warn(`[resilientGoto] page/browser crashed before retry; recreating label=${opts.label || ''}`);
        try {
          if (opts.resetLaneBrowser) await opts.resetLaneBrowser();
        } catch (e) {
          console.warn('[resilientGoto] resetLaneBrowser failed:', e instanceof Error ? e.message : String(e));
        }
        if (opts.recreatePage) {
          current = await opts.recreatePage();
        } else {
          // Best-effort: create a fresh page from same context if possible.
          try {
            const ctx: BrowserContext = current.context();
            current = await ctx.newPage();
          } catch {
            // leave current as-is; next goto will throw and be handled
          }
        }
      } else if (opts.recreatePage && attempt === 3) {
        // final retry: prefer a clean page even if old one looks alive
        try { if (!current.isClosed()) await current.close().catch(() => {}); } catch {}
        try { current = await opts.recreatePage(); } catch {}
      }
    }

    const isFinal = attempt === totalAttempts;
    const waitUntil = isFinal ? 'commit' : (opts.waitUntil || 'domcontentloaded');
    const timeout = isFinal ? Math.max(15000, opts.timeout || 30000) : (opts.timeout || 30000);

    try {
      const resp = await current.goto(url, { waitUntil, timeout });
      if (isFinal) {
        await current.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
        const hasBody = await waitForBody(current, 10000);
        if (!hasBody) {
          const landed = !current.isClosed() && current.url() !== 'about:blank';
          if (!landed) throw new Error(`resilientGoto: body not ready after commit fallback url=${url}`);
        }
      } else {
        // SPA pages can settle before content paints; require a real body.
        const hasBody = await waitForBody(current, 8000);
        if (!hasBody) throw new Error(`resilientGoto: body not ready after ${waitUntil} url=${url}`);
      }
      if (resp && !resp.ok() && resp.status() >= 500) {
        throw new Error(`HTTP ${resp.status()} ${resp.statusText()} for ${url}`);
      }
      return current;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[resilientGoto] attempt=${attempt}/${totalAttempts} failed url=${url} waitUntil=${waitUntil} err=${msg}`);

      // Recover when Playwright reports nav error but the page actually landed.
      try {
        if (!current.isClosed()) {
          const landedUrl = current.url();
          const landed = landedUrl && landedUrl !== 'about:blank' && /naukri\.com/i.test(landedUrl);
          if (landed) {
            const hasBody = await waitForBody(current, isFinal ? 10000 : 5000);
            if (hasBody) {
              console.warn(`[resilientGoto] recovered after nav error using landed page url=${landedUrl}`);
              return current;
            }
          }
        }
      } catch {}

      const retryable = isRetryable(err) || /body not ready|<unknown error>/i.test(msg);
      if (attempt < totalAttempts && retryable) continue;
      if (attempt >= totalAttempts) break;
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || `resilientGoto failed: ${url}`));
}
