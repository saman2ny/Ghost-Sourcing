import fs from 'fs';
import path from 'path';
import { BrowserContext, Page, chromium } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import {
  AppEnv,
  CandidateRow,
  assertPdfSizeWithinLimit,
  encryptVaultText,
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

export async function runIndeedSetup(
  env: AppEnv,
  supabase: SupabaseClient,
  redis: Redis,
  context: BrowserContext,
  candidate: CandidateRow,
  job: IndeedSetupJob
): Promise<{ ok: boolean; status: string }> {
  const page = await context.newPage();
  let tmpPdfPath: string | null = null;

  try {
    tmpPdfPath = await renderMasterPdfToTmp(candidate.base_cv_html, candidate);
    await page.goto('https://secure.indeed.com/auth', { waitUntil: 'domcontentloaded', timeout: 45000 });

    const emailInput = page.locator('input[type="email"], input[name="__email"]').first();
    if (await emailInput.isVisible({ timeout: 8000 }).catch(() => false)) {
      await emailInput.fill(job.portalEmail);
      await page.locator('button[type="submit"]').first().click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    const passInput = page.locator('input[type="password"]').first();
    if (await passInput.isVisible({ timeout: 4000 }).catch(() => false)) {
      await passInput.fill(job.portalPassword);
      await page.locator('button[type="submit"]').first().click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    const codeInput = page.locator('input[name*="passcode" i], input[name*="code" i], input[inputmode="numeric"]').first();
    if (await codeInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      const code = await requestHumanRelay(
        env.REDIS_URL,
        redis,
        supabase,
        job.sessionId,
        candidate.id,
        'indeed',
        { promptType: 'OTP', label: 'Enter Indeed Email Verification Code' }
      );
      await codeInput.fill(code);
      await page.locator('button[type="submit"]').first().click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    await page.goto('https://profile.indeed.com', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(1500);
    if (page.url().includes('secure.indeed.com/auth')) {
      throw new Error('Indeed sign-in could not be verified — check email/password or verification code.');
    }

    await syncIndeedProfile(page, candidate, tmpPdfPath);

    const stateJson = JSON.stringify(await context.storageState());
    const encryptedState = await encryptVaultText(supabase, stateJson, env.DB_ENCRYPTION_SECRET);
    const encryptedPass = await encryptVaultText(supabase, job.portalPassword, env.DB_ENCRYPTION_SECRET);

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
    await supabase.from('candidates').update({ indeed_status: 'SETUP_FAILED' }).eq('id', candidate.id);
    await updateSetupSession(redis, job.sessionId, {
      status: 'SETUP_FAILED',
      prompt: null,
      error: msg,
    });
    return { ok: false, status: 'SETUP_FAILED' };
  } finally {
    if (tmpPdfPath && fs.existsSync(tmpPdfPath)) {
      fs.unlinkSync(tmpPdfPath);
    }
    await context.close().catch(() => {});
  }
}
