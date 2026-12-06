"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ensureNaukriSession = ensureNaukriSession;
exports.runSessionSeeding = runSessionSeeding;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const shared_core_1 = require("@autoshortlist/shared-core");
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
    await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    if (!page.url().includes('/nlogin/')) {
        return { ok: true };
    }
    const decryptedVault = await (0, shared_core_1.decryptVaultText)(supabase, candidate.encrypted_password, dbSecret);
    const plainPassword = (0, shared_core_1.extractPortalPassword)(decryptedVault, 'naukri');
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
async function runSessionSeeding(page, candidate, supabase, dbSecret) {
    const auth = await ensureNaukriSession(page, candidate, supabase, dbSecret);
    if (!auth.ok) {
        await supabase.from('candidates').update({ status: 'OTP_REQUIRED' }).eq('id', candidate.id);
        return { seeded: false, reason: auth.reason };
    }
    if (candidate.base_cv_html) {
        const tmpMasterPath = path_1.default.join('/tmp', `Master_CV_${candidate.id}.pdf`);
        try {
            const pdfPage = await page.context().newPage();
            await pdfPage.setContent(candidate.base_cv_html, { waitUntil: 'load' });
            await pdfPage.pdf({ path: tmpMasterPath, format: 'A4', printBackground: true });
            await pdfPage.close();
            await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.locator('#attachCV').setInputFiles(tmpMasterPath);
            await page.waitForTimeout(3000);
        }
        finally {
            if (fs_1.default.existsSync(tmpMasterPath))
                fs_1.default.unlinkSync(tmpMasterPath);
        }
    }
    const stateJson = JSON.stringify(await page.context().storageState());
    const encryptedState = await (0, shared_core_1.encryptVaultText)(supabase, stateJson, dbSecret);
    await supabase.from('candidates').update({ encrypted_storage_state: encryptedState }).eq('id', candidate.id);
    return { seeded: true };
}
//# sourceMappingURL=sessionSeeding.js.map