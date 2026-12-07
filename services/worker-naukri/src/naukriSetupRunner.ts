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
  validateNaukriProfile,
} from '@autoshortlist/shared-core';

export interface NaukriSetupJob {
  sessionId: string;
  candidateId: string;
  mode: 'CREATE_NEW_ACCOUNT' | 'CONNECT_EXISTING_ACCOUNT';
  portalEmail: string;
  portalPassword: string;
  desiredJobType?: string[];
  desiredEmploymentType?: string[];
  preferredShift?: string;
  companyName?: string;
  designation?: string;
  degree?: string;
  university?: string;
  passingYear?: string;
  projectTitle?: string;
  projectClient?: string;
  projectStatus?: 'In progress' | 'Finished';
  projectFromYear?: string;
  projectFromMonth?: string;
  projectDetails?: string;
  profileSummary?: string;
  itSkillName?: string;
  itSkillExpYears?: string;
  gender?: string;
  dob?: string;
  languages?: string;
  currentIndustry?: string;
  department?: string;
  roleCategory?: string;
  preferredAnnualSalary?: string;
}

async function renderMasterPdfToTmp(baseCvHtml: string | null, candidate: CandidateRow): Promise<string> {
  const html =
    baseCvHtml ||
    `<html><body style="font-family:Arial,sans-serif;padding:24px;"><h1>${candidate.locked_full_name}</h1><p>${(candidate.target_roles || []).join(', ')}</p><p>Skills: ${(candidate.approved_keywords || []).join(', ')}</p></body></html>`;
  const tmpPath = path.join('/tmp', `Master_CV_${candidate.id}.pdf`);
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

async function getDomMaxLength(page: Page, selector: string): Promise<number | null> {
  try {
    const val = await page.locator(selector).first().getAttribute('maxlength', { timeout: 2500 });
    if (!val) return null;
    const num = Number(val);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export async function syncNaukriProfile(
  page: Page,
  candidate: CandidateRow,
  masterPdfPath: string,
  careerPrefs?: {
    desiredJobType?: string[];
    desiredEmploymentType?: string[];
    preferredShift?: string;
    companyName?: string;
    designation?: string;
    degree?: string;
    university?: string;
    passingYear?: string;
    projectTitle?: string;
    projectClient?: string;
    projectStatus?: 'In progress' | 'Finished';
    projectFromYear?: string;
    projectFromMonth?: string;
    projectDetails?: string;
    profileSummary?: string;
    itSkillName?: string;
    itSkillExpYears?: string;
    gender?: string;
    dob?: string;
    languages?: string;
    currentIndustry?: string;
    department?: string;
    roleCategory?: string;
    preferredAnnualSalary?: string;
  }
): Promise<void> {
  await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);

  const [domHeadlineMax, domSummaryMax, domProjectMax] = await Promise.all([
    getDomMaxLength(page, 'textarea[id*="headline" i], input[id*="headline" i]'),
    getDomMaxLength(page, 'textarea[id*="summary" i], textarea[name*="summary" i]'),
    getDomMaxLength(page, 'textarea[id*="project" i], textarea[id*="details" i]'),
  ]);

  const savedProfile = ((candidate.cv_rating_breakdown as Record<string, unknown>)?.naukriProfile || {}) as {
    resumeHeadline?: string;
    profileSummary?: string;
    keySkills?: string[];
    employments?: Array<{ company?: string; designation?: string; isCurrent?: boolean; employmentType?: string; jobProfile?: string }>;
    educations?: Array<{ education?: string; university?: string; course?: string; specialization?: string; courseType?: string }>;
    itSkills?: Array<{ name?: string; version?: string; lastUsed?: string; expYears?: string; expMonths?: string }>;
    projects?: Array<{ title?: string; client?: string; status?: string; details?: string }>;
    accomplishments?: {
      onlineProfiles?: Array<{ socialProfile?: string; url?: string; description?: string }>;
      certifications?: Array<{ name?: string; completionId?: string; url?: string }>;
    };
  };

  const payload = validateNaukriProfile({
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
      await attachInput.setInputFiles(masterPdfPath).catch(() => {});
      await page.waitForTimeout(1500);
    }
  }

  // Resume Headline
  const headlineBtn = page.locator('#lazyResumeHead .edit, [data-ga-track*="headline" i]').first();
  if ((await headlineBtn.count().catch(() => 0)) > 0) {
    await headlineBtn.click().catch(() => {});
    const box = page.locator('#resumeHeadlineTxt, textarea[id*="headline" i]').first();
    if (await box.isVisible({ timeout: 3000 }).catch(() => false)) {
      await box.fill(finalHeadline);
      await page.locator('button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }

  // Key Skills (repeatable chips)
  const skillsBtn = page.locator('#lazyKeySkills .edit, [data-ga-track*="key_skills" i]').first();
  if ((await skillsBtn.count().catch(() => 0)) > 0) {
    await skillsBtn.click().catch(() => {});
    const skillInput = page.locator('#keySkillSugg, input[placeholder*="skill" i]').first();
    if (await skillInput.isVisible({ timeout: 3000 }).catch(() => false)) {
      for (const skill of finalSkills) {
        await skillInput.fill(skill);
        await skillInput.press('Enter').catch(() => {});
        await page.waitForTimeout(120);
      }
      await page.locator('#saveKeySkills, button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }

  // Profile Summary (<= 950 chars)
  const sumBtn = page.locator('#lazyProfileSummary .edit').first();
  if ((await sumBtn.count().catch(() => 0)) > 0) {
    await sumBtn.click().catch(() => {});
    const sumBox = page.locator('#profileSummaryTxt, textarea[id*="summary" i]').first();
    if (await sumBox.isVisible({ timeout: 3000 }).catch(() => false)) {
      await sumBox.fill(payload.summary);
      await page.locator('button:has-text("Save")').first().click().catch(() => {});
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
    if (!emp.company) continue;
    const empBtn = page.locator('#lazyEmployment a:has-text("Add"), #lazyEmployment .edit, [data-ga-track*="employment" i]').first();
    if ((await empBtn.count().catch(() => 0)) > 0) {
      await empBtn.click().catch(() => {});
      await page.waitForTimeout(800);
      await page.locator('#companySugg, input[placeholder*="company" i]').first().fill(emp.company).catch(() => {});
      if (emp.designation) {
        await page.locator('#designationSugg, input[placeholder*="designation" i]').first().fill(emp.designation).catch(() => {});
      }
      await page.locator('#jobDescription, textarea[id*="job" i]').first().fill(emp.jobProfile || payload.summary).catch(() => {});
      await page.locator('#submitEmployment, button:has-text("Save")').first().click().catch(() => {});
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
      await eduBtn.click().catch(() => {});
      await page.waitForTimeout(800);
      if (edu.university) {
        await page.locator('#institute, input[placeholder*="institute" i], input[placeholder*="university" i]').first().fill(edu.university).catch(() => {});
      }
      await page.locator('#saveEducation, button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }

  // Projects (#lazyProject - repeatable)
  const projectsToSync = savedProfile.projects?.length
    ? savedProfile.projects
    : (careerPrefs?.projectTitle ? [{ title: careerPrefs.projectTitle, client: careerPrefs.projectClient, status: careerPrefs.projectStatus, details: careerPrefs.projectDetails }] : []);
  for (const proj of projectsToSync) {
    if (!proj.title) continue;
    const projBtn = page.locator('#lazyProject a:has-text("Add"), #lazyProject .edit, [data-ga-track*="project" i]').first();
    if ((await projBtn.count().catch(() => 0)) > 0) {
      await projBtn.click().catch(() => {});
      await page.waitForTimeout(800);
      await page.locator('input[placeholder*="project title" i]').first().fill(proj.title).catch(() => {});
      if (proj.client) {
        await page.locator('input[placeholder*="client" i]').first().fill(proj.client).catch(() => {});
      }
      if (proj.status) {
        await page.locator(`label:has-text("${proj.status}")`).first().click().catch(() => {});
      }
      await page.locator('textarea[placeholder*="Type here" i], textarea[id*="project" i]').first().fill(proj.details || payload.projectDetails).catch(() => {});
      await page.locator('button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(800);
    }
  }

  // IT Skills (#lazyItskills - repeatable)
  const itSkillsToSync = savedProfile.itSkills?.length
    ? savedProfile.itSkills
    : (careerPrefs?.itSkillName ? [{ name: careerPrefs.itSkillName, version: '', expYears: careerPrefs.itSkillExpYears || '2' }] : []);
  for (const sk of itSkillsToSync) {
    if (!sk.name) continue;
    const itBtn = page.locator('#lazyItskills a:has-text("Add"), #lazyItskills .edit').first();
    if ((await itBtn.count().catch(() => 0)) > 0) {
      await itBtn.click().catch(() => {});
      await page.waitForTimeout(700);
      await page.locator('#itSkillSugg, input[placeholder*="skill" i]').first().fill(sk.name).catch(() => {});
      if (sk.version) await page.locator('#version').first().fill(sk.version).catch(() => {});
      await page.locator('#saveITSkills, button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(700);
    }
  }

  // Accomplishments (#lazyAccomplishments - Online profiles & Certifications)
  for (const op of savedProfile.accomplishments?.onlineProfiles || []) {
    if (!op.socialProfile || !op.url) continue;
    const opBtn = page.locator('#lazyAccomplishments a:has-text("Add"), [data-ga-track*="online_profile" i]').first();
    if ((await opBtn.count().catch(() => 0)) > 0) {
      await opBtn.click().catch(() => {});
      await page.waitForTimeout(700);
      await page.locator('input[placeholder*="social" i], input[aria-label*="Social profile name" i]').first().fill(op.socialProfile).catch(() => {});
      await page.locator('input[aria-label*="Social profile URL" i], input[type="url"]').first().fill(op.url).catch(() => {});
      await page.locator('button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(700);
    }
  }
  for (const cert of savedProfile.accomplishments?.certifications || []) {
    if (!cert.name) continue;
    const certBtn = page.locator('[data-ga-track*="certification" i], #lazyAccomplishments a:has-text("Add")').last();
    if ((await certBtn.count().catch(() => 0)) > 0) {
      await certBtn.click().catch(() => {});
      await page.waitForTimeout(700);
      await page.locator('input[placeholder*="certification name" i]').first().fill(cert.name).catch(() => {});
      if (cert.url) await page.locator('input[placeholder*="Certificate URL" i]').first().fill(cert.url).catch(() => {});
      await page.locator('button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(700);
    }
  }

  // Personal Details (#lazyPersonalDetails)
  if (careerPrefs?.gender || careerPrefs?.dob) {
    const pdBtn = page.locator('#lazyPersonalDetails .edit, [data-ga-track*="personal_details" i]').first();
    if ((await pdBtn.count().catch(() => 0)) > 0) {
      await pdBtn.click().catch(() => {});
      await page.waitForTimeout(700);
      if (careerPrefs.gender) {
        await page.locator(`label:has-text("${careerPrefs.gender}")`).first().click().catch(() => {});
      }
      await page.locator('button:has-text("Save")').first().click().catch(() => {});
      await page.waitForTimeout(700);
    }
  }

  // Career Profile (Industry, Department, Role Category, Job Type, Employment Type, Max 3 Roles, Max 10 Locations, Salary, Shift)
  const careerBtn = page.locator('#lazyDesiredProfile .edit, [data-ga-track*="desired_profile" i]').first();
  if ((await careerBtn.count().catch(() => 0)) > 0) {
    await careerBtn.click().catch(() => {});
    await page.waitForTimeout(800);

    if (careerPrefs?.currentIndustry) {
      await page.locator('input[placeholder*="industry" i]').first().fill(careerPrefs.currentIndustry).catch(() => {});
    }
    if (careerPrefs?.department) {
      await page.locator('input[placeholder*="department" i]').first().fill(careerPrefs.department).catch(() => {});
    }
    if (careerPrefs?.roleCategory) {
      await page.locator('input[placeholder*="role category" i]').first().fill(careerPrefs.roleCategory).catch(() => {});
    }
    if (careerPrefs?.preferredAnnualSalary) {
      await page.locator('input[placeholder*="salary" i], input[id*="salary" i]').first().fill(careerPrefs.preferredAnnualSalary).catch(() => {});
    }

    for (const jt of careerPrefs?.desiredJobType || ['Permanent']) {
      await page.locator(`label:has-text("${jt}")`).first().click().catch(() => {});
    }
    for (const et of careerPrefs?.desiredEmploymentType || ['Full time']) {
      await page.locator(`label:has-text("${et}")`).first().click().catch(() => {});
    }

    const roleInput = page.locator('input[placeholder*="preferred job role" i]').first();
    if (await roleInput.isVisible({ timeout: 2000 }).catch(() => false)) {
      for (const r of payload.preferredJobRoles.slice(0, 3)) {
        await roleInput.fill(r);
        await roleInput.press('Enter').catch(() => {});
        await page.waitForTimeout(150);
      }
    }

    const locInput = page.locator('input[placeholder*="location preferences" i]').first();
    if (await locInput.isVisible({ timeout: 2000 }).catch(() => false)) {
      for (const l of payload.preferredWorkLocations.slice(0, 10)) {
        await locInput.fill(l);
        await locInput.press('Enter').catch(() => {});
        await page.waitForTimeout(150);
      }
    }

    const shift = careerPrefs?.preferredShift || 'Day';
    await page.locator(`button:has-text("${shift}"), label:has-text("${shift}")`).first().click().catch(() => {});
    await page.locator('button:has-text("Save")').first().click().catch(() => {});
    await page.waitForTimeout(800);
  }

  // Assert zero .err-msg validation errors
  const errCount = await page.locator('.err-msg:visible').count().catch(() => 0);
  if (errCount > 0) {
    const errText = await page.locator('.err-msg:visible').first().innerText().catch(() => 'Validation error');
    throw new Error(`Naukri profile validation error: ${errText}`);
  }
}

export async function runNaukriSetup(
  env: AppEnv,
  supabase: SupabaseClient,
  redis: Redis,
  context: BrowserContext,
  candidate: CandidateRow,
  job: NaukriSetupJob
): Promise<{ ok: boolean; status: string }> {
  const page = await context.newPage();
  let tmpPdfPath: string | null = null;

  try {
    tmpPdfPath = await renderMasterPdfToTmp(candidate.base_cv_html, candidate);

    if (job.mode === 'CREATE_NEW_ACCOUNT') {
      await page.goto('https://www.naukri.com/registration/createAccount', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      });

      await page.locator('#name, input[name="name"]').first().fill(candidate.locked_full_name).catch(() => {});
      await page.locator('#email, input[name="email"]').first().fill(job.portalEmail).catch(() => {});
      await page.locator('#password, input[name="password"]').first().fill(job.portalPassword).catch(() => {});

      const phone = candidate.phone || (await requestHumanRelay(
        env.REDIS_URL,
        redis,
        supabase,
        job.sessionId,
        candidate.id,
        'naukri',
        { promptType: 'FIELD', label: 'Enter 10-digit Mobile Number for Naukri Registration' }
      ));
      await page.locator('#mobile, input[name="mobile"]').first().fill(phone).catch(() => {});

      const workSelector = candidate.work_status === 'FRESHER' ? '[data-val="fresher"]' : '[data-val="exp"]';
      await page.locator(workSelector).first().click().catch(() => {});

      const resumeInput = page.locator('input[type="file"]').first();
      if ((await resumeInput.count().catch(() => 0)) > 0) {
        await resumeInput.setInputFiles(tmpPdfPath).catch(() => {});
      }

      await page.locator('button[type="submit"], button:has-text("Register")').first().click().catch(() => {});
      await page.waitForTimeout(2500);

      // Check for SMS OTP prompt
      const otpInput = page.locator('input[name*="otp" i], input[placeholder*="OTP" i], input[id*="otp" i]').first();
      if (await otpInput.isVisible({ timeout: 5000 }).catch(() => false)) {
        const otp = await requestHumanRelay(
          env.REDIS_URL,
          redis,
          supabase,
          job.sessionId,
          candidate.id,
          'naukri',
          { promptType: 'OTP', label: 'Enter Naukri SMS OTP' }
        );
        await otpInput.fill(otp);
        await page.locator('button:has-text("Verify"), button[type="submit"]').first().click().catch(() => {});
        await page.waitForTimeout(2500);
      }
    } else {
      await page.goto('https://www.naukri.com/nlogin/login', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      });

      await page.locator('#usernameField, input[placeholder*="Email" i]').first().fill(job.portalEmail).catch(() => {});
      await page.locator('#passwordField, input[type="password"]').first().fill(job.portalPassword).catch(() => {});
      await page.locator('button[type="submit"], button:has-text("Login")').first().click().catch(() => {});
      await page.waitForTimeout(2500);

      const otpInput = page.locator('input[name*="otp" i], input[placeholder*="OTP" i]').first();
      if (await otpInput.isVisible({ timeout: 4000 }).catch(() => false)) {
        const otp = await requestHumanRelay(
          env.REDIS_URL,
          redis,
          supabase,
          job.sessionId,
          candidate.id,
          'naukri',
          { promptType: 'OTP', label: 'Enter Naukri Login OTP' }
        );
        await otpInput.fill(otp);
        await page.locator('button:has-text("Verify"), button[type="submit"]').first().click().catch(() => {});
        await page.waitForTimeout(2500);
      }

      // Verify login actually succeeded before syncing profile or marking ACTIVE
      await page.goto('https://www.naukri.com/mnjuser/profile', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      });
      await page.waitForTimeout(1500);
      const profileTitle = (await page.title().catch(() => '')).toLowerCase();
      if (profileTitle.includes('access denied')) {
        throw new Error('Blocked by Naukri CDN (Access Denied)');
      }
      if (page.url().includes('/nlogin/') || page.url().includes('/registration/')) {
        const errBanner = await page
          .locator('.err-container, .server-err, [class*="error" i]')
          .first()
          .innerText()
          .catch(() => '');
        throw new Error(
          errBanner?.trim() || 'Naukri login could not be verified — check email/password or complete OTP.'
        );
      }
    }

    await syncNaukriProfile(page, candidate, tmpPdfPath, {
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

    const stateJson = JSON.stringify(await context.storageState());
    const encryptedState = await encryptVaultText(supabase, stateJson, env.DB_ENCRYPTION_SECRET);
    const encryptedPass = await encryptVaultText(supabase, job.portalPassword, env.DB_ENCRYPTION_SECRET);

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

    await updateSetupSession(redis, job.sessionId, {
      status: 'ACTIVE',
      prompt: null,
      error: null,
    });

    return { ok: true, status: 'ACTIVE' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await supabase.from('candidates').update({ naukri_status: 'SETUP_FAILED' }).eq('id', candidate.id);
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
