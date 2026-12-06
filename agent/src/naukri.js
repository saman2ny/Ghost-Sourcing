'use strict';

/**
 * Playwright automation helpers for Naukri.com:
 * - Session verification & single-attempt fallback login
 * - Pulling initial CV/profile content from Naukri into Supabase
 * - Unapplied job scouting from candidate keywords
 * - Tailored CV upload via #attachCV
 * - Answering both right-side chatbot drawers and center popup screening modals
 */

const fs = require('fs');
const path = require('path');
const { CONFIG } = require('./config');
const { answerScreeningQuestionWithGroq } = require('./groq');

async function detectVerificationChallenge(page) {
  const content = await page.content().catch(() => '');
  const lower = content.toLowerCase();
  return (
    lower.includes('enter otp') ||
    lower.includes('verify otp') ||
    lower.includes('captcha') ||
    lower.includes('g-recaptcha') ||
    lower.includes('are you a human')
  );
}

/**
 * Confirms the saved storageState is still valid; falls back to one password login if needed.
 * Never triggers infinite retries on OTP/CAPTCHA challenges.
 */
async function ensureNaukriLoggedIn(page, candidate) {
  await page.goto('https://www.naukri.com/mnjuser/profile', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForTimeout(2500);

  if (!page.url().includes('/nlogin/')) {
    return { ok: true };
  }

  console.log(`[${candidate.id}] Session expired; attempting single login...`);
  await page.goto('https://www.naukri.com/nlogin/login', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });

  if (await detectVerificationChallenge(page)) {
    return { ok: false, reason: 'OTP_OR_CAPTCHA_ON_LOGIN' };
  }

  const emailField = page.locator('#usernameField, input[placeholder*="Email" i], input[type="text"]').first();
  const passField = page.locator('#passwordField, input[type="password"]').first();
  const submitBtn = page.locator('button[type="submit"], button:has-text("Login")').first();

  await emailField.fill(candidate.naukri_email);
  await passField.fill(candidate.naukri_password);
  await submitBtn.click();
  await page.waitForTimeout(5000);

  if (await detectVerificationChallenge(page)) {
    return { ok: false, reason: 'OTP_OR_CAPTCHA_AFTER_SUBMIT' };
  }
  if (page.url().includes('/nlogin/')) {
    return { ok: false, reason: 'LOGIN_FAILED_REDIRECT' };
  }

  return { ok: true };
}

/**
 * Pulls the candidate's initial CV/profile sections from Naukri's profile page
 * so Supabase stores their real baseline CV before JD-specific tailoring.
 */
