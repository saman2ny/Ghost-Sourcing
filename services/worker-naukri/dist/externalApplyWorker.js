"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.processExternalApplyJob = processExternalApplyJob;
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const playwright_1 = require("playwright");
const externalPacket_1 = require("./externalPacket");
const safetyStateMachine_1 = require("./safetyStateMachine");
const antiCloningTailor_1 = require("./antiCloningTailor");
function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
}
function stripHtmlToText(html) {
    return cleanText(String(html || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h\d|section|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>'));
}
function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function dedupeStrings(items, max = 20) {
    const out = [];
    const seen = new Set();
    for (const item of items || []) {
        const v = cleanText(item);
        if (!v)
            continue;
        const k = v.toLowerCase();
        if (seen.has(k))
            continue;
        seen.add(k);
        out.push(v);
        if (out.length >= max)
            break;
    }
    return out;
}
async function callGroqText(env, system, user, maxTokens = 700) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
        body: JSON.stringify({
            model: env.GROQ_MODEL,
            temperature: 0.3,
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
    const data = await res.json();
    return String(data?.choices?.[0]?.message?.content || '').trim();
}
function buildCoverLetterFallback(candidate, payload, matchedKeywords) {
    const name = cleanText(candidate.locked_full_name || 'Candidate');
    const skills = matchedKeywords.length ? matchedKeywords.slice(0, 8).join(', ') : dedupeStrings(candidate.approved_keywords || [], 8).join(', ');
    return `Dear Hiring Team at ${payload.company},\n\nI am writing to apply for the ${payload.title} role${payload.location ? ` (${payload.location})` : ''}. My verified experience aligns well with this opportunity, especially across ${skills || 'the core skills required for the role'}.\n\nI bring practical, role-relevant experience and can contribute quickly while maintaining high quality in delivery. I would welcome the opportunity to discuss how my background can support ${payload.company}.\n\nSincerely,\n${name}`;
}
function renderTailoredCvHtml(candidate, tailored, payload) {
    const name = cleanText(candidate.locked_full_name || 'Candidate');
    const email = cleanText(candidate.email || '');
    const phone = cleanText(candidate.phone || '');
    const location = cleanText(candidate.current_location || candidate.location || '');
    const roles = Array.isArray(candidate.target_roles) ? candidate.target_roles : [];
    const roleLine = roles.slice(0, 3).join(' | ');
    const exp = Array.isArray(candidate.work_experience_json) ? candidate.work_experience_json : [];
    const edu = Array.isArray(candidate.education_json) ? candidate.education_json : [];
    const baseCvText = stripHtmlToText(String(candidate.base_cv_html || '')).slice(0, 1500);
    const expHtml = exp.length
        ? `<ul>${exp.map((e) => `<li><strong>${escapeHtml(cleanText(e?.title))}</strong> — ${escapeHtml(cleanText(e?.company))} <span class="muted">(${escapeHtml(cleanText(e?.startDate))} - ${escapeHtml(cleanText(e?.endDate || 'Present'))})</span></li>`).join('')}</ul>`
        : `<p class="muted">Experience details preserved from verified master CV/profile.</p>`;
    const eduHtml = edu.length
        ? `<ul>${edu.map((e) => `<li>${escapeHtml(cleanText(e?.degree || e?.title || e?.qualification || 'Education'))}${e?.institution ? ` — ${escapeHtml(cleanText(e.institution))}` : ''}${(e?.startDate || e?.endDate) ? ` <span class="muted">(${escapeHtml(cleanText(e?.startDate || ''))}${e?.endDate ? ` - ${escapeHtml(cleanText(e?.endDate))}` : ''})</span>` : ''}</li>`).join('')}</ul>`
        : `<p class="muted">Education details preserved from verified master CV/profile.</p>`;
    return `<!doctype html><html><head><meta charset="utf-8" />
  <style>
    body{font-family:Arial,sans-serif;color:#111;line-height:1.45;padding:28px;font-size:12px;}
    h1{margin:0 0 4px;font-size:24px;} .muted{color:#555;} h2{font-size:13px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px;text-transform:uppercase;letter-spacing:.3px;}
    ul{margin:6px 0 0 18px;padding:0;} li{margin:4px 0;} p{margin:6px 0;}
    .chips span{display:inline-block;border:1px solid #ddd;border-radius:999px;padding:2px 8px;margin:2px 6px 2px 0;font-size:11px;}
  </style></head><body>
  <h1>${escapeHtml(name)}</h1>
  <div class="muted">${escapeHtml([roleLine, location, email, phone].filter(Boolean).join(' • '))}</div>

  <h2>Professional Summary</h2>
  <p>${escapeHtml(tailored.summary || baseCvText || `Professional aligned to ${payload.title}.`)}</p>

  <h2>Role-Aligned Skills (Verified)</h2>
  <div class="chips">${(tailored.skills || []).slice(0, 24).map((s) => `<span>${escapeHtml(cleanText(s))}</span>`).join('') || '<span class="muted">No skills listed</span>'}</div>

  <h2>Experience</h2>
  ${expHtml}

  <h2>Education</h2>
  ${eduHtml}

  <h2>Tailoring Note</h2>
  <p class="muted">Tailored for ${escapeHtml(payload.title)} at ${escapeHtml(payload.company)} by emphasizing verified JD-matched skills only. Job titles, company names, dates, education, and total experience remain unchanged.</p>
  </body></html>`;
}
async function generateTailoredPacket(env, candidate, payload) {
    const approvedKeywords = Array.isArray(candidate.approved_keywords) ? candidate.approved_keywords : [];
    const candidateProfile = {
        fullName: candidate.locked_full_name || '',
        email: candidate.email || '',
        phone: candidate.phone || '',
        location: candidate.current_location || '',
        summary: stripHtmlToText(String(candidate.base_cv_html || '')).slice(0, 800),
        skills: approvedKeywords,
        experience: Array.isArray(candidate.work_experience_json) ? candidate.work_experience_json : [],
        education: Array.isArray(candidate.education_json) ? candidate.education_json : [],
    };
    const tailored = (0, externalPacket_1.buildTailoredCvPayload)({
        candidateProfile,
        approvedKeywords,
        jdText: payload.jdText || '',
    });
    let coverLetterText = '';
    try {
        coverLetterText = await callGroqText(env, 'Write a concise, truthful, role-specific cover letter (180-260 words). Do not invent employers, titles, dates, certifications, or metrics. Use only the provided verified profile facts and JD context. Return plain text only.', [
            `Candidate: ${cleanText(candidate.locked_full_name)}`,
            `Target role: ${payload.title}`,
            `Company: ${payload.company}`,
            `Location: ${payload.location || ''}`,
            `Verified skills: ${(tailored.skills || []).slice(0, 12).join(', ')}`,
            `Matched JD keywords: ${(tailored.matchedJdKeywords || []).join(', ')}`,
            `Profile summary: ${cleanText(tailored.summary).slice(0, 800)}`,
            `JD: ${cleanText(payload.jdText).slice(0, 3500)}`,
        ].join('\n'), 700);
    }
    catch {
        coverLetterText = '';
    }
    if (!coverLetterText) {
        coverLetterText = buildCoverLetterFallback(candidate, payload, tailored.matchedJdKeywords || []);
    }
    const tailoredCvHtml = renderTailoredCvHtml(candidate, tailored, payload);
    return {
        tailoredCvHtml,
        coverLetterText,
        emphasizedKeywords: tailored.matchedJdKeywords || [],
    };
}
async function renderPdfFromHtml(html, outPath) {
    const browser = await playwright_1.chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
        await page.setContent(html, { waitUntil: 'load', timeout: 30000 });
        await page.pdf({ path: outPath, format: 'A4', printBackground: true, margin: { top: '16mm', bottom: '16mm', left: '12mm', right: '12mm' } });
    }
    finally {
        await context.close().catch(() => { });
        await browser.close().catch(() => { });
    }
}
async function uploadArtifact(supabase, localPath, storagePath, contentType) {
    const buf = fs_1.default.readFileSync(localPath);
    const { error } = await supabase.storage.from('application-artifacts').upload(storagePath, buf, { upsert: true, contentType });
    if (error)
        throw new Error(`artifact_upload_failed:${error.message}`);
}
async function updateAppliedJob(supabase, appliedJobId, patch) {
    await supabase.from('applied_jobs').update(patch).eq('id', appliedJobId);
}
async function upsertArtifactRow(supabase, row) {
    const { error } = await supabase.from('application_artifacts').upsert(row, { onConflict: 'applied_job_id' });
    if (error)
        throw new Error(`artifact_row_upsert_failed:${error.message}`);
}
function normalizeLabel(s) {
    return cleanText(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
async function collectFormFields(page) {
    return await page.evaluate(() => {
        const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const isVisible = (el) => {
            const r = el.getBoundingClientRect?.();
            const st = window.getComputedStyle(el);
            return !!r && r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
        };
        const els = Array.from(document.querySelectorAll('input, textarea, select'));
        const out = [];
        for (const el of els) {
            if (!isVisible(el))
                continue;
            const type = (el.tagName.toLowerCase() === 'select') ? 'select' : String(el.getAttribute('type') || (el.tagName.toLowerCase() === 'textarea' ? 'textarea' : 'text')).toLowerCase();
            if (['hidden', 'submit', 'button', 'image', 'file'].includes(type) && type !== 'file')
                continue;
            const id = el.getAttribute('id') || '';
            let label = '';
            if (id) {
                const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
                if (l)
                    label = (l.textContent || '').trim();
            }
            if (!label) {
                const wrapLabel = el.closest('label');
                if (wrapLabel)
                    label = (wrapLabel.textContent || '').trim();
            }
            if (!label) {
                const prev = el.previousElementSibling;
                if (prev && /label|span|div|p/i.test(prev.tagName))
                    label = (prev.textContent || '').trim();
            }
            const options = el.tagName.toLowerCase() === 'select'
                ? Array.from(el.querySelectorAll('option')).map((o) => String(o.textContent || '').trim()).filter(Boolean).slice(0, 30)
                : undefined;
            out.push({
                id,
                label: norm(label).slice(0, 120),
                type,
                name: String(el.getAttribute('name') || ''),
                placeholder: String(el.getAttribute('placeholder') || ''),
                options,
            });
            if (out.length >= 80)
                break;
        }
        return out;
    });
}
async function fillKnownFields(page, candidate, coverLetterText) {
    const fullName = cleanText(candidate.locked_full_name || '');
    const email = cleanText(candidate.email || '');
    const phone = cleanText(candidate.phone || '');
    const location = cleanText(candidate.current_location || '');
    const expYears = candidate.total_experience_years;
    const fields = await collectFormFields(page);
    const filled = [];
    let pastedCoverLetter = false;
    const findSelector = (f) => f.id ? `#${CSS.escape(f.id)}` : (f.name ? `[name="${f.name.replace(/"/g, '\\"')}"]` : null);
    for (const f of fields) {
        const label = normalizeLabel(`${f.label} ${f.name} ${f.placeholder}`);
        const sel = findSelector(f);
        if (!sel)
            continue;
        const locator = page.locator(sel).first();
        const visible = await locator.isVisible({ timeout: 300 }).catch(() => false);
        if (!visible)
            continue;
        const setVal = async (val, key) => {
            if (!val)
                return;
            try {
                if (f.type === 'select') {
                    await locator.selectOption({ label: val }).catch(async () => { await locator.selectOption({ value: val }).catch(() => { }); });
                }
                else {
                    await locator.fill(String(val), { timeout: 1500 });
                }
                filled.push(key);
            }
            catch { /* ignore */ }
        };
        if (/\b(first name|full name|name)\b/.test(label) && !/\b(company|last name)\b/.test(label)) {
            await setVal(fullName, 'name');
        }
        else if (/\bemail\b/.test(label)) {
            await setVal(email, 'email');
        }
        else if (/\b(phone|mobile|contact number)\b/.test(label)) {
            await setVal(phone, 'phone');
        }
        else if (/\b(location|city|current location)\b/.test(label)) {
            await setVal(location, 'location');
        }
        else if (/\b(total experience|experience years|years of experience)\b/.test(label) && expYears !== null && expYears !== undefined) {
            await setVal(String(expYears), 'experience');
        }
        else if (/\b(cover letter|why do you want|additional information|message to hiring|note)\b/.test(label)) {
            try {
                await locator.fill(coverLetterText.slice(0, 4000), { timeout: 1500 });
                pastedCoverLetter = true;
                filled.push('cover_letter');
            }
            catch { /* ignore */ }
        }
    }
    return { filled: Array.from(new Set(filled)), uploadedFile: false, pastedCoverLetter };
}
async function uploadCvIfPresent(page, pdfPath) {
    const input = page.locator('input[type="file"]').first();
    const exists = await input.count().catch(() => 0);
    if (!exists)
        return false;
    try {
        await input.setInputFiles(pdfPath, { timeout: 5000 });
        await page.waitForTimeout(1000);
        return true;
    }
    catch {
        return false;
    }
}
async function clickSubmitIfSafe(page) {
    const btn = page.locator('button[type="submit"], input[type="submit"], button:has-text("Submit application"), button:has-text("Submit"), button:has-text("Apply")').first();
    const visible = await btn.isVisible({ timeout: 1500 }).catch(() => false);
    if (!visible)
        return false;
    await btn.click({ timeout: 3000 }).catch(() => { });
    await page.waitForTimeout(2500);
    return true;
}
async function detectPortalSignals(page) {
    const pageText = cleanText(await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')).toLowerCase();
    const hasPassword = await page.locator('input[type="password"]').first().isVisible({ timeout: 500 }).catch(() => false);
    const hasLoginText = /\b(sign in|log in|login|create account|register to apply)\b/.test(pageText);
    const captcha = /\b(captcha|recaptcha|hcaptcha|verify you are human|unusual traffic)\b/.test(pageText) || await page.locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"]').first().isVisible({ timeout: 300 }).catch(() => false);
    const confirmation = /\b(application submitted|thank you for applying|your application has been submitted|application received)\b/.test(pageText);
    return { loginWall: hasPassword || hasLoginText, captcha, confirmation, pageText };
}
async function processExternalApplyJob(env, supabase, payload) {
    const appliedJobId = cleanText(payload?.appliedJobId);
    const candidateId = cleanText(payload?.candidateId);
    const targetUrl = cleanText(payload?.targetUrl);
    if (!appliedJobId || !candidateId || !targetUrl) {
        return { ok: false, reason: 'invalid_payload' };
    }
    const { data: candidate, error: cErr } = await supabase
        .from('candidates')
        .select('*')
        .eq('id', candidateId)
        .single();
    if (cErr || !candidate) {
        await updateAppliedJob(supabase, appliedJobId, { status: 'FAILED', pipeline_stage: 'FAILED', updated_at: new Date().toISOString() });
        return { ok: false, reason: 'candidate_not_found' };
    }
    const workDir = fs_1.default.mkdtempSync(path_1.default.join(os_1.default.tmpdir(), 'as-ext-'));
    const cvPdfPath = path_1.default.join(workDir, 'tailored_cv.pdf');
    const preSubmitPath = path_1.default.join(workDir, 'pre_submit.png');
    const confirmPath = path_1.default.join(workDir, 'confirmation.png');
    let browser = null;
    let context = null;
    let page = null;
    let status = 'FAILED';
    let failureReason = '';
    let submittedAt = null;
    let confirmationRef = null;
    let uploadedCv = false;
    let pastedCoverLetter = false;
    let filledFields = [];
    let coverLetterText = '';
    let emphasizedKeywords = [];
    let tailoredCvHtml = '';
    let atsName = (0, externalPacket_1.classifyExternalPortal)(targetUrl).atsName;
    let atsClassification = (0, externalPacket_1.classifyExternalPortal)(targetUrl).portalType;
    try {
        // Phase 1 & 2: Resolve Co-Pilot mode (all external ATS redirects default to CO_PILOT),
        // apply deterministic per-candidate ATS template & cohort Anti-Twin similarity check.
        const executionMode = (0, safetyStateMachine_1.resolveExecutionMode)({
            portal: 'global',
            isExternalRedirect: true,
            configuredMode: payload.executionMode || candidate.execution_mode,
        });
        const templateId = (0, antiCloningTailor_1.pickTemplateForCandidate)(candidateId);
        const jdHash = (0, antiCloningTailor_1.computeJdHash)(payload.title, payload.company, payload.jdText || '');
        const masterResume = (0, antiCloningTailor_1.extractMasterResumeJson)(candidate);
        const packet = await generateTailoredPacket(env, candidate, payload);
        coverLetterText = packet.coverLetterText;
        emphasizedKeywords = packet.emphasizedKeywords;
        // Render deterministic per-candidate ATS template if structured roles exist, else packet HTML
        tailoredCvHtml = masterResume.roles.length
            ? (0, antiCloningTailor_1.renderAtsTemplateHtml)(masterResume, {
                headline: masterResume.headline || payload.title,
                summary: masterResume.summary || coverLetterText,
                skills: dedupeStrings([...emphasizedKeywords, ...masterResume.skills], 14),
                roles: masterResume.roles,
                projects: masterResume.projects,
                education: masterResume.education,
                certifications: masterResume.certifications,
            }, templateId)
            : packet.tailoredCvHtml;
        const cohortCheck = await (0, antiCloningTailor_1.checkAndStoreCohortFingerprint)(supabase, {
            tenantId: payload.instituteId || candidate.institute_id || null,
            candidateId,
            jdHash,
            templateId,
            resumePlainText: stripHtmlToText(tailoredCvHtml),
        });
        await renderPdfFromHtml(tailoredCvHtml, cvPdfPath);
        const basePrefix = `candidates/${candidateId}/applications/${appliedJobId}`;
        const cvStoragePath = `${basePrefix}/tailored_cv.pdf`;
        await uploadArtifact(supabase, cvPdfPath, cvStoragePath, 'application/pdf');
        // CO_PILOT / Anti-Twin Review Path: never auto-submit — persist PENDING_REVIEW with signed PDF URL
        if (executionMode === 'CO_PILOT' || cohortCheck.exceeded) {
            let signedPdfUrl = null;
            try {
                const { data: signed } = await supabase.storage
                    .from('artifacts')
                    .createSignedUrl(cvStoragePath, 7 * 86400);
                signedPdfUrl = signed?.signedUrl || null;
            }
            catch {
                signedPdfUrl = null;
            }
            const suggestedAnswers = {
                coverLetter: coverLetterText,
                noticePeriod: candidate.notice_period || '15 Days or less',
                currentLocation: candidate.current_location || 'India',
                totalExperienceYears: candidate.total_experience_years ?? 0,
                emphasizedKeywords,
                templateId,
                cohortSimilarity: cohortCheck.maxSimilarity,
            };
            await upsertArtifactRow(supabase, {
                applied_job_id: appliedJobId,
                candidate_id: candidateId,
                tailored_cv_html: tailoredCvHtml,
                tailored_cv_path: cvStoragePath,
                cover_letter_text: coverLetterText,
                ats_platform: atsName,
                source_url: targetUrl,
                submitted_answers: suggestedAnswers,
                emphasized_keywords: emphasizedKeywords,
                status: 'PENDING_REVIEW',
                updated_at: new Date().toISOString(),
            });
            await updateAppliedJob(supabase, appliedJobId, {
                status: 'PENDING_REVIEW',
                execution_mode: 'CO_PILOT',
                pipeline_stage: 'PENDING_REVIEW',
                ats_platform: atsName,
                signed_pdf_url: signedPdfUrl,
                suggested_answers: suggestedAnswers,
                idempotency_key: (0, safetyStateMachine_1.buildIdempotencyKey)(candidateId, 'global', jdHash),
                updated_at: new Date().toISOString(),
            });
            return {
                ok: true,
                status: 'PENDING_REVIEW',
                executionMode: 'CO_PILOT',
                appliedJobId,
                templateId,
                cohortSimilarity: cohortCheck.maxSimilarity,
                signedPdfUrl,
            };
        }
        browser = await playwright_1.chromium.launch({ headless: true });
        context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
        page = await context.newPage();
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(1500);
        const signals = await detectPortalSignals(page);
        const classified = (0, externalPacket_1.classifyExternalPortal)(targetUrl);
        atsName = classified.atsName;
        atsClassification = classified.portalType;
        const domLoginWall = signals.loginWall || signals.captcha;
        const isLoginWall = classified.portalType === 'LOGIN_WALL' || domLoginWall;
        if (isLoginWall) {
            status = 'NEEDS_LOGIN';
            failureReason = signals.captcha ? 'CAPTCHA_BLOCK' : 'LOGIN_WALL';
            await page.screenshot({ path: preSubmitPath, fullPage: true }).catch(() => { });
        }
        else {
            // OPEN_ATS flow: fill, upload, paste cover letter, screenshot before submit, submit.
            const fillResult = await fillKnownFields(page, candidate, coverLetterText);
            filledFields = fillResult.filled;
            pastedCoverLetter = fillResult.pastedCoverLetter;
            uploadedCv = await uploadCvIfPresent(page, cvPdfPath);
            await page.screenshot({ path: preSubmitPath, fullPage: true }).catch(() => { });
            const submitted = await clickSubmitIfSafe(page);
            const post = await detectPortalSignals(page);
            if (submitted && post.confirmation) {
                status = 'APPLIED';
                submittedAt = new Date().toISOString();
                confirmationRef = `external-${Date.now()}`;
                await page.screenshot({ path: confirmPath, fullPage: true }).catch(() => { });
            }
            else if (post.loginWall || post.captcha) {
                status = 'NEEDS_LOGIN';
                failureReason = post.captcha ? 'CAPTCHA_BLOCK' : 'LOGIN_WALL';
            }
            else {
                // We prepared packet + pre-submit evidence but couldn't confirm submission.
                status = 'NEEDS_LOGIN';
                failureReason = 'MANUAL_SUBMIT_REQUIRED';
            }
        }
        const preSubmitStoragePath = fs_1.default.existsSync(preSubmitPath) ? `${basePrefix}/pre_submit.png` : null;
        const confirmStoragePath = fs_1.default.existsSync(confirmPath) ? `${basePrefix}/confirmation.png` : null;
        if (preSubmitStoragePath)
            await uploadArtifact(supabase, preSubmitPath, preSubmitStoragePath, 'image/png');
        if (confirmStoragePath)
            await uploadArtifact(supabase, confirmPath, confirmStoragePath, 'image/png');
        await upsertArtifactRow(supabase, {
            applied_job_id: appliedJobId,
            candidate_id: candidateId,
            tailored_cv_path: cvStoragePath,
            tailored_cv_storage_path: cvStoragePath,
            pre_submit_screenshot_path: preSubmitStoragePath,
            screenshot_storage_path: preSubmitStoragePath,
            confirmation_screenshot_path: confirmStoragePath,
            cover_letter_text: coverLetterText,
            ats_type: atsName,
            ats_name: atsName,
            portal_type: atsClassification,
            submission_status: status,
            failure_reason: failureReason || null,
            submitted_at: submittedAt,
            confirmation_ref: confirmationRef,
            metadata: {
                targetUrl,
                filledFields,
                uploadedCv,
                pastedCoverLetter,
                emphasizedKeywords,
            },
            updated_at: new Date().toISOString(),
        });
        await updateAppliedJob(supabase, appliedJobId, {
            status,
            pipeline_stage: status === 'APPLIED' ? 'APPLIED' : (status === 'NEEDS_LOGIN' ? 'NEEDS_LOGIN' : 'FAILED'),
            ats_platform: atsName,
            confirmation_ref: confirmationRef,
            updated_at: new Date().toISOString(),
            last_error: failureReason || null,
        });
        return { ok: true, status, appliedJobId, atsName, failureReason: failureReason || null };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        try {
            await updateAppliedJob(supabase, appliedJobId, {
                status: 'FAILED',
                pipeline_stage: 'FAILED',
                last_error: message.slice(0, 500),
                updated_at: new Date().toISOString(),
            });
        }
        catch { /* ignore */ }
        return { ok: false, status: 'FAILED', reason: message };
    }
    finally {
        try {
            if (page)
                await page.close().catch(() => { });
        }
        catch { }
        try {
            if (context)
                await context.close().catch(() => { });
        }
        catch { }
        try {
            if (browser)
                await browser.close().catch(() => { });
        }
        catch { }
        try {
            fs_1.default.rmSync(workDir, { recursive: true, force: true });
        }
        catch { }
    }
}
//# sourceMappingURL=externalApplyWorker.js.map