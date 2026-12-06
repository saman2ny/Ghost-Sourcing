import fs from 'fs';
import path from 'path';
import { Page } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { CandidateRow, decryptVaultText, encryptVaultText, extractPortalPassword } from '@autoshortlist/shared-core';

async function hasOtpOrCaptcha(page: Page): Promise<boolean> {
  const html = (await page.content().catch(() => '')).toLowerCase();
  return (
    html.includes('enter otp') ||
    html.includes('verify otp') ||
    html.includes('captcha') ||
    html.includes('g-recaptcha') ||
    html.includes('are you a human')
  );
}

/**
 * Verifies Naukri session; allows at most 1 password retry if cookies expired.
 * Halts cleanly with OTP_REQUIRED on verification challenges.
 */
export async function ensureNaukriSession(
  page: Page,
  candidate: CandidateRow,
  supabase: SupabaseClient,
  dbSecret: string
): Promise<{ ok: boolean; reason?: string }> {
  await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2500);

  if (!page.url().includes('/nlogin/')) {
    return { ok: true };
  }

  const decryptedVault = await decryptVaultText(supabase, candidate.encrypted_password, dbSecret);
  const plainPassword = extractPortalPassword(decryptedVault, 'naukri');
  if (!candidate.email || !plainPassword) {
    return { ok: false, reason: 'MISSING_CREDENTIALS' };
  }

  await page.goto('https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (await hasOtpOrCaptcha(page)) {
    return { ok: false, reason: 'OTP_REQUIRED' };
  }

  await page.locator('#usernameField, input[type="text"]').first().fill(candidate.email);
  await page.locator('#passwordField, input[type="password"]').first().fill(plainPassword);
  await page.locator('button[type="submit"], button:has-text("Login")').first().click();
  await page.waitForTimeout(5000);

  if (await hasOtpOrCaptcha(page)) {
    return { ok: false, reason: 'OTP_REQUIRED' };
  }
  if (page.url().includes('/nlogin/')) {
    return { ok: false, reason: 'VERIFICATION_REQUIRED' };
  }

  return { ok: true };
}

/**
 * One-shot session seeding + Master_CV.pdf upload to #attachCV (never overwritten per job).
 */
export async function runSessionSeeding(
  page: Page,
  candidate: CandidateRow,
  supabase: SupabaseClient,
  dbSecret: string
): Promise<{ seeded: boolean; reason?: string }> {
  const auth = await ensureNaukriSession(page, candidate, supabase, dbSecret);
  if (!auth.ok) {
    await supabase.from('candidates').update({ status: 'OTP_REQUIRED' }).eq('id', candidate.id);
    return { seeded: false, reason: auth.reason };
  }

  if (candidate.base_cv_html) {
    const tmpMasterPath = path.join('/tmp', `Master_CV_${candidate.id}.pdf`);
    try {
      const pdfPage = await page.context().newPage();
      await pdfPage.setContent(candidate.base_cv_html, { waitUntil: 'load' });
      await pdfPage.pdf({ path: tmpMasterPath, format: 'A4', printBackground: true });
      await pdfPage.close();

      await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.locator('#attachCV').setInputFiles(tmpMasterPath);
      await page.waitForTimeout(3000);
    } finally {
      if (fs.existsSync(tmpMasterPath)) fs.unlinkSync(tmpMasterPath);
    }
  }

  const stateJson = JSON.stringify(await page.context().storageState());
  const encryptedState = await encryptVaultText(supabase, stateJson, dbSecret);
  await supabase.from('candidates').update({ encrypted_storage_state: encryptedState }).eq('id', candidate.id);

  return { seeded: true };
}
