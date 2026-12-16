"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureNaukriSession = ensureNaukriSession;
exports.runSessionSeeding = runSessionSeeding;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const playwright_1 = require("playwright");
const shared_core_1 = require("@autoshortlist/shared-core");
const naukriProfile_1 = require("./naukriProfile");
const resilientGoto_1 = require("./resilientGoto");
async function hasOtpOrCaptcha(page) {
    const html = (await page.content().catch(() => '')).toLowerCase();
    return (html.includes('enter otp') ||
        html.includes('verify otp') ||
        html.includes('captcha') ||
        html.includes('g-recaptcha') ||
        html.includes('are you a human'));
}
/**
 * Verifies Naukri session; allows at most 1 password retry if cookies expired.
 * Halts cleanly with OTP_REQUIRED on verification challenges.
 */
async function ensureNaukriSession(page, candidate, supabase, dbSecret) {
    await (0, resilientGoto_1.resilientGoto)(page, 'https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000, label: 'ensureNaukriSession:profile' });
    // Wait for either a real profile page (non-empty title) or redirect to login before deciding.
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        const url = page.url();
        if (url.includes('/nlogin/'))
            break;
        const title = (await page.title().catch(() => '')).trim();
        const bodyLen = await page.evaluate(() => (document.body?.innerText || '').trim().length).catch(() => 0);
        if (title && (bodyLen > 20 || /mnjuser\/profile/i.test(url)))
            break;
        await page.waitForTimeout(500).catch(() => { });
    }
    if (!page.url().includes('/nlogin/')) {
        return { ok: true };
    }
    const encPass = candidate.encrypted_naukri_password || candidate.encrypted_password;
    const decryptedVault = await (0, shared_core_1.decryptVaultText)(supabase, encPass, dbSecret);
    const plainPassword = (0, shared_core_1.extractPortalPassword)(decryptedVault, 'naukri') || (decryptedVault && !decryptedVault.trim().startsWith('{') ? decryptedVault.trim() : '');
    if (!candidate.email || !plainPassword) {
        return { ok: false, reason: 'MISSING_CREDENTIALS' };
    }
    await (0, resilientGoto_1.resilientGoto)(page, 'https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded', timeout: 60000, label: 'ensureNaukriSession:login' });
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
async function runSessionSeeding(page, candidate, supabase, dbSecret) {
    const auth = await ensureNaukriSession(page, candidate, supabase, dbSecret);
    if (!auth.ok) {
        await supabase.from('candidates').update({ status: 'OTP_REQUIRED' }).eq('id', candidate.id);
        return { seeded: false, reason: auth.reason };
    }
    // Fetch/sync existing Naukri profile + CV when missing key data (never overwrites existing attachCV).
    let workingCandidate = candidate;
    const dbCvPoisoned = (0, naukriProfile_1.isInvalidOrNavbarCv)(String(candidate.base_cv_html || ''));
    const missingExp = candidate.total_experience_years === null || candidate.total_experience_years === undefined || !Number.isFinite(Number(candidate.total_experience_years)) || Number(candidate.total_experience_years) <= 0;
    const needsProfileSync = dbCvPoisoned || missingExp;
    let profileSnap = null;
    if (needsProfileSync) {
        if (dbCvPoisoned)
            console.warn('[candidate-cv] detected poisoned/navbar base_cv_html; refetching Naukri profile', JSON.stringify({ candidateId: candidate.id }));
        try {
            // ensureNaukriSession may already be on /mnjuser/profile; wait for hydration before any navigation.
            if (/\/mnjuser\/profile/i.test(page.url())) {
                await page.locator('#lazyAttachCV, #attachCV, [id*="attachCV" i], .attachCV, .experienceOneTheme, [class*="experienceOneTheme" i], text=/\d+\s*Years?/i')
                    .first()
                    .waitFor({ state: 'attached', timeout: 8000 })
                    .catch(() => { });
            }
            profileSnap = await (0, naukriProfile_1.fetchNaukriProfileAndCv)(page, candidate, { allowDownload: true });
            workingCandidate = await (0, naukriProfile_1.syncNaukriProfileToCandidate)(supabase, candidate, profileSnap);
            console.log('[candidate-cv] session-seed profile sync', JSON.stringify((0, naukriProfile_1.buildCandidateCvLogBlock)(workingCandidate, profileSnap)));
        }
        catch (err) {
            console.warn('[candidate-cv] session-seed profile fetch failed:', err instanceof Error ? err.message : String(err));
        }
    }
    // Only upload Master CV when we have a real (non-poisoned) DB base_cv_html (never overwrite existing Naukri attachCV for invite/no-CV cases).
    const hasRealDbCv = Boolean(workingCandidate.base_cv_html) && !(0, naukriProfile_1.isInvalidOrNavbarCv)(String(workingCandidate.base_cv_html || ''));
    if (hasRealDbCv) {
        const tmpMasterPath = path_1.default.join('/tmp', `Master_CV_${workingCandidate.id}.pdf`);
        // Render local HTML in an isolated Chromium instance (Firefox page cannot use .pdf(); never touches naukri.com).
        const browser = await playwright_1.chromium.launch({ headless: true, args: ['--no-sandbox'] });
        try {
            const pdfPage = await browser.newPage();
            await pdfPage.setContent(String(workingCandidate.base_cv_html || ''), { waitUntil: 'load' });
            await pdfPage.pdf({ path: tmpMasterPath, format: 'A4', printBackground: true });
            await pdfPage.close().catch(() => { });
        }
        finally {
            await browser.close().catch(() => { });
        }
        try {
            await (0, resilientGoto_1.resilientGoto)(page, 'https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000, label: 'sessionSeeding:postUploadProfile' });
            await page.locator('#attachCV').setInputFiles(tmpMasterPath);
            await page.waitForTimeout(3000);
        }
        finally {
            if (fs_1.default.existsSync(tmpMasterPath))
                fs_1.default.unlinkSync(tmpMasterPath);
        }
    }
    else {
        console.log('[candidate-cv] session-seed skipping attachCV upload (no base_cv_html; preserving existing Naukri CV)');
    }
    try {
        const stateJson = JSON.stringify(await page.context().storageState());
        const encryptedState = await (0, shared_core_1.encryptVaultText)(supabase, stateJson, dbSecret);
        await supabase.from('candidates').update({ encrypted_storage_state: encryptedState }).eq('id', workingCandidate.id);
    }
    catch (stateErr) {
        console.warn('[worker-naukri] failed to persist storageState (session-seed):', stateErr instanceof Error ? stateErr.message : String(stateErr));
    }
    return { seeded: true };
}
//# sourceMappingURL=sessionSeeding.js.map