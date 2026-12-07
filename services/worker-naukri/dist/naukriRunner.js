"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runNaukriCandidateLane = runNaukriCandidateLane;
exports.decryptCandidateState = decryptCandidateState;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const nodemailer_1 = __importDefault(require("nodemailer"));
const shared_core_1 = require("@autoshortlist/shared-core");
const sessionSeeding_1 = require("./sessionSeeding");
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function randomPaceDelay() {
    return Math.floor(Math.random() * (105000 - 85000 + 1)) + 85000;
}
async function tailorWithGroq(env, candidate, job) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
        body: JSON.stringify({
            model: env.GROQ_MODEL,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
                {
                    role: 'system',
                    content: 'Score JD fit (0-100) and tailor headline, summary, orderedSkills (STRICTLY from APPROVED_KEYWORDS), and projects. Respond ONLY with JSON: { "fitScore": number, "headline": string, "summary": string, "orderedSkills": string[], "projects": [{ "title": string, "bullets": string[] }] }',
                },
                {
                    role: 'user',
                    content: `NAME: ${candidate.locked_full_name}\nAPPROVED_KEYWORDS: ${JSON.stringify(candidate.approved_keywords)}\nJOB: ${job.title} at ${job.company}\nJD:\n${(job.jdText || '').slice(0, 5000)}`,
                },
            ],
        }),
    });
    if (!res.ok)
        throw new Error(`Groq HTTP ${res.status}`);
    const data = (await res.json());
    const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
    return {
        fitScore: Number(parsed.fitScore || 0),
        headline: String(parsed.headline || ''),
        summary: String(parsed.summary || ''),
        orderedSkills: (0, shared_core_1.sanitizeApprovedKeywords)(parsed.orderedSkills || [], candidate.approved_keywords),
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
    };
}
async function renderTailoredPdfTmp(context, candidate, tailored, jobId) {
    const tmpPath = path_1.default.join('/tmp', `tailored_${jobId.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
    const pdfPage = await context.newPage();
    try {
        const html = `<html><body style="font-family:Arial,sans-serif;padding:24px;"><h1>${candidate.locked_full_name}</h1><h3>${tailored.headline}</h3><p>${tailored.summary}</p><p><strong>Skills:</strong> ${tailored.orderedSkills.join(' | ')}</p></body></html>`;
        await pdfPage.setContent(html, { waitUntil: 'load' });
        await pdfPage.pdf({ path: tmpPath, format: 'A4', printBackground: true });
        return fs_1.default.readFileSync(tmpPath);
    }
    finally {
        await pdfPage.close().catch(() => { });
        if (fs_1.default.existsSync(tmpPath))
            fs_1.default.unlinkSync(tmpPath);
    }
}
async function handleScreeningModalOrDrawer(page, candidate) {
    const container = page.locator('div.chatbot_Drawer, div[class*="chatbot"], div.ltCont, div[role="dialog"]').first();
    if (!(await container.isVisible({ timeout: 3500 }).catch(() => false)))
        return;
    for (let i = 0; i < 8; i += 1) {
        if (!(await container.isVisible({ timeout: 1200 }).catch(() => false)))
            break;
        const text = (await container.innerText().catch(() => '')).toLowerCase();
        const input = container.locator('input[type="text"], input[type="number"], textarea').last();
        if (await input.isVisible({ timeout: 800 }).catch(() => false)) {
            const answer = text.includes('location') ? (candidate.current_location || 'Bengaluru') : '1';
            await input.fill(answer);
            await container.locator('button:has-text("Save"), button:has-text("Submit"), button:has-text("Send")').first().click().catch(() => { });
            await page.waitForTimeout(1200);
        }
        else {
            break;
        }
    }
}
async function runNaukriCandidateLane(env, supabase, context, candidate) {
    const page = await context.newPage();
    const maxJds = Math.min(25, candidate.daily_apply_cap || 25);
    const mailer = env.SMTP_HOST
        ? nodemailer_1.default.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_PORT === 465,
            auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        })
        : null;
    try {
        const auth = await (0, sessionSeeding_1.ensureNaukriSession)(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
        if (!auth.ok) {
            await supabase.from('candidates').update({ status: auth.reason === 'OTP_REQUIRED' ? 'OTP_REQUIRED' : 'VERIFICATION_REQUIRED' }).eq('id', candidate.id);
            return { halted: auth.reason };
        }
        const { data: existingRows } = await supabase
            .from('applied_jobs')
            .select('external_job_id')
            .eq('candidate_id', candidate.id)
            .eq('module', 'naukri');
        const seen = new Set((existingRows || []).map((r) => r.external_job_id));
        for (const entry of (candidate.applied_history || [])) {
            if (entry?.externalJobId)
                seen.add(entry.externalJobId);
        }
        const roles = candidate.target_roles.length ? candidate.target_roles : ['software-developer'];
        const scouted = [];
        for (const role of roles) {
            if (scouted.length >= maxJds)
                break;
            const slug = encodeURIComponent(role.trim().replace(/\s+/g, '-').toLowerCase());
            await page.goto(`https://www.naukri.com/${slug}-jobs`, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForTimeout(2500);
            const pageTitle = (await page.title().catch(() => '')).toLowerCase();
            const bodyText = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
            if (pageTitle.includes('access denied') || bodyText.includes('errors.edgesuite.net') || bodyText.includes("you don't have permission to access")) {
                throw new Error('Blocked by Naukri CDN (Access Denied)');
            }
            const cards = await page.evaluate(() => Array.from(document.querySelectorAll('article.jobTuple, div.srp-jobtuple-wrapper')).map((el) => ({
                id: el.getAttribute('data-job-id') || '',
                title: el.querySelector('a.title')?.textContent?.trim() || '',
                company: el.querySelector('a.comp-name, span.comp-name')?.textContent?.trim() || '',
                url: el.querySelector('a.title')?.getAttribute('href') || '',
            })));
            for (const c of cards) {
                if (scouted.length >= maxJds)
                    break;
                const jobId = c.id || (c.url.match(/(\d{6,})/)?.[1] ?? '');
                if (!jobId || seen.has(jobId) || !c.url)
                    continue;
                seen.add(jobId);
                scouted.push({
                    externalJobId: jobId,
                    title: c.title || 'Role',
                    company: c.company || 'Company',
                    url: c.url.startsWith('http') ? c.url : `https://www.naukri.com${c.url}`,
                });
            }
        }
        let applied = 0;
        for (let i = 0; i < scouted.length; i += 1) {
            const jd = scouted[i];
            try {
                await page.goto(jd.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
                jd.jdText = await page.locator('section.job-desc, div.dang-inner-html').first().innerText().catch(() => '');
                const tailored = await tailorWithGroq(env, candidate, jd);
                if (tailored.fitScore < 70)
                    continue;
                const pdfBuffer = await renderTailoredPdfTmp(context, candidate, tailored, jd.externalJobId);
                const isExternal = await page.locator('button:has-text("Apply on company site")').first().isVisible({ timeout: 2000 }).catch(() => false);
                const status = isExternal ? 'EXTERNAL_REDIRECT' : 'APPLIED';
                if (!isExternal) {
                    await page.locator('#apply-button, button:has-text("Apply")').first().click({ timeout: 10000 });
                    await handleScreeningModalOrDrawer(page, candidate);
                    applied += 1;
                }
                await supabase.from('applied_jobs').insert({
                    candidate_id: candidate.id,
                    module: 'naukri',
                    external_job_id: jd.externalJobId,
                    title: jd.title,
                    company: jd.company,
                    url: jd.url,
                    status,
                    fit_score: tailored.fitScore,
                });
                await supabase.rpc('append_candidate_application', {
                    p_candidate_id: candidate.id,
                    p_entry: { module: 'naukri', externalJobId: jd.externalJobId, title: jd.title, company: jd.company, status, appliedAt: new Date().toISOString() },
                });
                if (mailer && candidate.email && status === 'APPLIED') {
                    await mailer.sendMail({
                        from: env.SMTP_USER || 'no-reply@autoshortlist.local',
                        to: candidate.email,
                        subject: `[AutoShortlist] Applied: ${jd.title} at ${jd.company}`,
                        text: `Company: ${jd.company}\nRole: ${jd.title}\nURL: ${jd.url}\n\n${jd.jdText || ''}`,
                        attachments: [{ filename: `tailored_${jd.externalJobId}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }],
                    }).catch(() => { });
                }
            }
            catch (err) {
                console.error(`[worker-naukri] JD ${jd.externalJobId} failed:`, err instanceof Error ? err.message : String(err));
            }
            if (i < scouted.length - 1)
                await sleep(randomPaceDelay());
        }
        return { scouted: scouted.length, applied };
    }
    finally {
        const stateJson = JSON.stringify(await context.storageState());
        const encryptedState = await (0, shared_core_1.encryptVaultText)(supabase, stateJson, env.DB_ENCRYPTION_SECRET);
        await supabase
            .from('candidates')
            .update({
            encrypted_naukri_storage_state: encryptedState,
            encrypted_storage_state: encryptedState,
        })
            .eq('id', candidate.id);
        await context.close().catch(() => { });
    }
}
async function decryptCandidateState(supabase, candidate, secret) {
    return (0, shared_core_1.decryptVaultText)(supabase, candidate.encrypted_naukri_storage_state || candidate.encrypted_storage_state, secret);
}
//# sourceMappingURL=naukriRunner.js.map