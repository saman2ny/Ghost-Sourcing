'use strict';

/**
 * BullMQ Queue, daily 9:00 AM IST Job Scheduler, and 4-lane Playwright Worker.
 * Each candidate runs in an isolated incognito browser context with sticky proxy routing.
 */

const { Queue, Worker } = require('bullmq');
const { chromium } = require('playwright');
const {
  CONFIG,
  redisConnection,
  supabase,
  mailTransporter,
  getIstDateString,
  pickStickyProxy,
} = require('./config');
const { tailorResumeWithGroq } = require('./groq');
const { extractPlainTextFromHtml, buildTailoredHtml, renderTailoredPdfBuffer } = require('./pdf');
const {
  ensureNaukriLoggedIn,
  pullInitialCvFromNaukri,
  scoutUnappliedJobs,
  uploadTailoredCvToProfile,
  answerScreeningPrompts,
} = require('./naukri');

const ghostQueue = new Queue(CONFIG.queueName, { connection: redisConnection });

let sharedBrowserPromise = null;

async function getBrowser() {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-blink-features=AutomationControlled',
      ],
    });
  }
  return sharedBrowserPromise;
}

function randomDelayMs() {
  return Math.floor(Math.random() * (CONFIG.maxDelayMs - CONFIG.minDelayMs + 1)) + CONFIG.minDelayMs;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function sendApplicationReceipt(candidate, job, fitScore, pdfBuffer) {
  if (!mailTransporter) return;

  await mailTransporter.sendMail({
    from: process.env.SMTP_USER || 'no-reply@autoshortlist.local',
    to: candidate.email,
    subject: `[AutoShortlist] Applied: ${job.jobTitle} at ${job.companyName} (Fit: ${fitScore}%)`,
    text: [
      `Candidate: ${candidate.full_name} (${candidate.email})`,
      `Job Title: ${job.jobTitle}`,
      `Company: ${job.companyName}`,
      `Fit Score: ${fitScore}/100`,
      `Naukri URL: ${job.jobUrl}`,
      '',
      '--- Full Job Description ---',
      job.jdText || 'N/A',
    ].join('\n'),
    attachments: [
      {
        filename: `${candidate.full_name.replace(/\s+/g, '_')}_${job.naukriJobId}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  });
}

async function sendAdminAlert(subject, body) {
  if (!mailTransporter || !CONFIG.adminAlertEmail) return;
  await mailTransporter
    .sendMail({
      from: process.env.SMTP_USER || 'no-reply@autoshortlist.local',
      to: CONFIG.adminAlertEmail,
      subject,
      text: body,
    })
    .catch((err) => console.error('[Alert] Failed to send admin email:', err.message));
}

/**
 * Fetches all ACTIVE candidates in ACTIVE institutes and enqueues one idempotent job per day.
 */
async function dispatchDailyCandidates() {
  const istDate = getIstDateString();
  console.log(`[Scheduler] Dispatching daily candidate lanes for ${istDate} (IST)...`);

  const { data: candidates, error } = await supabase.rpc('get_active_candidates_with_secrets', {
    p_secret: CONFIG.dbSecret,
  });

  if (error) {
    throw new Error(`Failed to fetch active candidates: ${error.message}`);
  }

  let enqueued = 0;
  for (const candidate of candidates || []) {
    await ghostQueue.add(
      'process-candidate',
      { candidateId: candidate.id },
      {
        jobId: `${candidate.id}_${istDate}`,
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      }
    );
    enqueued += 1;
  }

  console.log(`[Scheduler] Enqueued ${enqueued} candidate jobs for ${istDate}.`);
  return { istDate, enqueued };
}

/**
 * Processes up to 25 unapplied JDs sequentially for a single candidate inside an isolated context.
 */
async function processCandidateJob(job) {
  const { candidateId } = job.data;
  console.log(`[Lane] Starting job ${job.id} for candidate ${candidateId}`);

  const { data: rows, error } = await supabase.rpc('get_candidate_with_secrets', {
    p_candidate_id: candidateId,
    p_secret: CONFIG.dbSecret,
  });

  if (error) throw new Error(`Supabase get_candidate_with_secrets failed: ${error.message}`);

  const candidate = rows && rows[0];
  if (!candidate) {
    return { skipped: true, reason: 'INACTIVE_OR_PAUSED' };
  }

  let parsedStorageState;
  if (candidate.storage_state) {
    try {
      parsedStorageState = JSON.parse(candidate.storage_state);
    } catch (_) {
      parsedStorageState = undefined;
    }
  }

  const browser = await getBrowser();
  const context = await browser.newContext({
    storageState: parsedStorageState,
    proxy: pickStickyProxy(job.id),
    viewport: { width: 1366, height: 820 },
  });

  // Block heavy media/font assets to conserve proxy bandwidth
  await context.route('**/*', (route) => {
    const url = route.request().url().toLowerCase();
    if (/\.(png|jpe?g|gif|webp|svg|mp4|woff2?)(\?|$)/i.test(url)) {
      return route.abort();
    }
    return route.continue();
  });

  const stats = { scouted: 0, applied: 0, external: 0, skippedLowFit: 0, failed: 0 };

  try {
    const page = await context.newPage();

    const authStatus = await ensureNaukriLoggedIn(page, candidate);
    if (!authStatus.ok) {
      await supabase
        .from('candidates')
        .update({ status: 'VERIFICATION_REQUIRED' })
        .eq('id', candidate.id);

      await sendAdminAlert(
        `[AutoShortlist] Verification Required: ${candidate.full_name}`,
        `Candidate ${candidate.full_name} (${candidate.email}) hit ${authStatus.reason} on Naukri. Status set to VERIFICATION_REQUIRED.`
      );
      return { verificationRequired: true, reason: authStatus.reason };
    }

    // Pull initial CV from Naukri if not yet stored (or if still holding unpopulated template)
    if (!candidate.base_cv_html || candidate.base_cv_html.includes('{{HEADLINE}}')) {
      const pulledCvHtml = await pullInitialCvFromNaukri(page, candidate);
      candidate.base_cv_html = pulledCvHtml;
      await supabase
        .from('candidates')
        .update({ base_cv_html: pulledCvHtml })
        .eq('id', candidate.id);
      console.log(`[${candidate.id}] Pulled initial CV from Naukri and saved to Supabase.`);
    }

    const initialCvText = extractPlainTextFromHtml(candidate.base_cv_html);

    const { data: existingRows } = await supabase
      .from('applied_jobs')
      .select('naukri_job_id')
      .eq('candidate_id', candidate.id);

    const appliedSet = new Set((existingRows || []).map((r) => r.naukri_job_id));
    const jobs = await scoutUnappliedJobs(page, candidate, appliedSet);
    stats.scouted = jobs.length;

    for (let idx = 0; idx < jobs.length; idx += 1) {
      const jd = jobs[idx];

      try {
        await page.goto(jd.jobUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(2000);

        jd.jdText = (
          await page
            .locator('section.job-desc, div.dang-inner-html, div[class*="job-desc"]')
            .first()
            .innerText()
            .catch(() => '')
        ).trim();

        const tailored = await tailorResumeWithGroq(candidate, jd, initialCvText);
        if (tailored.fitScore < CONFIG.minFitScore) {
          stats.skippedLowFit += 1;
          continue;
        }

        const tailoredHtml = buildTailoredHtml(candidate, tailored);
        const pdfBuffer = await renderTailoredPdfBuffer(context, tailoredHtml, candidate.id, jd.naukriJobId);

        await uploadTailoredCvToProfile(page, pdfBuffer, candidate.id, jd.naukriJobId);

        await page.goto(jd.jobUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(2000);

        const companySiteBtn = page.locator('button:has-text("Apply on company site"), a:has-text("Apply on company site")').first();
        if (await companySiteBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
          await supabase.from('applied_jobs').insert({
            institute_id: candidate.institute_id,
            candidate_id: candidate.id,
            naukri_job_id: jd.naukriJobId,
            job_title: jd.jobTitle,
            company_name: jd.companyName,
            job_url: jd.jobUrl,
            jd_text: jd.jdText,
            fit_score: tailored.fitScore,
            status: 'EXTERNAL_REDIRECT',
          });
          stats.external += 1;
        } else {
          const applyBtn = page.locator('#apply-button, button:has-text("Apply")').first();
          await applyBtn.click({ timeout: 10000 });
          await page.waitForTimeout(2500);

          await answerScreeningPrompts(page, candidate, initialCvText, jd.jdText);

          await supabase.from('applied_jobs').insert({
            institute_id: candidate.institute_id,
            candidate_id: candidate.id,
            naukri_job_id: jd.naukriJobId,
            job_title: jd.jobTitle,
            company_name: jd.companyName,
            job_url: jd.jobUrl,
            jd_text: jd.jdText,
            fit_score: tailored.fitScore,
            status: 'APPLIED',
          });

          await sendApplicationReceipt(candidate, jd, tailored.fitScore, pdfBuffer).catch((mailErr) => {
            console.warn(`[${candidate.id}] Receipt email failed: ${mailErr.message}`);
          });
          stats.applied += 1;
        }
      } catch (jdErr) {
        console.error(`[${candidate.id}] Failed JD ${jd.naukriJobId}: ${jdErr.message}`);
        stats.failed += 1;
        await supabase
          .from('applied_jobs')
          .insert({
            institute_id: candidate.institute_id,
            candidate_id: candidate.id,
            naukri_job_id: jd.naukriJobId,
            job_title: jd.jobTitle,
            company_name: jd.companyName,
            job_url: jd.jobUrl,
            jd_text: jd.jdText || null,
            fit_score: null,
            status: 'FAILED',
          })
          .catch(() => {});
      }

      if (idx < jobs.length - 1) {
        const delay = randomDelayMs();
        console.log(`[${candidate.id}] Sleeping ${Math.round(delay / 1000)}s before next JD...`);
        await sleep(delay);
      }
    }

    return stats;
  } finally {
    // Persist updated session cookies/localStorage without ever calling /logout
    try {
      const updatedState = await context.storageState();
      await supabase.rpc('update_candidate_storage_state', {
        p_candidate_id: candidate.id,
        p_storage_state: JSON.stringify(updatedState),
        p_secret: CONFIG.dbSecret,
      });
    } catch (saveErr) {
      console.error(`[${candidate.id}] Failed to persist storageState: ${saveErr.message}`);
    }

    await context.close().catch(() => {});
  }
}

function createWorker() {
  const worker = new Worker(
    CONFIG.queueName,
    async (job) => {
      if (job.name === 'dispatch-daily-candidates') {
        return dispatchDailyCandidates();
      }
      return processCandidateJob(job);
    },
    {
      connection: redisConnection,
      concurrency: 4,
      lockDuration: 5400000, // 90 minutes per candidate lane
    }
  );

  worker.on('completed', (job, result) => {
    console.log(`[Worker] Completed ${job.name} (${job.id}):`, JSON.stringify(result));
  });

  worker.on('failed', (job, err) => {
    console.error(`[Worker] Failed ${job?.name} (${job?.id}):`, err.message);
  });

  return worker;
}

async function registerDailyScheduler() {
  await ghostQueue.upsertJobScheduler(
    CONFIG.schedulerId,
    { pattern: '0 9 * * *', tz: 'Asia/Kolkata' },
    { name: 'dispatch-daily-candidates', data: {} }
  );
  console.log(`[Bootstrap] Registered scheduler "${CONFIG.schedulerId}" (0 9 * * * Asia/Kolkata).`);
}

async function closeBrowser() {
  if (sharedBrowserPromise) {
    const browser = await sharedBrowserPromise;
    await browser.close();
  }
}

module.exports = {
  ghostQueue,
  createWorker,
  registerDailyScheduler,
  dispatchDailyCandidates,
  closeBrowser,
};
