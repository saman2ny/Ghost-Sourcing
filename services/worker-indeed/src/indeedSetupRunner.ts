import fs from 'fs';
import path from 'path';
import { BrowserContext, Page, chromium, firefox } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import {
  AppEnv,
  CandidateRow,
  assertPdfSizeWithinLimit,
  encryptVaultText,
  navigateWithTlsFallback,
  requestHumanRelay,
  updateSetupSession,
  validateIndeedProfile,
} from '@autoshortlist/shared-core';

export interface IndeedSetupJob {
  sessionId: string;
  candidateId: string;
  mode: 'CREATE_NEW_ACCOUNT' | 'CONNECT_EXISTING_ACCOUNT';
  portalEmail: string;
  portalPassword: string;
}

async function renderMasterPdfToTmp(baseCvHtml: string | null, candidate: CandidateRow): Promise<string> {
  const html =
    baseCvHtml ||
    `<html><body style="font-family:Arial,sans-serif;padding:24px;"><h1>${candidate.locked_full_name}</h1><p>${(candidate.target_roles || []).join(', ')}</p><p>Skills: ${(candidate.approved_keywords || []).join(', ')}</p></body></html>`;
  const tmpPath = path.join('/tmp', `Master_CV_indeed_${candidate.id}.pdf`);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: tmpPath, format: 'A4', printBackground: true });
    const buf = fs.readFileSync(tmpPath);
    assertPdfSizeWithinLimit(buf);
    return tmpPath;
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function syncIndeedProfile(
  page: Page,
  candidate: CandidateRow,
  masterPdfPath: string
): Promise<void> {
  await page.goto('https://profile.indeed.com', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);

  const payload = validateIndeedProfile({
    targetRoles: candidate.target_roles || [],
    approvedKeywords: candidate.approved_keywords || [],
    currentLocation: candidate.current_location,
  });

  if (masterPdfPath) {
    const fileInput = page.locator('input[type="file"]').first();
    if ((await fileInput.count().catch(() => 0)) > 0) {
      await fileInput.setInputFiles(masterPdfPath).catch(() => {});
      await page.waitForTimeout(1500);
    }
  }

  const savedIndeed = ((candidate.cv_rating_breakdown as Record<string, unknown>)?.indeedProfile || {}) as {
    sourcingStatus?: string;
    preferences?: {
      jobTitles?: string[];
      minBasePay?: string;
      availableImmediately?: boolean;
    };
  };

  // Sync Ready-to-work switch & desired job titles on /preferences
  await page.goto('https://profile.indeed.com/preferences', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1200);

  const jobTitles = savedIndeed.preferences?.jobTitles?.length
    ? savedIndeed.preferences.jobTitles.slice(0, 10)
    : (candidate.target_roles || []).slice(0, 10);
  if (jobTitles.length) {
    const addTitleBtn = page.locator('button:has-text("Add job title")').first();
    if (await addTitleBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
      await addTitleBtn.click().catch(() => {});
      const combo = page.locator('input[placeholder*="job title" i]').first();
      if (await combo.isVisible({ timeout: 2500 }).catch(() => false)) {
        for (const t of jobTitles) {
          await combo.fill(t);
          await combo.press('Enter').catch(() => {});
          await page.waitForTimeout(150);
        }
        await page.locator('button:has-text("Save this desired job titles")').first().click().catch(() => {});
        await page.waitForTimeout(800);
      }
    }
  }

  const readySwitch = page.locator('[role="switch"]').first();
  if (await readySwitch.isVisible({ timeout: 2500 }).catch(() => false)) {
    const isChecked = (await readySwitch.getAttribute('aria-checked')) === 'true';
    const want = savedIndeed.preferences?.availableImmediately !== false;
    if (isChecked !== want) {
      await readySwitch.click().catch(() => {});
      await page.waitForTimeout(500);
    }
  }
}

async function gotoWithRetry(
  page: Page,
  url: string,
  options: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'; timeout?: number } = {}
): Promise<void> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: options.waitUntil || 'domcontentloaded', timeout: options.timeout || 30000 });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET/i.test(msg);
      if (!isTransient || attempt === 2) throw err;
      await page.waitForTimeout(2000);
    }
  }
}

