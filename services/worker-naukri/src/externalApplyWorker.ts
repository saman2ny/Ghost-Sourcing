import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium } from 'playwright';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';

type ExternalApplyJobPayload = {
  appliedJobId: string;
  candidateId: string;
  instituteId?: string | null;
  title: string;
  company: string;
  location?: string;
  targetUrl: string;
  jdText: string;
  fitScore?: number | null;
};

type ArtifactStatus = 'APPLIED' | 'NEEDS_LOGIN' | 'FAILED';

function cleanText(s: unknown): string {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function stripHtmlToText(html: string): string {
  return cleanText(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h\d|section|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
  );
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function dedupeStrings(items: unknown[], max = 20): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items || []) {
    const v = cleanText(item);
    if (!v) continue;
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

async function callGroqJson(env: AppEnv, system: string, user: string, maxTokens = 1200): Promise<any> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model: env.GROQ_MODEL,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Groq ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = await res.json() as any;
  const content = String(data?.choices?.[0]?.message?.content || '').trim();
  const m = content.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Groq returned non-JSON');
  return JSON.parse(m[0]);
}

function buildTailoredCvFallback(candidate: CandidateRow, emphasized: string[], jdText: string): string {
  const name = cleanText((candidate as any).locked_full_name || 'Candidate');
  const email = cleanText((candidate as any).email || '');
  const phone = cleanText((candidate as any).phone || '');
  const location = cleanText((candidate as any).current_location || '');
  const roles = Array.isArray((candidate as any).target_roles) ? (candidate as any).target_roles : [];
  const summaryBase = cleanText(stripHtmlToText(String((candidate as any).base_cv_html || ''))).slice(0, 800);
  const roleLine = roles.slice(0, 3).join(' | ');
  const jdHint = cleanText(jdText).slice(0, 180);
  return `<!doctype html><html><head><meta charset="utf-8" />
  <style>
    body{font-family:Arial,sans-serif;color:#111;line-height:1.45;padding:28px;font-size:12px;}
    h1{margin:0 0 4px;font-size:24px;} .muted{color:#555;} h2{font-size:13px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px;}
    ul{margin:6px 0 0 18px;padding:0;} li{margin:3px 0;}
  </style></head><body>
  <h1>${escapeHtml(name)}</h1>
  <div class="muted">${escapeHtml([roleLine, location, email, phone].filter(Boolean).join(' • '))}</div>
  <h2>Professional Summary</h2>
  <p>${escapeHtml(summaryBase || `Professional focused on ${roleLine || 'target role'} with verified experience and role-aligned strengths.`)}</p>
  <h2>Role-Aligned Keywords (Verified)</h2>
  <p>${escapeHtml(emphasized.join(', ') || 'Role-aligned skills from verified profile')}</p>
  <h2>Role Alignment Note</h2>
  <p>${escapeHtml(jdHint ? `Tailored emphasis for role context: ${jdHint}` : 'Tailored emphasis based on the job description using verified profile data only.')}</p>
  <h2>Experience / Education / History</h2>
  <p>Original titles, companies, dates, education, and total experience remain unchanged from the verified master CV.</p>
  </body></html>`;
}

async function generateTailoredPacket(env: AppEnv, candidate: CandidateRow, payload: ExternalApplyJobPayload): Promise<{
  tailoredCvHtml: string;
  coverLetterText: string;
  emphasizedKeywords: string[];
}> {
  const approved = Array.isArray((candidate as any).approved_keywords) ? (candidate as any).approved_keywords : [];
  const baseCvHtml = String((candidate as any).base_cv_html || '').slice(0, 18000);
  const baseCvText = stripHtmlToText(baseCvHtml).slice(0, 8000);
  const prompt = [
    `CANDIDATE_NAME: ${cleanText((candidate as any).locked_full_name)}`,
    `TARGET_ROLES: ${JSON.stringify((candidate as any).target_roles || [])}`,
    `APPROVED_KEYWORDS: ${JSON.stringify(approved)}`,
    `CURRENT_LOCATION: ${cleanText((candidate as any).current_location)}`,
    `TOTAL_EXPERIENCE_YEARS: ${String((candidate as any).total_experience_years ?? '')}`,
    `JOB_TITLE: ${payload.title}`,
    `COMPANY: ${payload.company}`,
    `JOB_LOCATION: ${payload.location || ''}`,
    `JOB_DESCRIPTION: ${cleanText(payload.jdText).slice(0, 5000)}`,
    `BASE_CV_TEXT: ${baseCvText}`,
  ].join('\n');

  const system = [
    'You generate truthful job-application materials.',
    'Return ONLY JSON with keys: tailoredCvHtml, coverLetterText, emphasizedKeywords.',
    'STRICT GUARDRAILS: never alter past or current job titles, company names, employment dates, education, or total experience.',
    'Never invent skills, certifications, employers, projects, or metrics not present in BASE_CV_TEXT/APPROVED_KEYWORDS.',
    'Only reorder/emphasize verified matching keywords and align summary wording to the JD truthfully.',
    'tailoredCvHtml must be a complete simple HTML document.',
  ].join(' ');

  try {
    const out = await callGroqJson(env, system, prompt, 1800);
    const emphasized = dedupeStrings(out?.emphasizedKeywords || [], 12).filter((k) => approved.some((a: any) => cleanText(a).toLowerCase() === k.toLowerCase()) || approved.length === 0);
    const tailoredCvHtml = String(out?.tailoredCvHtml || '').includes('<html') ? String(out.tailoredCvHtml) : buildTailoredCvFallback(candidate, emphasized.length ? emphasized : dedupeStrings(approved, 10), payload.jdText);
    const coverLetterText = cleanText(out?.coverLetterText || '') || `Dear Hiring Team at ${payload.company},\n\nI am applying for the ${payload.title} role. My verified experience and skills align with the requirements, including ${ (emphasized.length ? emphasized : dedupeStrings(approved, 8)).slice(0, 8).join(', ') }.\n\nI would value the opportunity to contribute to ${payload.company}.\n\nSincerely,\n${cleanText((candidate as any).locked_full_name || 'Candidate')}`;
    return {
      tailoredCvHtml,
      coverLetterText,
      emphasizedKeywords: emphasized.length ? emphasized : dedupeStrings(approved, 10),
    };
  } catch {
    const emphasizedKeywords = dedupeStrings(approved, 10);
    return {
      tailoredCvHtml: buildTailoredCvFallback(candidate, emphasizedKeywords, payload.jdText),
      coverLetterText: `Dear Hiring Team at ${payload.company},\n\nI am applying for the ${payload.title} role. My verified background aligns with this opportunity.\n\nSincerely,\n${cleanText((candidate as any).locked_full_name || 'Candidate')}`,
      emphasizedKeywords,
    };
  }
}

async function renderPdfFromHtml(html: string, outPath: string): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
    await page.pdf({ path: outPath, format: 'A4', printBackground: true, margin: { top: '16mm', bottom: '16mm', left: '12mm', right: '12mm' } });
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function uploadArtifact(supabase: SupabaseClient, localPath: string, storagePath: string, contentType: string): Promise<void> {
  const buf = fs.readFileSync(localPath);
  const { error } = await supabase.storage.from('application-artifacts').upload(storagePath, buf, { upsert: true, contentType });
  if (error) throw new Error(`artifact_upload_failed:${error.message}`);
}

async function updateAppliedJob(supabase: SupabaseClient, appliedJobId: string, patch: Record<string, unknown>) {
  await supabase.from('applied_jobs').update(patch).eq('id', appliedJobId);
}

async function upsertArtifactRow(supabase: SupabaseClient, row: Record<string, unknown>) {
  const { error } = await supabase.from('application_artifacts').upsert(row, { onConflict: 'applied_job_id' });
  if (error) throw new Error(`artifact_row_upsert_failed:${error.message}`);
}

function normalizeLabel(s: string): string {
  return cleanText(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function collectFormFields(page: any): Promise<Array<{ id: string; label: string; type: string; name: string; placeholder: string; options?: string[] }>> {
  return await page.evaluate(() => {
    const norm = (s: string) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const isVisible = (el: any) => {
      const r = el.getBoundingClientRect?.();
      const st = window.getComputedStyle(el);
      return !!r && r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    const els = Array.from(document.querySelectorAll('input, textarea, select')) as any[];
    const out: any[] = [];
    for (const el of els) {
      if (!isVisible(el)) continue;
      const type = (el.tagName.toLowerCase() === 'select') ? 'select' : String(el.getAttribute('type') || (el.tagName.toLowerCase() === 'textarea' ? 'textarea' : 'text')).toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'file'].includes(type) && type !== 'file') continue;
      const id = el.getAttribute('id') || '';
      let label = '';
      if (id) {
        const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (l) label = (l.textContent || '').trim();
      }
      if (!label) {
        const wrapLabel = el.closest('label');
        if (wrapLabel) label = (wrapLabel.textContent || '').trim();
      }
      if (!label) label = el.getAttribute('aria-label') || '';
      const name = el.getAttribute('name') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const options = el.tagName.toLowerCase() === 'select'
        ? Array.from(el.querySelectorAll('option')).map((o: any) => String(o.textContent || '').trim()).filter(Boolean).slice(0, 30)
        : undefined;
      out.push({ id, label: norm(label).slice(0, 120), type, name, placeholder: String(placeholder || '').slice(0, 120), options });
      if (out.length >= 40) break;
    }
    return out;
  }).catch(() => []);
}

async function mapFieldsWithGroq(env: AppEnv, candidate: CandidateRow, fields: any[], coverLetterText: string): Promise<Record<string, string>> {
  if (!fields.length) return {};
  const profile = {
    fullName: cleanText((candidate as any).locked_full_name),
    email: cleanText((candidate as any).email),
    phone: cleanText((candidate as any).phone),
    currentLocation: cleanText((candidate as any).current_location),
    totalExperienceYears: (candidate as any).total_experience_years ?? null,
    currentCtc: cleanText((candidate as any).current_ctc),
    expectedCtc: cleanText((candidate as any).expected_ctc),
    noticePeriod: cleanText((candidate as any).notice_period),
    workStatus: cleanText((candidate as any).work_status),
    targetRoles: ((candidate as any).target_roles || []).slice(0, 5),
    approvedKeywords: ((candidate as any).approved_keywords || []).slice(0, 20),
    coverLetterText: cleanText(coverLetterText).slice(0, 1200),
  };
  const system = 'Return ONLY JSON object {"answers": { "<fieldId>": "value" } }. Use only truthful values from candidate profile. For unknown required free-text questions, answer briefly and truthfully ("N/A" or a factual short answer). Do not invent experience, employers, dates, or skills.';
  const user = `CANDIDATE_PROFILE=${JSON.stringify(profile)}\nFORM_FIELDS=${JSON.stringify(fields)}`;
  try {
    const out = await callGroqJson(env, system, user, 900);
    const answers = (out && typeof out.answers === 'object' && out.answers) ? out.answers : {};
    const mapped: Record<string, string> = {};
    for (const [k, v] of Object.entries(answers)) {
      const key = String(k || '').trim();
      const val = cleanText(v);
      if (key && val) mapped[key] = val.slice(0, 500);
    }
    return mapped;
  } catch {
    return {};
  }
}

function fallbackValueForField(field: any, candidate: CandidateRow, coverLetterText: string): string {
  const label = normalizeLabel(`${field.label || ''} ${field.name || ''} ${field.placeholder || ''}`);
  const fullName = cleanText((candidate as any).locked_full_name);
  const [firstName, ...rest] = fullName.split(/\s+/);
  const lastName = rest.join(' ');
  if (/first name/.test(label)) return firstName || fullName;
  if (/last name/.test(label)) return lastName || 'NA';
  if (/full name|^name$|\bname\b/.test(label)) return fullName;
  if (/email/.test(label)) return cleanText((candidate as any).email);
  if (/phone|mobile|contact/.test(label)) return cleanText((candidate as any).phone);
  if (/location|city/.test(label)) return cleanText((candidate as any).current_location);
  if (/experience|years/.test(label)) return String((candidate as any).total_experience_years ?? '').trim();
  if (/notice/.test(label)) return cleanText((candidate as any).notice_period) || 'Immediate';
  if (/current ctc|current salary/.test(label)) return cleanText((candidate as any).current_ctc);
  if (/expected ctc|expected salary/.test(label)) return cleanText((candidate as any).expected_ctc);
  if (/linkedin/.test(label)) return '';
  if (/cover letter|why.*(role|join|company)|about you/.test(label)) return cleanText(coverLetterText).slice(0, 1500);
  return '';
}

async function fillFormAndMaybeSubmit(
  page: any,
  candidate: CandidateRow,
  tailoredCvPath: string,
  coverLetterText: string,
  env: AppEnv,
  preSubmitPath: string
): Promise<{ submitted: boolean; needsLogin: boolean; submittedAnswers: Record<string, string>; atsPlatform: string | null; confirmationRef: string | null; finalUrl: string; }>{
  const submittedAnswers: Record<string, string> = {};
  const url = page.url();
  const atsPlatform = /greenhouse/i.test(url) ? 'greenhouse'
    : /lever/i.test(url) ? 'lever'
    : /ashby/i.test(url) ? 'ashby'
    : /workday/i.test(url) ? 'workday'
    : /smartrecruiters/i.test(url) ? 'smartrecruiters'
    : null;

  // Basic login/account wall detection.
  const bodyText = cleanText(await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')).toLowerCase();
  const needsLogin = /sign in|log in|create an account|verify your email|otp|captcha|recaptcha/.test(bodyText)
    && !(await page.locator('input[type="file"]').first().isVisible({ timeout: 800 }).catch(() => false));

  const fields = await collectFormFields(page);
  const aiMapped = await mapFieldsWithGroq(env, candidate, fields, coverLetterText);

  for (const field of fields) {
    const key = field.id || field.name || field.label;
    if (!key) continue;
    const value = aiMapped[key] || fallbackValueForField(field, candidate, coverLetterText);
    if (!value) continue;

    const safeId = field.id ? String(field.id).replace(/[^a-zA-Z0-9_\-:.]/g, '') : '';
    const locator = safeId
      ? page.locator(`#${safeId}`)
      : (field.name ? page.locator(`[name="${String(field.name).replace(/"/g, '\\"')}"]`) : null);
    const target = locator ? locator.first() : null;
    if (!target) continue;
    const visible = await target.isVisible({ timeout: 300 }).catch(() => false);
    if (!visible) continue;

    if (field.type === 'select') {
      await target.selectOption({ label: value }).catch(async () => { await target.selectOption({ value }).catch(() => {}); });
    } else if (field.type === 'checkbox' || field.type === 'radio') {
      // Skip ambiguous checks/radios unless clearly mapped to yes/true.
      if (/^(yes|true|1)$/i.test(value)) await target.check({ timeout: 500 }).catch(() => {});
    } else {
      await target.fill(value, { timeout: 1000 }).catch(() => {});
    }
    submittedAnswers[field.label || field.name || field.id] = value;
  }

  // Upload CV file when present.
  const fileInput = page.locator('input[type="file"]').first();
  if (await fileInput.isVisible({ timeout: 1000 }).catch(() => false)) {
    await fileInput.setInputFiles(tailoredCvPath).catch(() => {});
    submittedAnswers['CV Upload'] = path.basename(tailoredCvPath);
  }

  // Cover letter field (if any)
  const coverInput = page.locator('textarea[name*="cover" i], textarea[id*="cover" i], textarea[aria-label*="cover" i]').first();
  if (await coverInput.isVisible({ timeout: 600 }).catch(() => false)) {
    await coverInput.fill(coverLetterText.slice(0, 4000)).catch(() => {});
    submittedAnswers['Cover Letter'] = coverLetterText.slice(0, 500);
  }

  // Capture pre-submit state before any submit click.
  await page.screenshot({ path: preSubmitPath, type: 'jpeg', quality: 70, fullPage: true }).catch(() => {});

  let submitted = false;
  let confirmationRef: string | null = null;
  if (!needsLogin) {
    const submitBtn = page.locator('button[type="submit"], input[type="submit"], button:has-text("Submit application"), button:has-text("Submit"), button:has-text("Apply")').last();
    if (await submitBtn.isVisible({ timeout: 1200 }).catch(() => false)) {
      await submitBtn.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(2500).catch(() => {});
      const postText = cleanText(await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')).toLowerCase();
      submitted = /thank you|application submitted|application received|successfully submitted|we received your application/.test(postText);
      const refMatch = postText.match(/(confirmation|reference|application)\s*(id|number|#)?\s*[:#]?\s*([a-z0-9-]{6,})/i);
      confirmationRef = refMatch?.[3] || null;
    }
  }

  return { submitted, needsLogin: needsLogin && !submitted, submittedAnswers, atsPlatform, confirmationRef, finalUrl: page.url() };
}

export async function processExternalApplyJob(env: AppEnv, supabase: SupabaseClient, payload: ExternalApplyJobPayload): Promise<any> {
  const appliedJobId = cleanText(payload.appliedJobId);
  const candidateId = cleanText(payload.candidateId);
  if (!appliedJobId || !candidateId || !cleanText(payload.targetUrl)) {
    return { skipped: true, reason: 'invalid_payload' };
  }

  const { data: candidate, error: cErr } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
  if (cErr || !candidate) return { skipped: true, reason: 'candidate_not_found' };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoshortlist-ext-'));
  const preShot = path.join(tmpDir, 'pre_submit.jpg');
  const confirmShot = path.join(tmpDir, 'confirmation.jpg');
  const tailoredPdf = path.join(tmpDir, 'tailored-cv.pdf');
  let browser: any = null;
  let context: any = null;
  let page: any = null;
  let artifactStatus: ArtifactStatus = 'FAILED';
  let errorMessage: string | null = null;
  let confirmationRef: string | null = null;
  let submittedAnswers: Record<string, string> = {};
  let atsPlatform: string | null = null;
  let finalUrl = payload.targetUrl;

  const steps: Array<{ at: string; step: string; detail?: any; message?: string }> = [];
  const logStep = (step: string, message: string, detail?: any) => {
    steps.push({ at: new Date().toISOString(), step, message, detail });
    console.log(`[external-apply] ${step} ${message}`);
  };

  try {
    logStep('start', `Preparing external packet for ${payload.title} @ ${payload.company}`, { appliedJobId, candidateId });

    const tailored = await generateTailoredPacket(env, candidate as CandidateRow, payload);
    logStep('tailored_generated', 'Generated tailored CV and cover letter (truth-preserving).', { emphasizedKeywords: tailored.emphasizedKeywords });

    await renderPdfFromHtml(tailored.tailoredCvHtml, tailoredPdf);
    logStep('cv_rendered', 'Rendered tailored CV PDF.');

    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    page = await context.newPage();
    await page.goto(payload.targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(1500).catch(() => {});
    finalUrl = page.url();
    logStep('opened_target', `Opened external apply page.`, { finalUrl });

    const fillResult = await fillFormAndMaybeSubmit(page, candidate as CandidateRow, tailoredPdf, tailored.coverLetterText, env, preShot);
    submittedAnswers = fillResult.submittedAnswers || {};
    atsPlatform = fillResult.atsPlatform;
    confirmationRef = fillResult.confirmationRef;
    finalUrl = fillResult.finalUrl || finalUrl;

    if (fillResult.submitted) {
      artifactStatus = 'APPLIED';
      await page.screenshot({ path: confirmShot, type: 'jpeg', quality: 70, fullPage: true }).catch(() => {});
      logStep('submitted', 'External application submitted and confirmation detected.', { confirmationRef });
    } else if (fillResult.needsLogin) {
      artifactStatus = 'NEEDS_LOGIN';
      logStep('needs_login', 'External site requires login/CAPTCHA/verification; packet prepared for manual completion.');
    } else {
      artifactStatus = 'NEEDS_LOGIN';
      logStep('not_submitted', 'Could not confirm submission; packet saved for manual review/submission.');
    }

    const basePrefix = `${candidateId}/${appliedJobId}`;
    const tailoredCvPath = `${basePrefix}/tailored-cv.pdf`;
    const preSubmitScreenshotPath = `${basePrefix}/pre_submit.jpg`;
    const confirmationScreenshotPath = fs.existsSync(confirmShot) ? `${basePrefix}/confirmation.jpg` : null;

    await uploadArtifact(supabase, tailoredPdf, tailoredCvPath, 'application/pdf');
    if (fs.existsSync(preShot)) await uploadArtifact(supabase, preShot, preSubmitScreenshotPath, 'image/jpeg');
    if (confirmationScreenshotPath && fs.existsSync(confirmShot)) await uploadArtifact(supabase, confirmShot, confirmationScreenshotPath, 'image/jpeg');

    const artifactRow = {
      applied_job_id: appliedJobId,
      candidate_id: candidateId,
      institute_id: (candidate as any).institute_id || payload.instituteId || null,
      ats_platform: atsPlatform,
      source_url: payload.targetUrl,
      tailored_cv_html: tailored.tailoredCvHtml,
      tailored_cv_path: tailoredCvPath,
      cover_letter_text: tailored.coverLetterText,
      pre_submit_screenshot_path: preSubmitScreenshotPath,
      confirmation_screenshot_path: confirmationScreenshotPath,
      jd_snapshot: cleanText(payload.jdText).slice(0, 12000),
      submitted_answers: submittedAnswers,
      emphasized_keywords: tailored.emphasizedKeywords,
      step_trace: steps,
      confirmation_ref: confirmationRef,
      status: artifactStatus,
      error_message: errorMessage,
      updated_at: new Date().toISOString(),
    };

    await upsertArtifactRow(supabase, artifactRow);

    const jobPatch: Record<string, unknown> = {
      status: artifactStatus,
      ats_platform: atsPlatform,
      confirmation_ref: confirmationRef,
      pipeline_stage: artifactStatus === 'APPLIED' ? 'APPLIED' : 'NEEDS_LOGIN',
      updated_at: new Date().toISOString(),
    };
    await updateAppliedJob(supabase, appliedJobId, jobPatch);

    return { ok: true, appliedJobId, status: artifactStatus, confirmationRef, atsPlatform };
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err);
    logStep('failed', 'External apply worker failed.', { error: errorMessage });
    try {
      const basePrefix = `${candidateId}/${appliedJobId}`;
      const tailoredCvPath = fs.existsSync(tailoredPdf) ? `${basePrefix}/tailored-cv.pdf` : null;
      const preSubmitScreenshotPath = fs.existsSync(preShot) ? `${basePrefix}/pre_submit.jpg` : null;
      if (tailoredCvPath) await uploadArtifact(supabase, tailoredPdf, tailoredCvPath, 'application/pdf');
      if (preSubmitScreenshotPath) await uploadArtifact(supabase, preShot, preSubmitScreenshotPath, 'image/jpeg');
      await upsertArtifactRow(supabase, {
        applied_job_id: appliedJobId,
        candidate_id: candidateId,
        institute_id: (candidate as any)?.institute_id || payload.instituteId || null,
        ats_platform: atsPlatform,
        source_url: payload.targetUrl,
        tailored_cv_path: tailoredCvPath,
        pre_submit_screenshot_path: preSubmitScreenshotPath,
        jd_snapshot: cleanText(payload.jdText).slice(0, 12000),
        submitted_answers: submittedAnswers,
        step_trace: steps,
        status: 'FAILED',
        error_message: errorMessage,
        updated_at: new Date().toISOString(),
      });
      await updateAppliedJob(supabase, appliedJobId, { status: 'FAILED', pipeline_stage: 'FAILED', updated_at: new Date().toISOString() });
    } catch {}
    return { ok: false, appliedJobId, error: errorMessage };
  } finally {
    try { if (page) await page.close().catch(() => {}); } catch {}
    try { if (context) await context.close().catch(() => {}); } catch {}
    try { if (browser) await browser.close().catch(() => {}); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}