async function pullInitialCvFromNaukri(page, candidate) {
  await page.goto('https://www.naukri.com/mnjuser/profile', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForTimeout(3000);

  const profile = await page.evaluate(() => {
    const pickText = (selector) => {
      const el = document.querySelector(selector);
      return el ? el.innerText.trim() : '';
    };
    const pickAllText = (selector) =>
      Array.from(document.querySelectorAll(selector))
        .map((el) => el.innerText.trim())
        .filter(Boolean);

    return {
      headline: pickText('#lazyResumeHead, .resumeHeadline .widgetCont, [class*="resumeHeadline"]'),
      summary: pickText('#lazyProfileSummary, .profileSummary .widgetCont, [class*="profileSummary"]'),
      skills: pickAllText('#lazyKeySkills .chip, .keySkills .chip, [class*="keySkills"] span.chip'),
      employment: pickAllText('#lazyEmployment .card, .employment .card, [class*="employment"] [class*="item"]'),
      projects: pickAllText('#lazyProjects .card, .projects .card, [class*="projects"] [class*="item"]'),
      education: pickAllText('#lazyEducation .card, .education .card, [class*="education"] [class*="item"]'),
    };
  });

  const escape = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const skills = profile.skills.length
    ? profile.skills
    : Array.isArray(candidate.approved_keywords)
      ? candidate.approved_keywords
      : [];

  const experienceBlocks = [...profile.employment, ...profile.projects, ...profile.education];
  const projectsHtml = experienceBlocks.length
    ? experienceBlocks.map((item) => `<div class="project-item"><p>${escape(item)}</p></div>`).join('')
    : '<div class="project-item"><p>Profile imported from Naukri</p></div>';

  const template = fs.existsSync(CONFIG.defaultCvTemplatePath)
    ? fs.readFileSync(CONFIG.defaultCvTemplatePath, 'utf8')
    : '<html><body><h1>{{FULL_NAME}}</h1><p>{{HEADLINE}}</p><p>{{SUMMARY}}</p><p>{{SKILLS}}</p><div>{{PROJECTS}}</div></body></html>';

  return template
    .replace(/\{\{FULL_NAME\}\}/g, escape(candidate.full_name))
    .replace(/\{\{EMAIL\}\}/g, escape(candidate.email))
    .replace(/\{\{LOCATION\}\}/g, escape(candidate.current_location || ''))
    .replace(/\{\{HEADLINE\}\}/g, escape(profile.headline || candidate.total_experience || 'Software Professional'))
    .replace(/\{\{SUMMARY\}\}/g, escape(profile.summary || 'Candidate profile imported from Naukri.'))
    .replace(/\{\{SKILLS\}\}/g, skills.map(escape).join(' &bull; '))
    .replace(/\{\{PROJECTS\}\}/g, projectsHtml);
}

/**
 * Scouts up to CONFIG.maxJdsPerCandidate unapplied JDs matching approved_keywords and location.
 */
async function scoutUnappliedJobs(page, candidate, appliedSet) {
  const keywords = (candidate.approved_keywords || []).slice(0, 4).join(' ');
  const location = candidate.current_location || '';
  const searchSlug = encodeURIComponent(keywords.trim().replace(/\s+/g, '-').toLowerCase() || 'software-developer');
  const locSlug = encodeURIComponent(location.trim().replace(/\s+/g, '-').toLowerCase());

  const baseSearchUrl = locSlug
    ? `https://www.naukri.com/${searchSlug}-jobs-in-${locSlug}`
    : `https://www.naukri.com/${searchSlug}-jobs`;

  const discovered = [];
  const seenIds = new Set();

  for (let pageNum = 1; pageNum <= 3 && discovered.length < CONFIG.maxJdsPerCandidate; pageNum += 1) {
    const pagedUrl = pageNum === 1 ? baseSearchUrl : `${baseSearchUrl}-${pageNum}`;
    await page.goto(pagedUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3000);

    const cards = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll('article.jobTuple, div.srp-jobtuple-wrapper, div.cust-job-tuple'));
      return nodes.map((el) => {
        const titleEl = el.querySelector('a.title, a[class*="title"]');
        const companyEl = el.querySelector('a.comp-name, a[class*="subTitle"], span.comp-name');
        return {
          naukriJobId: el.getAttribute('data-job-id') || '',
          jobTitle: titleEl ? titleEl.textContent.trim() : '',
          companyName: companyEl ? companyEl.textContent.trim() : '',
          jobUrl: titleEl ? titleEl.getAttribute('href') || '' : '',
        };
      });
    });

    if (!cards.length) break;

    for (const card of cards) {
      if (discovered.length >= CONFIG.maxJdsPerCandidate) break;
      if (!card.jobUrl) continue;

      let jobId = card.naukriJobId;
      if (!jobId) {
        const match = card.jobUrl.match(/(\d{6,})/);
        jobId = match ? match[1] : '';
      }
      if (!jobId || appliedSet.has(jobId) || seenIds.has(jobId)) continue;

      const fullUrl = card.jobUrl.startsWith('http')
        ? card.jobUrl
        : `https://www.naukri.com${card.jobUrl.startsWith('/') ? '' : '/'}${card.jobUrl}`;

      seenIds.add(jobId);
      discovered.push({
        naukriJobId: jobId,
        jobTitle: card.jobTitle || 'Untitled Role',
        companyName: card.companyName || 'Unknown Company',
        jobUrl: fullUrl,
      });
    }
  }

  return discovered;
}

/**
 * Uploads the tailored PDF buffer to the candidate's Naukri profile via #attachCV.
 */