export async function runIndeedSetup(
  env: AppEnv,
  supabase: SupabaseClient,
  redis: Redis,
  context: BrowserContext,
  candidate: CandidateRow,
  job: IndeedSetupJob
): Promise<{ ok: boolean; status: string }> {
  let page = await context.newPage();
  let activeContext: BrowserContext = context;
  let closeFallback: (() => Promise<void>) | undefined;
  let tmpPdfPath: string | null = null;
  const stealthOptions = { region: 'IN' as const, proxyUrl: env.PROXY_IN_URL || undefined, headless: env.HEADLESS_BROWSER };

  try {
    tmpPdfPath = await renderMasterPdfToTmp(candidate.base_cv_html, candidate);
    await page.goto('https://in.indeed.com/', { waitUntil: 'commit', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const authNav = await navigateWithTlsFallback({
      page,
      url: 'https://secure.indeed.com/auth',
      gotoOptions: { waitUntil: 'commit', timeout: 60000 },
      firefoxLauncher: firefox,
      stealthOptions,
    });
    page = authNav.page;
    activeContext = authNav.context;
    if (authNav.closeFallback) closeFallback = authNav.closeFallback;

    const emailInput = page.locator('input[type="email"], input[name="__email"], input[id*="email" i]').first();
    if (await emailInput.isVisible({ timeout: 25000 }).catch(() => false)) {
      await emailInput.click();
      await emailInput.fill('');
      await emailInput.pressSequentially(job.portalEmail, { delay: 40 });
      await page.locator('button[type="submit"], button:has-text("Continue")').first().click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    const passInput = page.locator('input[type="password"]').first();
    if (await passInput.isVisible({ timeout: 4000 }).catch(() => false)) {
      if (!job.portalPassword) {
        throw new Error('Indeed requested a password for this account.');
      }
      await passInput.click();
      await passInput.fill('');
      await passInput.pressSequentially(job.portalPassword, { delay: 40 });
      await page.locator('button[type="submit"], button:has-text("Sign in")').first().click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    const bodyLower = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
    const titleLower = (await page.title().catch(() => '')).toLowerCase();
    if (
      titleLower.includes('access denied') ||
      bodyLower.includes('verify you are human') ||
      bodyLower.includes('hcaptcha') ||
      bodyLower.includes('cloudflare')
    ) {
      const shotPath = `/tmp/indeed_debug_${candidate.id}_${Date.now()}.png`;
      await page.screenshot({ path: shotPath, fullPage: true }).catch(() => {});
      await updateSetupSession(redis, job.sessionId, { debugScreenshotPath: shotPath });
      throw new Error('Blocked by Indeed anti-bot / CAPTCHA (debug screenshot captured)');
    }

    const codeInput = page.locator('input[name*="passcode" i], input[name*="code" i], input[inputmode="numeric"], input[placeholder*="code" i]').first();
    if (await codeInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      const code = await requestHumanRelay(
        env.REDIS_URL,
        redis,
        supabase,
        job.sessionId,
        candidate.id,
        'indeed',
        { promptType: 'OTP', label: 'Enter Indeed Email Verification Code' },
        180000
      );
      await codeInput.fill(code);
      await page.locator('button[type="submit"]').first().click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    await page.goto('https://profile.indeed.com', { waitUntil: 'commit', timeout: 60000 });
    await page.waitForTimeout(1500);
    if (page.url().includes('secure.indeed.com/auth')) {
      throw new Error('Indeed sign-in could not be verified — check email/password or verification code.');
    }

    await syncIndeedProfile(page, candidate, tmpPdfPath);

    const stateJson = JSON.stringify(await activeContext.storageState());
    const encryptedState = await encryptVaultText(supabase, stateJson, env.DB_ENCRYPTION_SECRET);
    const encryptedPass = job.portalPassword
      ? await encryptVaultText(supabase, job.portalPassword, env.DB_ENCRYPTION_SECRET)
      : candidate.encrypted_indeed_password;

    await supabase
      .from('candidates')
      .update({
        indeed_status: 'ACTIVE',
        status: 'ACTIVE',
        encrypted_indeed_storage_state: encryptedState,
        encrypted_indeed_password: encryptedPass,
      })
      .eq('id', candidate.id);

    await updateSetupSession(redis, job.sessionId, {
      status: 'ACTIVE',
      prompt: null,
      error: null,
    });

    return { ok: true, status: 'ACTIVE' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const shotPath = `/tmp/indeed_debug_${candidate.id}_${Date.now()}.png`;
    await page.screenshot({ path: shotPath, fullPage: true }).catch(() => {});
    await supabase.from('candidates').update({ indeed_status: 'SETUP_FAILED' }).eq('id', candidate.id);
    await updateSetupSession(redis, job.sessionId, {
      status: 'SETUP_FAILED',
      prompt: null,
      error: msg,
      debugScreenshotPath: fs.existsSync(shotPath) ? shotPath : undefined,
    });
    return { ok: false, status: 'SETUP_FAILED' };
  } finally {
    if (tmpPdfPath && fs.existsSync(tmpPdfPath)) {
      fs.unlinkSync(tmpPdfPath);
    }
    if (closeFallback) {
      await closeFallback().catch(() => {});
    }
    await activeContext.close().catch(() => {});
  }
}
