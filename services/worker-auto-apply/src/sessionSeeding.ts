import fs from 'fs';
import path from 'path';
import { Page, chromium } from 'playwright';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { CandidateRow, decryptVaultText, encryptVaultText, extractPortalPassword } from '@autoshortlist/shared-core';
import { buildCandidateCvLogBlock, fetchNaukriProfileAndCv, isInvalidOrNavbarCv, syncNaukriProfileToCandidate } from './portalProfile';
import { resilientGoto } from './resilientGoto';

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
  await resilientGoto(page, 'https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000, label: 'ensureNaukriSession:profile' });
  // Wait for either a real profile page (non-empty title) or redirect to login before deciding.
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const url = page.url();
    if (url.includes('/nlogin/')) break;
    const title = (await page.title().catch(() => '')).trim();
    const bodyLen = await page.evaluate(() => (document.body?.innerText || '').trim().length).catch(() => 0);
    if (title && (bodyLen > 20 || /mnjuser\/profile/i.test(url))) break;
    await page.waitForTimeout(500).catch(() => {});
  }

  if (!page.url().includes('/nlogin/')) {
    return { ok: true };
  }

  const encPass = (candidate as any).encrypted_naukri_password || candidate.encrypted_password;
  const decryptedVault = await decryptVaultText(supabase, encPass, dbSecret);
  const plainPassword = extractPortalPassword(decryptedVault, 'naukri') || (decryptedVault && !decryptedVault.trim().startsWith('{') ? decryptedVault.trim() : '');
  if (!candidate.email || !plainPassword) {
    return { ok: false, reason: 'MISSING_CREDENTIALS' };
  }

  await resilientGoto(page, 'https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded', timeout: 60000, label: 'ensureNaukriSession:login' });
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

  // Fetch/sync existing Naukri profile + CV when missing key data (never overwrites existing attachCV).
  let workingCandidate = candidate;
  const dbCvPoisoned = isInvalidOrNavbarCv(String((candidate as any).base_cv_html || ''));
  const missingExp = (candidate as any).total_experience_years === null || (candidate as any).total_experience_years === undefined || !Number.isFinite(Number((candidate as any).total_experience_years)) || Number((candidate as any).total_experience_years) <= 0;
  const needsProfileSync = dbCvPoisoned || missingExp;
  let profileSnap: Awaited<ReturnType<typeof fetchNaukriProfileAndCv>> | null = null;
  if (needsProfileSync) {
    if (dbCvPoisoned) console.warn('[candidate-cv] detected poisoned/navbar base_cv_html; refetching Naukri profile', JSON.stringify({ candidateId: candidate.id }));
    try {
      // ensureNaukriSession may already be on /mnjuser/profile; wait for hydration before any navigation.
      if (/\/mnjuser\/profile/i.test(page.url())) {
        await page.locator('#lazyAttachCV, #attachCV, [id*="attachCV" i], .attachCV, .experienceOneTheme, [class*="experienceOneTheme" i], text=/\d+\s*Years?/i')
          .first()
          .waitFor({ state: 'attached', timeout: 8000 })
          .catch(() => {});
      }
      profileSnap = await fetchNaukriProfileAndCv(page, candidate, { allowDownload: true });
      workingCandidate = await syncNaukriProfileToCandidate(supabase, candidate, profileSnap);
      console.log('[candidate-cv] session-seed profile sync', JSON.stringify(buildCandidateCvLogBlock(workingCandidate, profileSnap)));
    } catch (err) {
      console.warn('[candidate-cv] session-seed profile fetch failed:', err instanceof Error ? err.message : String(err));
    }
  }

  // STRICT POLICY: Never upload or overwrite a candidate's existing Naukri CV (#attachCV).
  console.log('[candidate-cv] session-seed preserving existing Naukri CV (attachCV upload strictly disabled)');

  try {
    const stateJson = JSON.stringify(await page.context().storageState());
    const encryptedState = await encryptVaultText(supabase, stateJson, dbSecret);
    await supabase.from('candidates').update({ encrypted_storage_state: encryptedState }).eq('id', workingCandidate.id);
  } catch (stateErr) {
    console.warn('[worker-naukri] failed to persist storageState (session-seed):', stateErr instanceof Error ? stateErr.message : String(stateErr));
  }

  return { seeded: true };
}
