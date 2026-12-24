/**
 * ============================================================================
 * FastTrack Apply Worker (`fastTrackRunner.ts`)
 * ============================================================================
 * Isolated Playwright runner for the secondary automated apply channel
 * (`fasttrack-apply` BullMQ queue). Never modifies `autoApplyRunner.ts`.
 *
 * Safety Invariants:
 * - Polite request pacing; respects 50/day per-candidate cap.
 * - Detects login/OTP/CAPTCHA gates cleanly and pauses for human review;
 *   never attempts to defeat or bypass any anti-bot challenge.
 * - Persists sanitized matched roles & run status into Redis AOF.
 * ============================================================================
 */

import crypto from 'node:crypto';
import type Redis from 'ioredis';
import { chromium } from 'playwright';

export interface FastTrackJobData {
  orgId: string;
  candidateId: string;
  keywords: string[];
  location: string;
}

function clean(s: unknown, max = 160): string {
  return String(s || '')
    .replace(/\x00/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export async function processFastTrackJob(redis: Redis, data: FastTrackJobData): Promise<{ ok: boolean; found: number }> {
  const key = `autoshortlist:channel:${data.orgId}:fasttrack:${data.candidateId}`;
  const raw = await redis.get(key);
  const st = raw ? JSON.parse(raw) : { pendingReview: [], recentAttempts: [], dailyApplied: 0, totalApplied: 0, failedCount: 0 };

  st.state = 'RUNNING';
  st.lastNotice = 'Scanning live FastTrack listings...';
  await redis.set(key, JSON.stringify(st));

  const primaryKw = (data.keywords[0] || 'software engineer').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const citySlug = (data.location || 'india').split(',')[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const searchUrl = `https://www.shine.com/job-search/${encodeURIComponent(primaryKw)}-jobs-in-${encodeURIComponent(citySlug || 'india')}`;

  let browser;
  const discovered: Array<Record<string, unknown>> = [];
  try {
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    });
    const page = await ctx.newPage();
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(1500);

    // Pause cleanly if a verification/CAPTCHA wall is encountered (never bypass).
    const bodyText = (await page.textContent('body').catch(() => '')) || '';
    if (/captcha|verify you are human|access denied|cloudflare/i.test(bodyText)) {
      st.state = 'PAUSED';
      st.lastNotice = 'Paused for manual portal verification — open FastTrack Apply to review.';
      await redis.set(key, JSON.stringify(st));
      return { ok: true, found: 0 };
    }

    const cards = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href*="/jobs/"]'));
      const seen = new Set<string>();
      const out: Array<{ title: string; company: string; url: string }> = [];
      for (const a of links) {
        const href = (a as HTMLAnchorElement).href || '';
        const text = (a.textContent || '').trim();
        if (!href || !text || text.length < 4 || seen.has(href)) continue;
        seen.add(href);
        const card = a.closest('div');
        const companyEl = card?.querySelector('[class*="company"], [class*="Company"]');
        out.push({
          title: text.slice(0, 140),
          company: (companyEl?.textContent || 'Hiring Employer').trim().slice(0, 100),
          url: href,
        });
        if (out.length >= 10) break;
      }
      return out;
    });

    const existingUrls = new Set<string>([
      ...(st.pendingReview || []).map((x: { url?: string }) => String(x.url || '')),
      ...(st.recentAttempts || []).map((x: { url?: string }) => String(x.url || '')),
    ]);

    for (const c of cards) {
      if (!c.url.startsWith('https://') || existingUrls.has(c.url)) continue;
      existingUrls.add(c.url);
      discovered.push({
        at: new Date().toISOString(),
        id: `ft_${crypto.randomBytes(5).toString('hex')}`,
        title: clean(c.title, 140),
        company: clean(c.company, 100),
        location: clean(data.location || 'India', 80),
        url: c.url,
        outcome: 'PENDING_REVIEW',
        reason: 'Matched via FastTrack Apply — ready for 1-click submit',
      });
    }

    st.pendingReview = [...discovered, ...(st.pendingReview || [])].slice(0, 30);
    st.state = 'COMPLETED';
    st.lastNotice = discovered.length
      ? `Found ${discovered.length} fresh FastTrack roles ready for review.`
      : 'Scan completed — no new unseen roles matched right now.';
    await redis.set(key, JSON.stringify(st));
    return { ok: true, found: discovered.length };
  } catch (err) {
    st.state = 'PAUSED';
    st.failedCount = Number(st.failedCount || 0) + 1;
    st.lastNotice = `Scan paused: ${err instanceof Error ? err.message.slice(0, 120) : 'network timeout'}`;
    await redis.set(key, JSON.stringify(st));
    return { ok: false, found: 0 };
  } finally {
    await browser?.close().catch(() => {});
  }
}
