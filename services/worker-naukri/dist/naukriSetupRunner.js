"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncNaukriProfile = syncNaukriProfile;
exports.runNaukriSetup = runNaukriSetup;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const playwright_1 = require("playwright");
const shared_core_1 = require("@autoshortlist/shared-core");
const naukriProfile_1 = require("./naukriProfile");
const resilientGoto_1 = require("./resilientGoto");
const lanePool_1 = require("./lanePool");
async function renderMasterPdfToTmp(baseCvHtml, candidate) {
    const html = baseCvHtml ||
        `<html><body style="font-family:Arial,sans-serif;padding:24px;"><h1>${candidate.locked_full_name}</h1><p>${(candidate.target_roles || []).join(', ')}</p><p>Skills: ${(candidate.approved_keywords || []).join(', ')}</p></body></html>`;
    const tmpPath = path_1.default.join('/tmp', `Master_CV_${candidate.id}.pdf`);
    const browser = await playwright_1.chromium.launch({ headless: true, args: ['--no-sandbox'] });
    try {
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'load' });
        await page.pdf({ path: tmpPath, format: 'A4', printBackground: true });
        const buf = fs_1.default.readFileSync(tmpPath);
        (0, shared_core_1.assertPdfSizeWithinLimit)(buf);
        return tmpPath;
    }
    finally {
        await browser.close().catch(() => { });
    }
}
async function gotoWithRetry(page, url, options = {}) {
    return (0, resilientGoto_1.resilientGoto)(page, url, {
        waitUntil: options.waitUntil || 'domcontentloaded',
        timeout: options.timeout || 30000,
        label: 'naukriSetupRunner.gotoWithRetry',
        resetLaneBrowser: async () => { await (0, lanePool_1.resetLaneBrowser)('naukriSetupRunner.nav_crash'); },
    });
}
async function getDomMaxLength(page, selector) {
    try {
        const val = await page.locator(selector).first().getAttribute('maxlength', { timeout: 2500 });
        if (!val)
            return null;
        const num = Number(val);
        return Number.isFinite(num) && num > 0 ? num : null;
    }
    catch {
        return null;
    }
}
async function reliableFill(locator, value) {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
        await locator.waitFor({ state: 'visible', timeout: 25000 });
        await locator.click();
        await locator.fill('');
        await locator.pressSequentially(value, { delay: 45 });
        await locator.page().waitForTimeout(500);
        const current = await locator.inputValue().catch(() => '');
        if (current === value)
            return;
        if (attempt === 4)
            return;
        await locator.page().waitForTimeout(300);
    }
}
async function syncNaukriProfile(page, candidate, masterPdfPath, careerPrefs) {
    await (0, resilientGoto_1.resilientGoto)(page, 'https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 45000, label: 'naukriSetupRunner:profile' });
    await page.waitForTimeout(1500);
    const [domHeadlineMax, domSummaryMax, domProjectMax] = await Promise.all([
        getDomMaxLength(page, 'textarea[id*="headline" i], input[id*="headline" i]'),
        getDomMaxLength(page, 'textarea[id*="summary" i], textarea[name*="summary" i]'),
        getDomMaxLength(page, 'textarea[id*="project" i], textarea[id*="details" i]'),
    ]);
    const savedProfile = (candidate.cv_rating_breakdown?.naukriProfile || {});
    const payload = (0, shared_core_1.validateNaukriProfile)({
        targetRoles: candidate.target_roles || [],
        targetRegions: candidate.target_regions || [],
        approvedKeywords: savedProfile.keySkills?.length ? savedProfile.keySkills : (candidate.approved_keywords || []),
        currentLocation: candidate.current_location,
        summary: savedProfile.profileSummary || careerPrefs?.profileSummary,
        domHeadlineMax,
        domSummaryMax,
        domProjectMax,
    });
    const finalHeadline = savedProfile.resumeHeadline?.trim() || payload.headline;
    const finalSkills = savedProfile.keySkills?.length ? savedProfile.keySkills : payload.keySkills;
    // Upload Master_CV.pdf (#attachCV) when input is present
    if (masterPdfPath) {
        const attachInput = page.locator('#attachCV, input[type="file"][id*="attach" i]').first();
        if ((await attachInput.count().catch(() => 0)) > 0) {
            await attachInput.setInputFiles(masterPdfPath).catch(() => { });
            await page.waitForTimeout(1500);
        }
    }
    // Resume Headline
    const headlineBtn = page.locator('#lazyResumeHead .edit, [data-ga-track*="headline" i]').first();
    if ((await headlineBtn.count().catch(() => 0)) > 0) {
        await headlineBtn.click().catch(() => { });
        const box = page.locator('#resumeHeadlineTxt, textarea[id*="headline" i]').first();
        if (await box.isVisible({ timeout: 3000 }).catch(() => false)) {
            await box.fill(finalHeadline);
            await page.locator('button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(800);
        }
    }
    // Key Skills (repeatable chips)
    const skillsBtn = page.locator('#lazyKeySkills .edit, [data-ga-track*="key_skills" i]').first();
    if ((await skillsBtn.count().catch(() => 0)) > 0) {
        await skillsBtn.click().catch(() => { });
        const skillInput = page.locator('#keySkillSugg, input[placeholder*="skill" i]').first();
        if (await skillInput.isVisible({ timeout: 3000 }).catch(() => false)) {
            for (const skill of finalSkills) {
                await skillInput.fill(skill);
                await skillInput.press('Enter').catch(() => { });
                await page.waitForTimeout(120);
            }
            await page.locator('#saveKeySkills, button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(800);
        }
    }
    // Profile Summary (<= 950 chars)
    const sumBtn = page.locator('#lazyProfileSummary .edit').first();
    if ((await sumBtn.count().catch(() => 0)) > 0) {
        await sumBtn.click().catch(() => { });
        const sumBox = page.locator('#profileSummaryTxt, textarea[id*="summary" i]').first();
        if (await sumBox.isVisible({ timeout: 3000 }).catch(() => false)) {
            await sumBox.fill(payload.summary);
            await page.locator('button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(800);
        }
    }
    // Employment (#lazyEmployment - repeatable)
    const employmentsToSync = savedProfile.employments?.length
        ? savedProfile.employments
        : (candidate.work_status !== 'FRESHER' && careerPrefs?.companyName
            ? [{ company: careerPrefs.companyName, designation: careerPrefs.designation, jobProfile: payload.summary }]
            : []);
    for (const emp of employmentsToSync) {
        if (!emp.company)
            continue;
        const empBtn = page.locator('#lazyEmployment a:has-text("Add"), #lazyEmployment .edit, [data-ga-track*="employment" i]').first();
        if ((await empBtn.count().catch(() => 0)) > 0) {
            await empBtn.click().catch(() => { });
            await page.waitForTimeout(800);
            await page.locator('#companySugg, input[placeholder*="company" i]').first().fill(emp.company).catch(() => { });
            if (emp.designation) {
                await page.locator('#designationSugg, input[placeholder*="designation" i]').first().fill(emp.designation).catch(() => { });
            }
            await page.locator('#jobDescription, textarea[id*="job" i]').first().fill(emp.jobProfile || payload.summary).catch(() => { });
            await page.locator('#submitEmployment, button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(800);
        }
    }
    // Education (#lazyEducation - repeatable)
    const educationsToSync = savedProfile.educations?.length
        ? savedProfile.educations
        : (careerPrefs?.university || careerPrefs?.degree ? [{ university: careerPrefs.university, course: careerPrefs.degree }] : []);
    for (const edu of educationsToSync) {
        const eduBtn = page.locator('#lazyEducation a:has-text("Add"), #lazyEducation .edit, [data-ga-track*="education" i]').first();
        if ((await eduBtn.count().catch(() => 0)) > 0) {
            await eduBtn.click().catch(() => { });
            await page.waitForTimeout(800);
            if (edu.university) {
                await page.locator('#institute, input[placeholder*="institute" i], input[placeholder*="university" i]').first().fill(edu.university).catch(() => { });
            }
            await page.locator('#saveEducation, button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(800);
        }
    }
    // Projects (#lazyProject - repeatable)
    const projectsToSync = savedProfile.projects?.length
        ? savedProfile.projects
        : (careerPrefs?.projectTitle ? [{ title: careerPrefs.projectTitle, client: careerPrefs.projectClient, status: careerPrefs.projectStatus, details: careerPrefs.projectDetails }] : []);
    for (const proj of projectsToSync) {
        if (!proj.title)
            continue;
        const projBtn = page.locator('#lazyProject a:has-text("Add"), #lazyProject .edit, [data-ga-track*="project" i]').first();
        if ((await projBtn.count().catch(() => 0)) > 0) {
            await projBtn.click().catch(() => { });
            await page.waitForTimeout(800);
            await page.locator('input[placeholder*="project title" i]').first().fill(proj.title).catch(() => { });
            if (proj.client) {
                await page.locator('input[placeholder*="client" i]').first().fill(proj.client).catch(() => { });
            }
            if (proj.status) {
                await page.locator(`label:has-text("${proj.status}")`).first().click().catch(() => { });
            }
            await page.locator('textarea[placeholder*="Type here" i], textarea[id*="project" i]').first().fill(proj.details || payload.projectDetails).catch(() => { });
            await page.locator('button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(800);
        }
    }
    // IT Skills (#lazyItskills - repeatable)
    const itSkillsToSync = savedProfile.itSkills?.length
        ? savedProfile.itSkills
        : (careerPrefs?.itSkillName ? [{ name: careerPrefs.itSkillName, version: '', expYears: careerPrefs.itSkillExpYears || '2' }] : []);
    for (const sk of itSkillsToSync) {
        if (!sk.name)
            continue;
        const itBtn = page.locator('#lazyItskills a:has-text("Add"), #lazyItskills .edit').first();
        if ((await itBtn.count().catch(() => 0)) > 0) {
            await itBtn.click().catch(() => { });
            await page.waitForTimeout(700);
            await page.locator('#itSkillSugg, input[placeholder*="skill" i]').first().fill(sk.name).catch(() => { });
            if (sk.version)
                await page.locator('#version').first().fill(sk.version).catch(() => { });
            await page.locator('#saveITSkills, button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(700);
        }
    }
    // Accomplishments (#lazyAccomplishments - Online profiles & Certifications)
    for (const op of savedProfile.accomplishments?.onlineProfiles || []) {
        if (!op.socialProfile || !op.url)
            continue;
        const opBtn = page.locator('#lazyAccomplishments a:has-text("Add"), [data-ga-track*="online_profile" i]').first();
        if ((await opBtn.count().catch(() => 0)) > 0) {
            await opBtn.click().catch(() => { });
            await page.waitForTimeout(700);
            await page.locator('input[placeholder*="social" i], input[aria-label*="Social profile name" i]').first().fill(op.socialProfile).catch(() => { });
            await page.locator('input[aria-label*="Social profile URL" i], input[type="url"]').first().fill(op.url).catch(() => { });
            await page.locator('button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(700);
        }
    }
    for (const cert of savedProfile.accomplishments?.certifications || []) {
        if (!cert.name)
            continue;
        const certBtn = page.locator('[data-ga-track*="certification" i], #lazyAccomplishments a:has-text("Add")').last();
        if ((await certBtn.count().catch(() => 0)) > 0) {
            await certBtn.click().catch(() => { });
            await page.waitForTimeout(700);
            await page.locator('input[placeholder*="certification name" i]').first().fill(cert.name).catch(() => { });
            if (cert.url)
                await page.locator('input[placeholder*="Certificate URL" i]').first().fill(cert.url).catch(() => { });
            await page.locator('button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(700);
        }
    }
    // Personal Details (#lazyPersonalDetails)
    if (careerPrefs?.gender || careerPrefs?.dob) {
        const pdBtn = page.locator('#lazyPersonalDetails .edit, [data-ga-track*="personal_details" i]').first();
        if ((await pdBtn.count().catch(() => 0)) > 0) {
            await pdBtn.click().catch(() => { });
            await page.waitForTimeout(700);
            if (careerPrefs.gender) {
                await page.locator(`label:has-text("${careerPrefs.gender}")`).first().click().catch(() => { });
            }
            await page.locator('button:has-text("Save")').first().click().catch(() => { });
            await page.waitForTimeout(700);
        }
    }
    // Career Profile (Industry, Department, Role Category, Job Type, Employment Type, Max 3 Roles, Max 10 Locations, Salary, Shift)
    const careerBtn = page.locator('#lazyDesiredProfile .edit, [data-ga-track*="desired_profile" i]').first();
    if ((await careerBtn.count().catch(() => 0)) > 0) {
        await careerBtn.click().catch(() => { });
        await page.waitForTimeout(800);
        if (careerPrefs?.currentIndustry) {
            await page.locator('input[placeholder*="industry" i]').first().fill(careerPrefs.currentIndustry).catch(() => { });
        }
        if (careerPrefs?.department) {
            await page.locator('input[placeholder*="department" i]').first().fill(careerPrefs.department).catch(() => { });
        }
        if (careerPrefs?.roleCategory) {
            await page.locator('input[placeholder*="role category" i]').first().fill(careerPrefs.roleCategory).catch(() => { });
        }
        if (careerPrefs?.preferredAnnualSalary) {
            await page.locator('input[placeholder*="salary" i], input[id*="salary" i]').first().fill(careerPrefs.preferredAnnualSalary).catch(() => { });
        }
        for (const jt of careerPrefs?.desiredJobType || ['Permanent']) {
            await page.locator(`label:has-text("${jt}")`).first().click().catch(() => { });
        }
        for (const et of careerPrefs?.desiredEmploymentType || ['Full time']) {
            await page.locator(`label:has-text("${et}")`).first().click().catch(() => { });
        }
        const roleInput = page.locator('input[placeholder*="preferred job role" i]').first();
        if (await roleInput.isVisible({ timeout: 2000 }).catch(() => false)) {
            for (const r of payload.preferredJobRoles.slice(0, 3)) {
                await roleInput.fill(r);
                await roleInput.press('Enter').catch(() => { });
                await page.waitForTimeout(150);
            }
        }
        const locInput = page.locator('input[placeholder*="location preferences" i]').first();
        if (await locInput.isVisible({ timeout: 2000 }).catch(() => false)) {
            for (const l of payload.preferredWorkLocations.slice(0, 10)) {
                await locInput.fill(l);
                await locInput.press('Enter').catch(() => { });
                await page.waitForTimeout(150);
            }
        }
        const shift = careerPrefs?.preferredShift || 'Day';
        await page.locator(`button:has-text("${shift}"), label:has-text("${shift}")`).first().click().catch(() => { });
        await page.locator('button:has-text("Save")').first().click().catch(() => { });
        await page.waitForTimeout(800);
    }
    // Assert zero .err-msg validation errors
    const errCount = await page.locator('.err-msg:visible').count().catch(() => 0);
    if (errCount > 0) {
        const errText = await page.locator('.err-msg:visible').first().innerText().catch(() => 'Validation error');
        throw new Error(`Naukri profile validation error: ${errText}`);
    }
}
async function runNaukriSetup(env, supabase, redis, context, candidate, job) {
    console.log(`[worker-naukri] job started sessionId=${job.sessionId} jobMode=${job.mode} candidateId=${candidate.id}`);
    let page = await context.newPage();
    let activeContext = context;
    let closeFallback;
    let tmpPdfPath = null;
    const stealthOptions = { region: 'IN', proxyUrl: env.PROXY_IN_URL || undefined, headless: env.HEADLESS_BROWSER };
    let workingCandidate = candidate;
    console.log('[candidate-cv] setup start', JSON.stringify((0, naukriProfile_1.buildCandidateCvLogBlock)(candidate, {})));
    try {
        // Only create/upload a Master CV when candidate has a real DB CV. Never overwrite existing Naukri attachCV for invite/no-CV cases.
        const hasRealCv = Boolean(candidate.base_cv_html && String(candidate.base_cv_html).trim()) && !(0, naukriProfile_1.isInvalidOrNavbarCv)(String(candidate.base_cv_html || ''));
        if (hasRealCv) {
            tmpPdfPath = await renderMasterPdfToTmp(candidate.base_cv_html, candidate);
        }
        else {
            console.log('[candidate-cv] setup: no base_cv_html; will not overwrite existing Naukri attachCV');
        }
        if (job.mode === 'CREATE_NEW_ACCOUNT') {
            const regNav = await (0, shared_core_1.navigateWithTlsFallback)({
                page,
                url: 'https://www.naukri.com/registration/createAccount',
                gotoOptions: { waitUntil: 'commit', timeout: 60000 },
                firefoxLauncher: playwright_1.firefox,
                stealthOptions,
            });
            page = regNav.page;
            activeContext = regNav.context;
            if (regNav.closeFallback)
                closeFallback = regNav.closeFallback;
            await page.locator('#name, input[name="name"]').first().fill(candidate.locked_full_name).catch(() => { });
            await page.locator('#email, input[name="email"]').first().fill(job.portalEmail).catch(() => { });
            await page.locator('#password, input[name="password"]').first().fill(job.portalPassword).catch(() => { });
            const phone = candidate.phone || (await (0, shared_core_1.requestHumanRelay)(env.REDIS_URL, redis, supabase, job.sessionId, candidate.id, 'naukri', { promptType: 'FIELD', label: 'Enter 10-digit Mobile Number for Naukri Registration' }));
            await page.locator('#mobile, input[name="mobile"]').first().fill(phone).catch(() => { });
            const workSelector = candidate.work_status === 'FRESHER' ? '[data-val="fresher"]' : '[data-val="exp"]';
            await page.locator(workSelector).first().click().catch(() => { });
            const resumeInput = page.locator('input[type="file"]').first();
            if (tmpPdfPath && (await resumeInput.count().catch(() => 0)) > 0) {
                await resumeInput.setInputFiles(tmpPdfPath).catch(() => { });
            }
            await page.locator('button[type="submit"], button:has-text("Register")').first().click().catch(() => { });
            await page.waitForTimeout(2500);
            // Check for SMS OTP prompt
            const otpInput = page.locator('input[name*="otp" i], input[placeholder*="OTP" i], input[id*="otp" i]').first();
            if (await otpInput.isVisible({ timeout: 5000 }).catch(() => false)) {
                console.log(`[naukri-setup] registration otp required session=${job.sessionId} candidate=${candidate.id}`);
                const otp = await (0, shared_core_1.requestHumanRelay)(env.REDIS_URL, redis, supabase, job.sessionId, candidate.id, 'naukri', { promptType: 'OTP', label: 'Enter Naukri SMS OTP' });
                console.log(`[naukri-setup] registration otp received session=${job.sessionId} len=${otp.length}`);
                await reliableFill(otpInput, otp);
                await page.locator('button:has-text("Verify"):visible, button[type="submit"]:visible').first().click().catch(() => { });
                await page.waitForTimeout(2500);
            }
        }
        else {
            await (0, resilientGoto_1.resilientGoto)(page, 'https://www.naukri.com/nlogin/login', {
                waitUntil: 'domcontentloaded',
                timeout: 60000,
                label: 'naukriSetupRunner:login',
            });
            await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => { });
            await page.waitForTimeout(1200);
            console.log(`[naukri-setup] login page ready session=${job.sessionId} url=${page.url()} title=${await page.title().catch(() => '')}`);
            const bodyLowerEarly = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
            const titleLowerEarly = (await page.title().catch(() => '')).toLowerCase();
            const hardBlocked = titleLowerEarly.includes('access denied') || bodyLowerEarly.includes('errors.edgesuite.net');
            const captchaBlocked = bodyLowerEarly.includes('g-recaptcha') || bodyLowerEarly.includes('are you a human');
            if (hardBlocked || (captchaBlocked && env.HEADLESS_BROWSER !== false)) {
                const shotPath = `/tmp/naukri_debug_${candidate.id}_${Date.now()}.png`;
                await page.screenshot({ path: shotPath, fullPage: true }).catch(() => { });
                await (0, shared_core_1.updateSetupSession)(redis, job.sessionId, { debugScreenshotPath: shotPath });
                throw new Error(`Blocked by Naukri WAF/CAPTCHA before login form (url=${page.url()} title=${await page.title().catch(() => '')} shot=${shotPath})`);
            }
            // Naukri sometimes shows OTP-first / social login; switch to password mode if needed.
            const usePassword = page.locator('button:has-text("Use Password"):visible, a:has-text("Use Password"):visible, button:has-text("Password"):visible').first();
            if (await usePassword.isVisible({ timeout: 1500 }).catch(() => false)) {
                await usePassword.click().catch(() => { });
                await page.waitForTimeout(800);
            }
            const emailInput = page
                .locator('input#usernameField:visible, input[name="username"]:visible, input[placeholder*="Email" i]:visible, input[placeholder*="Username" i]:visible, input[type="email"]:visible, input[id*="username" i]:visible')
                .first();
            const passInput = page
                .locator('input#passwordField:visible, input[name="password"]:visible, input[placeholder*="Password" i]:visible, input[type="password"]:visible, input[id*="password" i]:visible')
                .first();
            try {
                await emailInput.waitFor({ state: 'visible', timeout: 25000 });
            }
            catch (err) {
                console.error('[naukri-timeout-debug]', {
                    url: page.url(),
                    title: await page.title(),
                    text: (await page.evaluate(() => document.body?.innerText || '')).slice(0, 400),
                });
                throw err;
            }
            await passInput.waitFor({ state: 'visible', timeout: 25000 });
            await page.waitForTimeout(500);
            await reliableFill(emailInput, job.portalEmail);
            await page.waitForTimeout(450);
            await reliableFill(passInput, job.portalPassword);
            await page.waitForTimeout(500);
            await page.locator('button[type="submit"]:visible, button.blue-btn:visible, button:has-text("Login"):visible').first().click();
            await page.waitForTimeout(3500);
            const otpSingleDigitLoc = page.locator('input[maxlength="1"]:visible');
            const otpCombinedLoc = page.locator('input[name*="otp" i]:visible, input[id*="otp" i]:visible, input[placeholder*="OTP" i]:visible, input[maxlength="6"]:visible');
            const raceOutcome = async () => {
                const graceMs = env.HEADLESS_BROWSER === false ? 45000 : 25000;
                const deadline = Date.now() + graceMs;
                while (Date.now() < deadline) {
                    const url = page.url();
                    if (/mnjuser\/(homepage|profile)/i.test(url))
                        return 'SUCCESS';
                    const navVisible = await page.locator('a[href*="mnjuser"], .nI-gNb-drawer, .user-name').first().isVisible().catch(() => false);
                    if (navVisible)
                        return 'SUCCESS';
                    const hasSingleDigitOtp = (await otpSingleDigitLoc.count().catch(() => 0)) >= 4;
                    const hasCombinedOtp = await otpCombinedLoc.first().isVisible().catch(() => false);
                    if (hasSingleDigitOtp || hasCombinedOtp)
                        return 'OTP_REQUIRED';
                    const bodyLower = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
                    if (/otp|verification code|enter the code|sent to your email|sent to your mobile/i.test(bodyLower)) {
                        return 'OTP_REQUIRED';
                    }
                    if (/invalid.*password|incorrect|not registered|invalid details/i.test(bodyLower)) {
                        return 'INVALID_CREDENTIALS';
                    }
                    const titleLower = (await page.title().catch(() => '')).toLowerCase();
                    const isHardBlock = titleLower.includes('access denied') ||
                        bodyLower.includes('errors.edgesuite.net');
                    if (isHardBlock) {
                        return 'BLOCKED_OR_CAPTCHA';
                    }
                    const isCaptcha = bodyLower.includes('g-recaptcha') || bodyLower.includes('are you a human');
                    if (isCaptcha && env.HEADLESS_BROWSER !== false) {
                        return 'BLOCKED_OR_CAPTCHA';
                    }
                    await page.waitForTimeout(600);
                }
                return 'BLOCKED_OR_CAPTCHA';
            };
            const outcome = await raceOutcome();
            if (outcome === 'INVALID_CREDENTIALS') {
                throw new Error('INVALID_CREDENTIALS: Invalid Naukri email or password.');
            }
            if (outcome === 'BLOCKED_OR_CAPTCHA') {
                const shotPath = `/tmp/naukri_debug_${candidate.id}_${Date.now()}.png`;
                await page.screenshot({ path: shotPath, fullPage: true }).catch(() => { });
                await (0, shared_core_1.updateSetupSession)(redis, job.sessionId, { debugScreenshotPath: shotPath });
                throw new Error(`Blocked by Naukri WAF/CAPTCHA (debug screenshot: ${shotPath})`);
            }
            if (outcome === 'OTP_REQUIRED') {
                console.log(`[naukri-setup] otp required session=${job.sessionId} candidate=${candidate.id} url=${page.url()}`);
                const otp = await (0, shared_core_1.requestHumanRelay)(env.REDIS_URL, redis, supabase, job.sessionId, candidate.id, 'naukri', { promptType: 'OTP', label: 'Enter the OTP sent to your Naukri email or mobile number' }, 180000);
                console.log(`[naukri-setup] otp received session=${job.sessionId} candidate=${candidate.id} len=${otp.length}`);
                const digitBoxCount = await otpSingleDigitLoc.count().catch(() => 0);
                if (digitBoxCount >= 4) {
                    const digits = otp.replace(/\D/g, '');
                    console.log(`[naukri-setup] filling otp as ${digitBoxCount} single-digit boxes session=${job.sessionId}`);
                    const firstBox = otpSingleDigitLoc.first();
                    await firstBox.click({ timeout: 5000 }).catch(() => { });
                    await page.keyboard.type(digits, { delay: 60 }).catch(async () => {
                        // Fallback: fill each visible box directly with a strict timeout (no long retry loop).
                        for (let d = 0; d < Math.min(digitBoxCount, digits.length); d += 1) {
                            const box = otpSingleDigitLoc.nth(d);
                            await box.click({ timeout: 5000 }).catch(() => { });
                            await box.fill(digits[d] || '', { timeout: 5000 }).catch(() => { });
                        }
                    });
                    console.log(`[naukri-setup] otp digits filled session=${job.sessionId}`);
                }
                else {
                    console.log(`[naukri-setup] filling otp in single input session=${job.sessionId}`);
                    const combined = otpCombinedLoc.first();
                    await combined.click({ timeout: 5000 }).catch(() => { });
                    await combined.fill(otp, { timeout: 5000 }).catch(async () => {
                        await page.keyboard.type(otp, { delay: 60 }).catch(() => { });
                    });
                    console.log(`[naukri-setup] otp digits filled session=${job.sessionId}`);
                }
                const verifyBtn = page.locator('button:has-text("Verify"):visible, button:has-text("Submit"):visible, button[type="submit"]:visible').first();
                const verifyClicked = await verifyBtn.click({ timeout: 8000 }).then(() => true).catch(async () => {
                    await page.keyboard.press('Enter').catch(() => { });
                    return false;
                });
                console.log(`[naukri-setup] otp submitted, waiting for redirect session=${job.sessionId} clickedVerify=${verifyClicked}`);
                const deadline = Date.now() + 15000;
                let postOtpError = '';
                while (Date.now() < deadline) {
                    const currentUrl = page.url();
                    if (!/\/nlogin\/login/i.test(currentUrl) && /mnjuser|naukri\.com/i.test(currentUrl))
                        break;
                    if (/mnjuser\/(homepage|profile)/i.test(currentUrl))
                        break;
                    postOtpError = await page
                        .locator('.err-msg:visible, .error-msg:visible, .server-err:visible, [class*="error" i]:visible')
                        .first()
                        .innerText({ timeout: 500 })
                        .catch(() => '');
                    if (postOtpError.trim())
                        break;
                    await page.waitForTimeout(500);
                }
                console.log(`[naukri-setup] post-otp state session=${job.sessionId} url=${page.url()} title=${await page.title().catch(() => '')} error=${postOtpError.trim().slice(0, 200)}`);
            }
            // Final verification before profile sync or marking ACTIVE
            await (0, resilientGoto_1.resilientGoto)(page, 'https://www.naukri.com/mnjuser/profile', {
                waitUntil: 'commit',
                timeout: 60000,
                label: 'naukriSetupRunner:finalVerifyProfile',
            });
            await page.waitForTimeout(1500);
            const profileTitle = (await page.title().catch(() => '')).toLowerCase();
            if (profileTitle.includes('access denied')) {
                const shotPath = `/tmp/naukri_debug_${candidate.id}_${Date.now()}.png`;
                await page.screenshot({ path: shotPath, fullPage: true }).catch(() => { });
                await (0, shared_core_1.updateSetupSession)(redis, job.sessionId, { debugScreenshotPath: shotPath });
                throw new Error('Blocked by Naukri CDN (Access Denied)');
            }
            if (page.url().includes('/nlogin/') || page.url().includes('/registration/')) {
                const errBanner = await page
                    .locator('.err-container, .server-err, [class*="error" i]')
                    .first()
                    .innerText()
                    .catch(() => '');
                throw new Error(errBanner?.trim() || 'Naukri login could not be verified — check email/password or complete OTP.');
            }
        }
        // Fetch/sync existing Naukri profile+CV (download attempt -> profile DOM -> DB html fallback).
        try {
            const snap = await (0, naukriProfile_1.fetchNaukriProfileAndCv)(page, workingCandidate, { allowDownload: true });
            workingCandidate = await (0, naukriProfile_1.syncNaukriProfileToCandidate)(supabase, workingCandidate, snap);
            console.log('[candidate-cv] setup profile snapshot', JSON.stringify((0, naukriProfile_1.buildCandidateCvLogBlock)(workingCandidate, snap)));
        }
        catch (err) {
            console.warn('[candidate-cv] setup profile fetch failed:', err instanceof Error ? err.message : String(err));
        }
        await syncNaukriProfile(page, workingCandidate, tmpPdfPath || '', {
            desiredJobType: job.desiredJobType,
            desiredEmploymentType: job.desiredEmploymentType,
            preferredShift: job.preferredShift,
            companyName: job.companyName,
            designation: job.designation,
            degree: job.degree,
            university: job.university,
            passingYear: job.passingYear,
            projectTitle: job.projectTitle,
            projectClient: job.projectClient,
            projectStatus: job.projectStatus,
            projectFromYear: job.projectFromYear,
            projectFromMonth: job.projectFromMonth,
            projectDetails: job.projectDetails,
            profileSummary: job.profileSummary,
            itSkillName: job.itSkillName,
            itSkillExpYears: job.itSkillExpYears,
            gender: job.gender,
            dob: job.dob,
            languages: job.languages,
            currentIndustry: job.currentIndustry,
            department: job.department,
            roleCategory: job.roleCategory,
            preferredAnnualSalary: job.preferredAnnualSalary,
        });
        let stateJson = null;
        try {
            stateJson = JSON.stringify(await activeContext.storageState());
        }
        catch (stateErr) {
            console.warn('[worker-naukri] failed to capture storageState:', stateErr instanceof Error ? stateErr.message : String(stateErr));
        }
        if (!stateJson) {
            throw new Error('Failed to capture Naukri storage state after setup.');
        }
        const encryptedState = await (0, shared_core_1.encryptVaultText)(supabase, stateJson, env.DB_ENCRYPTION_SECRET);
        const encryptedPass = await (0, shared_core_1.encryptVaultText)(supabase, job.portalPassword, env.DB_ENCRYPTION_SECRET);
        await supabase
            .from('candidates')
            .update({
            naukri_status: 'ACTIVE',
            status: 'ACTIVE',
            encrypted_naukri_storage_state: encryptedState,
            encrypted_naukri_password: encryptedPass,
            encrypted_storage_state: encryptedState,
        })
            .eq('id', candidate.id);
        await redis.del(`autoshortlist:naukri-flag:${candidate.id}`).catch(() => { });
        await redis.set(`autoshortlist:naukri-reauthed-at:${candidate.id}`, String(Date.now()), 'EX', 7 * 86400).catch(() => { });
        await (0, shared_core_1.updateSetupSession)(redis, job.sessionId, {
            status: 'ACTIVE',
            prompt: null,
            error: null,
        });
        return { ok: true, status: 'ACTIVE' };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const url = page.url();
        const title = await page.title().catch(() => '');
        const bodySnippet = await page
            .evaluate(() => globalThis.document?.body?.innerText || '')
            .catch(() => '');
        console.error(`[worker-naukri] setup failed sessionId=${job.sessionId} candidateId=${candidate.id} mode=${job.mode} url=${url} title=${title} body=${bodySnippet.slice(0, 300).replace(/\s+/g, ' ')} error=${msg}`);
        const shotPath = `/tmp/naukri_debug_${candidate.id}_${Date.now()}.png`;
        await page.screenshot({ path: shotPath, fullPage: true }).catch(() => { });
        await supabase.from('candidates').update({ naukri_status: 'SETUP_FAILED' }).eq('id', candidate.id);
        await (0, shared_core_1.updateSetupSession)(redis, job.sessionId, {
            status: 'SETUP_FAILED',
            prompt: null,
            error: msg,
            debugScreenshotPath: fs_1.default.existsSync(shotPath) ? shotPath : undefined,
        });
        return { ok: false, status: 'SETUP_FAILED' };
    }
    finally {
        if (tmpPdfPath && fs_1.default.existsSync(tmpPdfPath)) {
            fs_1.default.unlinkSync(tmpPdfPath);
        }
        if (closeFallback) {
            await closeFallback().catch(() => { });
        }
        await activeContext.close().catch(() => { });
    }
}
//# sourceMappingURL=naukriSetupRunner.js.map