async function uploadTailoredCvToProfile(page, pdfBuffer, candidateId, jobId) {
  const tmpUploadPath = path.join('/tmp', `upload_${candidateId}_${jobId}_${Date.now()}.pdf`);
  fs.writeFileSync(tmpUploadPath, pdfBuffer);

  try {
    await page.goto('https://www.naukri.com/mnjuser/profile', {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await page.waitForTimeout(2000);

    const fileInput = page.locator('#attachCV');
    await fileInput.waitFor({ state: 'attached', timeout: 15000 });
    await fileInput.setInputFiles(tmpUploadPath);
    await page.waitForTimeout(3500);
  } finally {
    if (fs.existsSync(tmpUploadPath)) {
      fs.unlinkSync(tmpUploadPath);
    }
  }
}

/**
 * Handles both right-side chatbot drawers and center popup screening modals.
 * Uses deterministic candidate fields first, and Groq + candidate CV for technical/JD questions.
 */
async function answerScreeningPrompts(page, candidate, initialCvText = '', jdText = '') {
  const containerSelector = [
    'div.chatbot_Drawer',
    'div[class*="chatbot"]',
    'div[class*="apply-drawer"]',
    'div.ltCont',
    'div[role="dialog"]',
    'div[class*="questionnaire"]',
  ].join(', ');

  const container = page.locator(containerSelector).first();
  if (!(await container.isVisible({ timeout: 4000 }).catch(() => false))) return;

  for (let step = 0; step < 10; step += 1) {
    if (!(await container.isVisible({ timeout: 1500 }).catch(() => false))) break;

    const promptText = (await container.innerText().catch(() => '')).trim();
    const lower = promptText.toLowerCase();

    // Collect any visible radio/checkbox labels or <select> options
    const optionLabels = await container
      .locator('label, span.option-text, div[class*="option"]')
      .allInnerTexts()
      .then((list) => list.map((t) => t.trim()).filter(Boolean))
      .catch(() => []);

    let textAnswer = '';
    let selectedOption = null;

    if (lower.includes('ctc') || lower.includes('salary') || lower.includes('compensation')) {
      textAnswer = candidate.expected_ctc || '6 LPA';
    } else if (lower.includes('notice')) {
      textAnswer = candidate.notice_period || 'Immediate';
    } else if (lower.includes('location') || lower.includes('city') || lower.includes('relocat')) {
      textAnswer = candidate.current_location || 'Bengaluru';
    } else if (lower.includes('total experience') || lower.includes('overall experience')) {
      textAnswer = candidate.total_experience || '1';
    } else {
      // Technical, keyword, or JD-specific question: answer strictly from CV + profile via Groq
      const aiReply = await answerScreeningQuestionWithGroq(
        promptText.slice(0, 1000),
        optionLabels.slice(0, 12),
        candidate,
        initialCvText,
        jdText
      ).catch(() => ({ textAnswer: candidate.total_experience || '1', selectedOption: null }));

      textAnswer = aiReply.textAnswer;
      selectedOption = aiReply.selectedOption;
    }

    const input = container.locator('input[type="text"], input[type="number"], textarea, div[contenteditable="true"]').last();
    const selectEl = container.locator('select').first();

    if (await input.isVisible({ timeout: 1000 }).catch(() => false)) {
      await input.fill(textAnswer);
    } else if (await selectEl.isVisible({ timeout: 800 }).catch(() => false)) {
      await selectEl.selectOption({ index: 1 }).catch(() => {});
    } else if (optionLabels.length > 0) {
      const target = selectedOption
        ? container.locator(`label:has-text("${selectedOption.replace(/"/g, '')}")`).first()
        : container.locator('label, input[type="radio"]').first();
      await target.click().catch(async () => {
        await container.locator('label, input[type="radio"]').first().click().catch(() => {});
      });
    } else {
      break;
    }

    const submitBtn = container
      .locator('button:has-text("Save"), button:has-text("Submit"), button:has-text("Next"), button:has-text("Send"), div.sendMsg')
      .first();

    if (await submitBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await submitBtn.click().catch(() => {});
    } else if (await input.isVisible({ timeout: 500 }).catch(() => false)) {
      await input.press('Enter').catch(() => {});
    }

    await page.waitForTimeout(1500);
  }
}

module.exports = {
  ensureNaukriLoggedIn,
  pullInitialCvFromNaukri,
  scoutUnappliedJobs,
  uploadTailoredCvToProfile,
  answerScreeningPrompts,
};
