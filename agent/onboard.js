'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const dotenv = require('dotenv');
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
const { pullInitialCvFromNaukri } = require('./src/naukri');

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const REQUIRED_ENV = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DB_ENCRYPTION_SECRET'];
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eqIndex = token.indexOf('=');
    if (eqIndex !== -1) {
      const k = token.slice(2, eqIndex);
      const v = token.slice(eqIndex + 1);
      args[k] = v;
    } else {
      const k = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[k] = next;
        i += 1;
      } else {
        args[k] = 'true';
      }
    }
  }
  return args;
}

function askQuestion(rl, promptText, defaultValue = '') {
  return new Promise((resolve) => {
    const suffix = defaultValue ? ` [${defaultValue}]` : '';
    rl.question(`${promptText}${suffix}: `, (answer) => {
      const trimmed = answer.trim();
      resolve(trimmed || defaultValue);
    });
  });
}

async function promptMissingFields(args) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const instituteId = args['institute-id'] || await askQuestion(rl, 'Institute UUID');
    const fullName = args['full-name'] || await askQuestion(rl, 'Candidate Full Name');
    const email = args.email || await askQuestion(rl, 'Candidate Email (unique)');
    const naukriEmail = args['naukri-email'] || await askQuestion(rl, 'Naukri Login Email', email);
    const naukriPassword = args['naukri-password'] || await askQuestion(rl, 'Naukri Password (plaintext, encrypted before storage)');
    const keywordsRaw = args.keywords || await askQuestion(rl, 'Approved Keywords (comma-separated, e.g. Node.js,React,PostgreSQL)');
    const noticePeriod = args['notice-period'] || await askQuestion(rl, 'Notice Period (e.g. Immediate / 15 Days / 30 Days)', 'Immediate');
    const expectedCtc = args['expected-ctc'] || await askQuestion(rl, 'Expected CTC (e.g. 6 LPA)', '6 LPA');
    const currentLocation = args.location || await askQuestion(rl, 'Current Location (e.g. Bengaluru)', 'Bengaluru');
    const totalExperience = args.experience || await askQuestion(rl, 'Total Experience (e.g. 1 Year)', '1 Year');
    const cvTemplatePath = args['cv-template'] || path.resolve(__dirname, 'templates/base_cv.html');

    return {
      instituteId,
      fullName,
      email,
      naukriEmail,
      naukriPassword,
      approvedKeywords: keywordsRaw
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
      noticePeriod,
      expectedCtc,
      currentLocation,
      totalExperience,
      cvTemplatePath,
    };
  } finally {
    rl.close();
  }
}

async function captureNaukriSessionAndCv(candidate) {
  console.log('\nLaunching visible Chromium browser for Naukri login...');
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const context = await browser.newContext({
    viewport: { width: 1366, height: 820 },
  });

  try {
    const page = await context.newPage();
    await page.goto('https://www.naukri.com/nlogin/login', {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });

    // Best-effort prefill of login fields; user can complete or verify in the visible window.
    try {
      const emailInput = page.locator('#usernameField, input[placeholder*="Email" i], input[type="text"]').first();
      const passInput = page.locator('#passwordField, input[type="password"]').first();
      if (await emailInput.isVisible({ timeout: 5000 })) {
        await emailInput.fill(candidate.naukriEmail);
      }
      if (await passInput.isVisible({ timeout: 5000 })) {
        await passInput.fill(candidate.naukriPassword);
      }
    } catch (_) {
      // Ignore prefill errors; user can type directly in the browser.
    }

    console.log('Please complete login in the opened browser window (ensure MFA/2FA is disabled).');
    console.log('Waiting up to 5 minutes for authenticated Naukri session...');

    await page.waitForFunction(
      () => {
        const url = window.location.href;
        return (
          url.includes('/mnjuser/') ||
          (url.includes('naukri.com') && !url.includes('/nlogin/'))
        );
      },
      { timeout: 300000, polling: 1500 }
    );

    // Pull initial CV/profile from Naukri and capture storageState
    const pulledCvHtml = await pullInitialCvFromNaukri(page, {
      full_name: candidate.fullName,
      email: candidate.email,
      current_location: candidate.currentLocation,
      total_experience: candidate.totalExperience,
      approved_keywords: candidate.approvedKeywords,
    });

    const storageState = await context.storageState();
    console.log('Captured Naukri storageState and initial CV successfully.');
    return {
      storageStateJson: JSON.stringify(storageState),
      pulledCvHtml,
    };
  } finally {
    await context.close();
    await browser.close();
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const candidate = await promptMissingFields(args);

  if (!candidate.instituteId || !candidate.fullName || !candidate.email || !candidate.naukriEmail || !candidate.naukriPassword) {
    console.error('Error: institute-id, full-name, email, naukri-email, and naukri-password are required.');
    process.exit(1);
  }

  const { storageStateJson, pulledCvHtml } = await captureNaukriSessionAndCv(candidate);
  const baseCvHtml = pulledCvHtml || (
    candidate.cvTemplatePath && fs.existsSync(candidate.cvTemplatePath)
      ? fs.readFileSync(candidate.cvTemplatePath, 'utf8')
      : null
  );

  console.log('Encrypting credentials and upserting candidate into Supabase...');
  const { data, error } = await supabase.rpc('upsert_candidate_encrypted', {
    p_institute_id: candidate.instituteId,
    p_full_name: candidate.fullName,
    p_email: candidate.email,
    p_naukri_email: candidate.naukriEmail,
    p_naukri_password: candidate.naukriPassword,
    p_storage_state: storageStateJson,
    p_approved_keywords: candidate.approvedKeywords,
    p_base_cv_html: baseCvHtml,
    p_notice_period: candidate.noticePeriod,
    p_expected_ctc: candidate.expectedCtc,
    p_current_location: candidate.currentLocation,
    p_total_experience: candidate.totalExperience,
    p_secret: process.env.DB_ENCRYPTION_SECRET,
  });

  if (error) {
    console.error('Supabase upsert failed:', error.message);
    process.exit(1);
  }

  console.log(`Candidate onboarded successfully. Candidate ID: ${data}`);
}

main().catch((err) => {
  console.error('Onboarding failed:', err);
  process.exit(1);
});
