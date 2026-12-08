"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripNaukriNavbarNoise = stripNaukriNavbarNoise;
exports.isInvalidOrNavbarCv = isInvalidOrNavbarCv;
exports.fetchNaukriProfileAndCv = fetchNaukriProfileAndCv;
exports.buildCandidateCvLogBlock = buildCandidateCvLogBlock;
exports.syncNaukriProfileToCandidate = syncNaukriProfileToCandidate;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
function normalizeWs(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
}
function stripHtmlToText(html) {
    return normalizeWs(String(html || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h\d|section|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\n\s+/g, '\n'));
}
function stripNaukriNavbarNoise(text) {
    let t = String(text || '');
    // Remove common Naukri GNB/header noise that can leak into scraped text.
    t = t.replace(/\bJobs\s*\d*\s*Companies\s*Services\s*\d*/gi, ' ');
    t = t.replace(/\bSearch jobs here\s*\d*/gi, ' ');
    t = t.replace(/\bResume score checker\b/gi, ' ');
    t = t.replace(/\bResume quality score\b/gi, ' ');
    t = t.replace(/\bNaukri 360\b/gi, ' ');
    t = t.replace(/\bLogin\b\s*\bRegister\b/gi, ' ');
    t = t.replace(/\bEmployers Login\b/gi, ' ');
    t = t.replace(/\bView profile\b/gi, ' ');
    t = t.replace(/\bMy Naukri\b/gi, ' ');
    t = t.replace(/\bNotifications?\b/gi, ' ');
    // Leading isolated counters from guest shell (e.g. "0 0 0 Search jobs here 0")
    t = t.replace(/^(?:\s*\d+\s*){1,6}(?=[A-Za-z]|$)/, ' ');
    t = t.replace(/\s+/g, ' ').trim();
    return t;
}
function isInvalidOrNavbarCv(textOrHtml) {
    const rawStripped = stripHtmlToText(String(textOrHtml || ''));
    const stripped = stripNaukriNavbarNoise(rawStripped);
    if (stripped.length < 250)
        return true;
    // If it still looks like pure nav/header junk after stripping, reject.
    if (/^(?:home\s*)?(?:jobs|companies|services|search jobs here|login|register)\b/i.test(stripped) && stripped.length < 400)
        return true;
    return /Search jobs here|Resume score checker/i.test(stripped);
}
function parseTotalExperienceYears(text) {
    const t = String(text || '');
    // Explicit "X+ years" / "X years of experience" / "X yrs"
    const m = t.match(/(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:years?|yrs?)\s*(?:of\s+(?:total\s+)?(?:professional\s+|work\s+|it\s+)?experience)?\b/i);
    if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n >= 0 && n < 60)
            return Math.floor(n);
    }
    const ym = t.match(/(\d+)\s*(?:years?|yrs?)\s*(\d{1,2})\s*(?:months?|mos?)/i);
    if (ym) {
        const y = Number(ym[1]);
        const mo = Number(ym[2]);
        if (Number.isFinite(y) && Number.isFinite(mo))
            return Math.floor(y + (mo >= 6 ? 1 : 0));
    }
    // "Experience: 7 years" / "Total Experience - 7 Years"
    const label = t.match(/(?:total\s+experience|experience)\s*[:\-]\s*(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:years?|yrs?)/i);
    if (label) {
        const n = Number(label[1]);
        if (Number.isFinite(n) && n >= 0 && n < 60)
            return Math.floor(n);
    }
    return null;
}
function parseExperienceYearsFromDateRanges(text) {
    const t = String(text || '').replace(/\u00a0/g, ' ');
    const monthMap = {
        jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
        may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
        oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
    };
    const now = new Date();
    const nowIdx = now.getFullYear() * 12 + now.getMonth();
    const toIdx = (mon, year) => {
        const mi = monthMap[String(mon || '').toLowerCase()];
        const y = Number(year);
        if (mi === undefined || !Number.isFinite(y) || y < 1990 || y > 2100)
            return null;
        return y * 12 + mi;
    };
    let minStart = null;
    let maxEnd = null;
    const consider = (start, end) => {
        if (start == null || end == null)
            return;
        if (end < start || end > nowIdx + 1)
            return;
        if (minStart == null || start < minStart)
            minStart = start;
        if (maxEnd == null || end > maxEnd)
            maxEnd = end;
    };
    const re1 = /\b([A-Za-z]{3,9})\s+((?:19|20)\d{2})\s*(?:to|[-–—])\s*(Present|Current|Till\s*Date|Now|[A-Za-z]{3,9}\s+(?:19|20)\d{2})\b/gi;
    for (const m of t.matchAll(re1)) {
        const start = toIdx(m[1], m[2]);
        const endToken = String(m[3] || '');
        const end = /present|current|till\s*date|now/i.test(endToken)
            ? nowIdx
            : (() => { const mm = endToken.match(/([A-Za-z]{3,9})\s+((?:19|20)\d{2})/i); return mm ? toIdx(mm[1], mm[2]) : null; })();
        consider(start, end);
    }
    const re2 = /\b((?:19|20)\d{2})\s*(?:to|[-–—])\s*(Present|Current|Till\s*Date|Now|(?:19|20)\d{2})\b/gi;
    for (const m of t.matchAll(re2)) {
        const ys = Number(m[1]);
        const endToken = String(m[2] || '');
        const start = Number.isFinite(ys) ? ys * 12 : null;
        const end = /present|current|till\s*date|now/i.test(endToken)
            ? nowIdx
            : (() => { const ye = Number(endToken); return Number.isFinite(ye) ? (ye * 12 + 11) : null; })();
        consider(start, end);
    }
    if (minStart == null || maxEnd == null)
        return null;
    const months = Math.max(0, maxEnd - minStart + 1);
    const years = Math.floor(months / 12);
    return years >= 0 && years < 60 ? years : null;
}
function parseExperienceYearsFromResumeText(text) {
    const t = String(text || '');
    const explicit = parseTotalExperienceYears(t);
    if (explicit != null && explicit > 0)
        return explicit;
    const byRange = parseExperienceYearsFromDateRanges(t);
    if (byRange != null && byRange > 0)
        return byRange;
    if (explicit === 0)
        return 0;
    return byRange;
}
async function extractPdfText(filePath) {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const pdfParse = require('pdf-parse');
        const buf = fs_1.default.readFileSync(filePath);
        const parsed = await pdfParse(buf);
        return normalizeWs(String(parsed?.text || ''));
    }
    catch (err) {
        console.warn('[candidate-cv] pdf-parse unavailable/failed:', err instanceof Error ? err.message : String(err));
        return '';
    }
}
async function extractDocxText(filePath) {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const mammoth = require('mammoth');
        const result = await mammoth.extractRawText({ path: filePath });
        return normalizeWs(String(result?.value || ''));
    }
    catch {
        return '';
    }
}
async function extractResumeFileText(filePath) {
    const lower = filePath.toLowerCase();
    if (lower.endsWith('.pdf'))
        return extractPdfText(filePath);
    if (lower.endsWith('.docx') || lower.endsWith('.doc'))
        return extractDocxText(filePath);
    return '';
}
function isObj(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}
function collectStrings(v, out, depth = 0) {
    if (depth > 6 || v == null)
        return;
    if (typeof v === 'string') {
        const s = normalizeWs(v);
        if (s)
            out.push(s);
        return;
    }
    if (Array.isArray(v)) {
        for (const item of v.slice(0, 50))
            collectStrings(item, out, depth + 1);
        return;
    }
    if (isObj(v)) {
        for (const val of Object.values(v).slice(0, 80))
            collectStrings(val, out, depth + 1);
    }
}
function findNumberByKeys(obj, keys, depth = 0) {
    if (depth > 7 || obj == null)
        return null;
    if (Array.isArray(obj)) {
        for (const item of obj) {
            const found = findNumberByKeys(item, keys, depth + 1);
            if (found !== null)
                return found;
        }
        return null;
    }
    if (!isObj(obj))
        return null;
    for (const [k, v] of Object.entries(obj)) {
        const lk = k.toLowerCase();
        if (keys.includes(lk)) {
            if (typeof v === 'number' && Number.isFinite(v))
                return v;
            if (typeof v === 'string') {
                const m = v.match(/(\d+(?:\.\d+)?)/);
                if (m) {
                    const n = Number(m[1]);
                    if (Number.isFinite(n))
                        return n;
                }
            }
            if (isObj(v)) {
                // common shape { year: 7, month: 4 }
                const year = v.year ?? v.years ?? v.expYear;
                if (typeof year === 'number' && Number.isFinite(year))
                    return year;
                if (typeof year === 'string' && year.trim()) {
                    const n = Number(year);
                    if (Number.isFinite(n))
                        return n;
                }
            }
        }
        const nested = findNumberByKeys(v, keys, depth + 1);
        if (nested !== null)
            return nested;
    }
    return null;
}
function findStringByKeys(obj, keys, depth = 0) {
    if (depth > 7 || obj == null)
        return '';
    if (Array.isArray(obj)) {
        for (const item of obj) {
            const found = findStringByKeys(item, keys, depth + 1);
            if (found)
                return found;
        }
        return '';
    }
    if (!isObj(obj))
        return '';
    for (const [k, v] of Object.entries(obj)) {
        const lk = k.toLowerCase();
        if (keys.includes(lk) && typeof v === 'string' && normalizeWs(v))
            return normalizeWs(v);
        const nested = findStringByKeys(v, keys, depth + 1);
        if (nested)
            return nested;
    }
    return '';
}
function findStringArrayByKeys(obj, keys, depth = 0) {
    if (depth > 7 || obj == null)
        return [];
    if (Array.isArray(obj)) {
        // array of strings
        const strings = obj.filter((x) => typeof x === 'string').map((x) => normalizeWs(String(x))).filter(Boolean);
        if (strings.length >= 2)
            return strings;
        for (const item of obj) {
            const found = findStringArrayByKeys(item, keys, depth + 1);
            if (found.length)
                return found;
        }
        return [];
    }
    if (!isObj(obj))
        return [];
    for (const [k, v] of Object.entries(obj)) {
        const lk = k.toLowerCase();
        if (keys.includes(lk)) {
            if (Array.isArray(v)) {
                const vals = [];
                for (const item of v) {
                    if (typeof item === 'string')
                        vals.push(normalizeWs(item));
                    else if (isObj(item)) {
                        const name = findStringByKeys(item, ['name', 'label', 'skill', 'text', 'value', 'keyskill', 'itSkill']);
                        if (name)
                            vals.push(name);
                    }
                }
                const cleaned = Array.from(new Set(vals.map(normalizeWs).filter(Boolean)));
                if (cleaned.length)
                    return cleaned;
            }
            if (typeof v === 'string') {
                const parts = v.split(/,|\||\n/).map((s) => normalizeWs(s)).filter(Boolean);
                if (parts.length)
                    return Array.from(new Set(parts));
            }
        }
        const nested = findStringArrayByKeys(v, keys, depth + 1);
        if (nested.length)
            return nested;
    }
    return [];
}
function extractFromProfileJson(payloads) {
    const out = {};
    for (const payload of payloads) {
        if (!isObj(payload) && !Array.isArray(payload))
            continue;
        // Experience (prefer explicit structured fields)
        const expObj = findNumberByKeys(payload, ['totalexperience', 'total_experience', 'totalexp', 'experienceyears', 'experience_years']);
        if (expObj !== null && Number.isFinite(expObj) && expObj > 0 && out.totalExperienceYears == null) {
            out.totalExperienceYears = Math.max(0, Math.floor(expObj));
        }
        // nested experience {year, month}
        const expYear = findNumberByKeys(payload, ['expyear', 'experienceyear', 'workexpyear']);
        if (expYear !== null && expYear > 0 && out.totalExperienceYears == null)
            out.totalExperienceYears = Math.max(0, Math.floor(expYear));
        // common object path: experience.year
        const walkExp = (obj, depth = 0) => {
            if (depth > 7 || !obj || typeof obj !== 'object')
                return null;
            if (Array.isArray(obj)) {
                for (const it of obj) {
                    const r = walkExp(it, depth + 1);
                    if (r != null)
                        return r;
                }
                return null;
            }
            const rec = obj;
            for (const [k, v] of Object.entries(rec)) {
                const lk = k.toLowerCase();
                if ((lk === 'experience' || lk === 'workexperience' || lk === 'totalexperience') && isObj(v)) {
                    const y = v.year ?? v.years;
                    const n = typeof y === 'number' ? y : typeof y === 'string' ? Number(y) : NaN;
                    if (Number.isFinite(n) && n > 0)
                        return Math.floor(n);
                }
                const r = walkExp(v, depth + 1);
                if (r != null)
                    return r;
            }
            return null;
        };
        const nestedYear = walkExp(payload);
        if (nestedYear != null && nestedYear > 0 && out.totalExperienceYears == null)
            out.totalExperienceYears = nestedYear;
        if (!out.resumeHeadline) {
            out.resumeHeadline = findStringByKeys(payload, ['resumeheadline', 'resume_headline', 'headline', 'profilesummaryheadline']);
        }
        if (!out.currentLocation) {
            out.currentLocation = findStringByKeys(payload, ['currentlocation', 'current_location', 'location', 'city']);
        }
        if (!out.keySkills || out.keySkills.length === 0) {
            const skills = findStringArrayByKeys(payload, ['keyskills', 'key_skills', 'skills', 'itskills', 'techskills']);
            if (skills.length)
                out.keySkills = Array.from(new Set(skills)).slice(0, 60);
        }
        if (!out.resumeFilename) {
            const fn = findStringByKeys(payload, ['resumefilename', 'resume_filename', 'originalfilename', 'original_file_name', 'filename', 'fileName']);
            if (fn && /\.(pdf|docx?|rtf)$/i.test(fn))
                out.resumeFilename = fn;
        }
    }
    return out;
}
async function safeGotoProfile(page) {
    const captured = [];
    const interceptedJsonUrls = [];
    const failedApiStatuses = [];
    const onResponse = async (res) => {
        try {
            const url = String(res.url() || '');
            const status = Number(res.status());
            const ct = String((await res.allHeaders())['content-type'] || '');
            const isProfileApi = /(users\/self|cloudgateway-mynaukri|resman-aggregator|mynaukri|\/profile|cloud\/profile|resume)/i.test(url);
            if (isProfileApi && status >= 400 && /(cloudgateway-mynaukri|users\/self)/i.test(url)) {
                failedApiStatuses.push({ url: url.slice(0, 300), status });
            }
            if (status !== 200)
                return;
            if (!/application\/json/i.test(ct))
                return;
            // Capture users/self profile APIs (and related profile APIs). Do NOT rely on gnbapi/config.
            if (!/(users\/self|resman-aggregator|mynaukri|\/profile|cloud\/profile|resume)/i.test(url))
                return;
            if (/gnbapi\/config/i.test(url) && !/users\/self/i.test(url))
                return;
            interceptedJsonUrls.push(url);
            const json = await res.json().catch(() => null);
            if (json)
                captured.push(json);
        }
        catch {
            // ignore listener errors
        }
    };
    page.on('response', onResponse);
    const readStorageDebug = async () => {
        const cookies = await page.context().cookies().catch(() => []);
        const localStorageLen = await page.evaluate(() => {
            try {
                return Object.keys(window.localStorage || {}).length;
            }
            catch {
                return -1;
            }
        }).catch(() => -1);
        return { cookies: cookies.length, localStorageLen };
    };
    const hasAttachCv = async () => {
        return await page.locator('#lazyAttachCV, #attachCV, [id*="attachCV" i], .attachCV').first().isVisible({ timeout: 1200 }).catch(() => false);
    };
    const hasHydratedProfileSignal = async () => {
        const attach = await hasAttachCv();
        if (attach)
            return true;
        const expVisible = await page.locator('.experienceOneTheme, [class*="experienceOneTheme" i], text=/\d+\s*Years?/i').first().isVisible({ timeout: 800 }).catch(() => false);
        return expVisible;
    };
    const waitForHydratedProfile = async (timeoutMs) => {
        await page.locator('#lazyAttachCV, #attachCV, [id*="attachCV" i], .attachCV, .experienceOneTheme, [class*="experienceOneTheme" i], text=/\d+\s*Years?/i').first().waitFor({ state: 'attached', timeout: timeoutMs }).catch(() => { });
    };
    try {
        const alreadyOnProfile = /\/mnjuser\/profile/i.test(page.url());
        let didNavigate = false;
        if (!alreadyOnProfile) {
            // Clean single navigation after listener is attached.
            await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => { });
            didNavigate = true;
        }
        else {
            // Already on profile (e.g. ensureNaukriSession landed here). Wait for hydration before deciding to reload.
            await waitForHydratedProfile(8000);
            const hydrated = await hasHydratedProfileSignal();
            if (!hydrated) {
                // Single controlled reload only after waiting (never after 1.5s blind reload).
                await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => { });
                didNavigate = true;
            }
            else {
                // Give SPA a moment to emit profile APIs if listener just attached.
                await page.waitForTimeout(1200).catch(() => { });
            }
        }
        // Wait for actual profile body to hydrate (attachCV or experience text).
        await waitForHydratedProfile(15000);
        // If users/self JSON wasn't captured and DOM lacks profile signals, do one explicit navigation (only once).
        const sawUsersSelf = captured.length > 0 && interceptedJsonUrls.some((u) => /users\/self/i.test(u));
        let attachCvPresent = await hasAttachCv();
        if (!didNavigate && !sawUsersSelf && !attachCvPresent && /\/mnjuser\/profile/i.test(page.url())) {
            // Last resort: navigate once (not reload loop) to re-trigger profile APIs.
            await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => { });
            await waitForHydratedProfile(15000);
            attachCvPresent = await hasAttachCv();
        }
        else {
            attachCvPresent = attachCvPresent || await hasAttachCv();
        }
        const redirectedToLogin = /\/nlogin\//i.test(page.url());
        const storageDebug = await readStorageDebug();
        return { redirectedToLogin, sawJson: captured, interceptedJsonUrls, failedApiStatuses, attachCvPresent, storageDebug };
    }
    finally {
        page.off('response', onResponse);
    }
}
function badResumeFilename(name) {
    const n = normalizeWs(name).toLowerCase();
    if (!n)
        return true;
    if (n.includes('resume score checker'))
        return true;
    if (n.includes('naukri 360'))
        return true;
    if (n === 'download' || n === 'update resume')
        return true;
    if (!/\.(pdf|docx?|rtf)$/i.test(n) && !/\bresume\b/i.test(n))
        return true;
    return false;
}
async function fetchNaukriProfileAndCv(page, candidate, options) {
    const allowDownload = options?.allowDownload !== false;
    const { redirectedToLogin, sawJson, interceptedJsonUrls, failedApiStatuses, attachCvPresent, storageDebug } = await safeGotoProfile(page);
    if (redirectedToLogin) {
        console.warn('[candidate-cv] profile_not_authenticated - redirected to /nlogin/');
        const dbRaw = String(candidate.base_cv_html || '');
        const dbText = stripHtmlToText(dbRaw);
        const dbUsable = Boolean(dbText) && !isInvalidOrNavbarCv(dbRaw);
        return {
            resumeHeadline: '',
            experienceText: '',
            totalExperienceYears: null,
            currentLocation: '',
            preferredLocations: [],
            keySkills: [],
            resumeFilename: '',
            profileText: '',
            cvText: dbUsable ? dbText : '',
            cvSource: dbUsable ? 'db_base_cv_html' : 'missing',
            cvCharLength: dbUsable ? dbText.length : 0,
        };
    }
    // Detect auth wall / empty shell
    const authWall = await page.evaluate(() => {
        const t = (document.body?.innerText || '').toLowerCase();
        const url = location.href.toLowerCase();
        return {
            onLogin: url.includes('/nlogin/'),
            looksAuthWall: t.includes('login to continue') || t.includes('sign in to continue') || (t.includes('login') && t.includes('register') && t.length < 500),
            title: document.title || '',
            bodyLen: (document.body?.innerText || '').trim().length,
        };
    }).catch(() => ({ onLogin: false, looksAuthWall: false, title: '', bodyLen: 0 }));
    if (authWall.onLogin || authWall.looksAuthWall) {
        console.warn('[candidate-cv] profile_not_authenticated - auth wall detected', JSON.stringify({ url: page.url(), title: authWall.title }));
        const dbRaw = String(candidate.base_cv_html || '');
        const dbText = stripHtmlToText(dbRaw);
        const dbUsable = Boolean(dbText) && !isInvalidOrNavbarCv(dbRaw);
        return {
            resumeHeadline: '',
            experienceText: '',
            totalExperienceYears: null,
            currentLocation: '',
            preferredLocations: [],
            keySkills: [],
            resumeFilename: '',
            profileText: '',
            cvText: dbUsable ? dbText : '',
            cvSource: dbUsable ? 'db_base_cv_html' : 'missing',
            cvCharLength: dbUsable ? dbText.length : 0,
        };
    }
    const jsonExtract = extractFromProfileJson(sawJson);
    const scraped = await page.evaluate(() => {
        const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
        const isVisible = (el) => {
            if (!el)
                return false;
            const r = el.getBoundingClientRect?.();
            const style = window.getComputedStyle(el);
            return Boolean(style && style.visibility !== 'hidden' && style.display !== 'none' && (!r || r.height > 0));
        };
        // Scope to main profile container; explicitly exclude header/nav.
        const root = document.querySelector('main') ||
            document.querySelector('#root .profile') ||
            document.querySelector('.dashboard') ||
            document.querySelector('.user-details') ||
            document.querySelector('#root') ||
            document.body;
        const clone = root.cloneNode(true);
        clone.querySelectorAll('header, nav, .nI-gNb-header, .nI-gNb-drawer, [class*="topNav" i], [class*="navbar" i]').forEach((n) => n.remove());
        const pickText = (selectors) => {
            for (const sel of selectors) {
                const el = clone.querySelector(sel);
                const txt = norm(el?.textContent || '');
                if (txt)
                    return txt;
            }
            return '';
        };
        const pickAll = (selectors) => {
            const out = [];
            for (const sel of selectors) {
                clone.querySelectorAll(sel).forEach((el) => {
                    const txt = norm(el.textContent || '');
                    if (txt)
                        out.push(txt);
                });
            }
            return Array.from(new Set(out));
        };
        const resumeHeadline = pickText([
            '#lazyResumeHead .resumeHeadline .typ-16Bold',
            '#lazyResumeHead .resumeHeadline span',
            '.resumeHeadline .title',
            '.resumeHeadline .typ-16Bold',
            '.resumeHeadline .desc',
            '[class*="resumeHeadline"] [class*="title"]',
            '[class*="resumeHeadline"] span',
        ]);
        // Experience text - prefer dedicated experience widget/label
        let experienceText = '';
        const expCandidates = Array.from(clone.querySelectorAll('.widgetHead .exp, .exp-details, .expDet, [class*="experience"] .typ-14Medium, [class*="exp-years"], [class*="experience"]'));
        for (const el of expCandidates) {
            const txt = norm(el.textContent || '');
            if (/\d+\s*(?:years?|yrs?)/i.test(txt) && txt.length < 120) {
                experienceText = txt;
                break;
            }
        }
        if (!experienceText) {
            const label = Array.from(clone.querySelectorAll('span,div,p')).find((el) => {
                const t = norm(el.textContent || '').toLowerCase();
                return t === 'experience' || t === 'total experience';
            });
            if (label) {
                const parent = label.closest('li,div,section') || label.parentElement;
                const txt = norm(parent?.textContent || '');
                const m = txt.match(/(\d+\s*(?:Years?|Yrs?)(?:\s*\d+\s*(?:Months?|Mos?))?)/i);
                if (m)
                    experienceText = norm(m[1]);
            }
        }
        const currentLocation = pickText([
            '.location .loc',
            '.personal-detail .location span',
            '#lazyPersonalDetail .loc .typ-14Medium',
            '.loc .typ-14Medium',
            '[class*="current-location"]',
            '[class*="location"] .typ-14Medium',
        ]);
        const preferredLocations = pickAll([
            '.preferred-locations span',
            '[class*="preferredLocations"] span',
            '.location .pref-loc span',
            '.preferredLocations .typ-14Medium',
        ]);
        const keySkills = pickAll([
            '#lazyKeySkills .chip span',
            '#lazyKeySkills .chip',
            '#lazyKeySkills .keySkill .typ-14Regular span',
            '.keySkills .chip span',
            '.keySkills .chip',
            '[class*="keySkills"] [class*="chip"] span',
            '[class*="keySkills"] [class*="chip"]',
        ]).map((s) => s.replace(/^,\s*/, '').trim()).filter((s) => s && !/^key skills?$/i.test(s));
        // Resume filename ONLY from attachCV area
        let resumeFilename = '';
        const attachRoot = clone.querySelector('#lazyAttachCV, .attachCV, [id*="attachCV" i]');
        if (attachRoot) {
            const fileCandidates = Array.from(attachRoot.querySelectorAll('.truncate-ext, .resume-name-inline, .resume-name, .typ-14Medium, a, span, div, p'));
            for (const el of fileCandidates) {
                const txt = norm(el.textContent || '');
                if (/\.(pdf|docx?|rtf)\b/i.test(txt) && !/resume score checker/i.test(txt)) {
                    resumeFilename = txt;
                    break;
                }
            }
            if (!resumeFilename) {
                // sometimes filename is split (name + ext)
                const name = norm(attachRoot.querySelector('.truncate-ext, .resume-name-inline')?.textContent || '');
                const ext = norm(attachRoot.querySelector('.file-ext, .truncate-ext + span')?.textContent || '');
                const combo = norm(`${name}${ext}`);
                if (/\.(pdf|docx?|rtf)\b/i.test(combo) && !/resume score checker/i.test(combo))
                    resumeFilename = combo;
            }
            if (!resumeFilename) {
                const any = norm(attachRoot.textContent || '');
                const m = any.match(/([A-Za-z0-9 _.-]+\.(?:pdf|docx?|rtf))/i);
                if (m && !/resume score checker/i.test(m[1]))
                    resumeFilename = norm(m[1]);
            }
        }
        const sectionText = (selectors) => {
            const parts = [];
            for (const sel of selectors) {
                const el = clone.querySelector(sel);
                const txt = norm(el?.textContent || '');
                if (txt)
                    parts.push(txt);
            }
            return norm(parts.join(' | '));
        };
        const headlineSec = sectionText(['#lazyResumeHead', '.resumeHeadline']);
        const expSec = sectionText(['#lazyEmployment', '.employment', '[class*="employment" i]']);
        const eduSec = sectionText(['#lazyEducation', '.education', '[class*="education" i]']);
        const skillsSec = sectionText(['#lazyKeySkills', '.keySkills', '[class*="keySkills" i]']);
        const profileText = norm([headlineSec, experienceText, skillsSec, expSec, eduSec].filter(Boolean).join('\n')).slice(0, 12000);
        return {
            resumeHeadline,
            experienceText,
            currentLocation,
            preferredLocations,
            keySkills: Array.from(new Set(keySkills)).slice(0, 60),
            resumeFilename,
            profileText,
            visibleUrl: location.href,
            visibleTitle: document.title || '',
        };
    }).catch(() => ({
        resumeHeadline: '',
        experienceText: '',
        currentLocation: '',
        preferredLocations: [],
        keySkills: [],
        resumeFilename: '',
        profileText: '',
        visibleUrl: '',
        visibleTitle: '',
    }));
    // Merge JSON + DOM (JSON preferred when reliable)
    const resumeHeadline = normalizeWs(String(jsonExtract.resumeHeadline || scraped.resumeHeadline || ''));
    const experienceText = normalizeWs(String(scraped.experienceText || ''));
    let totalExperienceYears = null;
    // a) Naukri profile JSON
    const jsonExp = jsonExtract.totalExperienceYears;
    if (typeof jsonExp === 'number' && Number.isFinite(jsonExp) && jsonExp > 0) {
        totalExperienceYears = Math.floor(jsonExp);
    }
    // c-prep) DOM inside main (excluding header/nav) - used after PDF per requested priority.
    const domExp = parseTotalExperienceYears(experienceText) ?? parseTotalExperienceYears(scraped.profileText);
    // Will compute (b) after CV download/text extraction below.
    const currentLocation = normalizeWs(String(jsonExtract.currentLocation || scraped.currentLocation || ''));
    const preferredLocations = Array.from(new Set([...(scraped.preferredLocations || []), ...[]].map(normalizeWs).filter(Boolean))).slice(0, 20);
    const keySkills = Array.from(new Set([...(jsonExtract.keySkills || []), ...(scraped.keySkills || [])].map(normalizeWs).filter(Boolean))).slice(0, 60);
    let resumeFilename = normalizeWs(String(jsonExtract.resumeFilename || scraped.resumeFilename || ''));
    if (badResumeFilename(resumeFilename))
        resumeFilename = '';
    let cvText = '';
    let cvSource = 'missing';
    // Download actual uploaded CV only from #lazyAttachCV / .attachCV
    if (allowDownload) {
        const attachScope = page.locator('#lazyAttachCV, .attachCV, [id*="attachCV" i]').first();
        const scopeVisible = await attachScope.isVisible({ timeout: 2000 }).catch(() => false);
        if (scopeVisible) {
            const downloadSelectors = [
                '[data-ga-track*="Download" i]',
                'i[title*="Download" i]',
                'a[title*="Download" i]',
                '.icon-download',
                'button:has-text("Download")',
                'a:has-text("Download")',
            ];
            for (const sel of downloadSelectors) {
                const btn = attachScope.locator(sel).first();
                const visible = await btn.isVisible({ timeout: 800 }).catch(() => false);
                if (!visible)
                    continue;
                let tmpPath = '';
                try {
                    const [download] = await Promise.all([
                        page.waitForEvent('download', { timeout: 10000 }),
                        btn.click({ timeout: 3000 }),
                    ]);
                    const suggested = download.suggestedFilename() || resumeFilename || `naukri_resume_${candidate.id}.pdf`;
                    if (!badResumeFilename(suggested) && !resumeFilename)
                        resumeFilename = suggested;
                    tmpPath = path_1.default.join('/tmp', `naukri_cv_${candidate.id}_${Date.now()}_${suggested.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
                    await download.saveAs(tmpPath);
                    const extracted = await extractResumeFileText(tmpPath);
                    if (extracted) {
                        cvText = extracted;
                        cvSource = 'naukri_downloaded_pdf';
                        if (!badResumeFilename(suggested))
                            resumeFilename = suggested;
                        break;
                    }
                }
                catch (err) {
                    console.warn('[candidate-cv] Naukri CV download attempt failed:', sel, err instanceof Error ? err.message : String(err));
                }
                finally {
                    if (tmpPath && fs_1.default.existsSync(tmpPath)) {
                        try {
                            fs_1.default.unlinkSync(tmpPath);
                        }
                        catch { /* ignore */ }
                    }
                }
            }
        }
        else {
            console.warn('[candidate-cv] attachCV section not visible; skipping CV download');
        }
    }
    if (!cvText) {
        // Build from scraped profile sections only (never header/nav)
        const profileFallback = normalizeWs([
            resumeHeadline ? `Resume headline: ${resumeHeadline}` : '',
            experienceText ? `Experience: ${experienceText}` : '',
            currentLocation ? `Current location: ${currentLocation}` : '',
            keySkills.length ? `Key skills: ${keySkills.join(', ')}` : '',
            scraped.profileText || '',
        ].filter(Boolean).join('\n'));
        if (profileFallback && !isInvalidOrNavbarCv(profileFallback)) {
            cvText = profileFallback;
            cvSource = 'naukri_profile_dom';
        }
    }
    const dbRaw = String(candidate.base_cv_html || '');
    const dbHtmlText = stripNaukriNavbarNoise(stripHtmlToText(dbRaw));
    if (!cvText && dbHtmlText && !isInvalidOrNavbarCv(dbRaw)) {
        cvText = dbHtmlText;
        cvSource = 'db_base_cv_html';
    }
    else if (!cvText && dbHtmlText && isInvalidOrNavbarCv(dbRaw)) {
        console.warn('[candidate-cv] ignoring poisoned/navbar DB base_cv_html fallback', JSON.stringify({ candidateId: candidate.id, dbLen: dbHtmlText.length }));
    }
    cvText = stripNaukriNavbarNoise(cvText);
    // b) Downloaded PDF/DOCX resume text (explicit years or date-range) before DOM fallback.
    if (totalExperienceYears == null) {
        const resumeExp = parseExperienceYearsFromResumeText(cvText);
        if (resumeExp != null && resumeExp > 0)
            totalExperienceYears = resumeExp;
        // c) DOM fallback
        if (totalExperienceYears == null && domExp != null && domExp > 0)
            totalExperienceYears = domExp;
        if (totalExperienceYears == null && resumeExp === 0)
            totalExperienceYears = 0;
        if (totalExperienceYears == null && domExp === 0)
            totalExperienceYears = 0;
    }
    const finalAttachCvPresent = attachCvPresent || await page.locator('#lazyAttachCV, #attachCV, [id*="attachCV" i], .attachCV').first().isVisible({ timeout: 800 }).catch(() => false);
    const debugPayload = {
        candidateId: candidate.id,
        finalUrl: page.url(),
        pageTitle: await page.title().catch(() => ''),
        interceptedJsonUrls: Array.from(new Set(interceptedJsonUrls)).slice(0, 30),
        failedApiStatuses: failedApiStatuses.slice(0, 20),
        parsedExpYears: totalExperienceYears,
        resumeFilename,
        cvCharLength: cvText.length,
        cvTextFirst300: normalizeWs(stripNaukriNavbarNoise(cvText)).slice(0, 300),
    };
    if (!finalAttachCvPresent) {
        debugPayload.attachCvPresent = false;
        debugPayload.cookieCount = storageDebug.cookies;
        debugPayload.localStorageLength = storageDebug.localStorageLen;
    }
    else {
        debugPayload.attachCvPresent = true;
    }
    console.log('[naukri-profile-debug]', JSON.stringify(debugPayload));
    return {
        resumeHeadline,
        experienceText,
        totalExperienceYears,
        currentLocation,
        preferredLocations,
        keySkills,
        resumeFilename,
        profileText: normalizeWs(scraped.profileText || ''),
        cvText,
        cvSource: cvText ? cvSource : 'missing',
        cvCharLength: cvText.length,
    };
}
function buildCandidateCvLogBlock(candidate, snap) {
    const dbHtml = String(candidate.base_cv_html || '');
    const dbText = stripHtmlToText(dbHtml);
    const source = snap.cvSource || (dbText ? 'db_base_cv_html' : 'missing');
    const cvText = normalizeWs(String(snap.cvText || dbText || ''));
    const preview = cvText.slice(0, 400);
    const keywords = Array.isArray(candidate.approved_keywords) ? candidate.approved_keywords : [];
    return {
        candidateId: candidate.id,
        name: candidate.locked_full_name,
        email: candidate.email,
        total_experience_years: candidate.total_experience_years ?? null,
        current_location: candidate.current_location ?? null,
        target_roles: candidate.target_roles || [],
        approved_keywords_count: keywords.length,
        approved_keywords: keywords,
        cvSource: source,
        resumeFilename: snap.resumeFilename || null,
        cvCharLength: cvText.length,
        cvPreview: preview,
    };
}
async function syncNaukriProfileToCandidate(supabase, candidate, snap) {
    const patch = {};
    const currentExp = Number(candidate.total_experience_years);
    const hasValidNonZeroExp = Number.isFinite(currentExp) && currentExp > 0;
    if (!hasValidNonZeroExp && snap.totalExperienceYears !== null && Number.isFinite(snap.totalExperienceYears) && snap.totalExperienceYears > 0) {
        // Never overwrite a valid non-zero experience with 0/missing.
        patch.total_experience_years = Math.floor(snap.totalExperienceYears);
    }
    if (!normalizeWs(String(candidate.current_location || '')) && snap.currentLocation) {
        patch.current_location = snap.currentLocation;
    }
    const existingKeywords = Array.isArray(candidate.approved_keywords) ? candidate.approved_keywords : [];
    if (snap.keySkills.length) {
        const merged = Array.from(new Set([...existingKeywords, ...snap.keySkills].map((s) => normalizeWs(String(s))).filter(Boolean))).slice(0, 80);
        if (merged.length > existingKeywords.length) {
            patch.approved_keywords = merged;
        }
    }
    const dbHtml = String(candidate.base_cv_html || '');
    const dbText = stripHtmlToText(dbHtml);
    const dbIsPoisoned = isInvalidOrNavbarCv(dbHtml);
    // Populate base_cv_html when missing/empty/poisoned. Never overwrite with invalid scraped content.
    if (!normalizeWs(dbText) || dbIsPoisoned) {
        const cvText = normalizeWs(snap.cvText || snap.profileText || '');
        if (cvText && !isInvalidOrNavbarCv(cvText)) {
            const safe = cvText
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .slice(0, 20000);
            patch.base_cv_html = `<html><body><h1>${normalizeWs(candidate.locked_full_name || '')}</h1><pre style="white-space:pre-wrap;font-family:Arial,sans-serif;">${safe}</pre></body></html>`;
        }
    }
    // Mutate in-memory candidate immediately so the same run uses fresh values.
    if (patch.total_experience_years !== undefined)
        candidate.total_experience_years = patch.total_experience_years;
    if (patch.current_location !== undefined)
        candidate.current_location = patch.current_location;
    if (patch.approved_keywords !== undefined)
        candidate.approved_keywords = patch.approved_keywords;
    if (patch.base_cv_html !== undefined)
        candidate.base_cv_html = patch.base_cv_html;
    if (Object.keys(patch).length === 0)
        return candidate;
    const { data, error } = await supabase
        .from('candidates')
        .update(patch)
        .eq('id', candidate.id)
        .select('*')
        .single();
    if (error) {
        console.warn('[candidate-cv] failed to sync profile fields to DB:', error.message);
        return { ...candidate, ...patch };
    }
    const merged = data || { ...candidate, ...patch };
    // Keep in-memory object reference fields aligned too.
    candidate.total_experience_years = merged.total_experience_years;
    candidate.current_location = merged.current_location;
    candidate.approved_keywords = merged.approved_keywords;
    candidate.base_cv_html = merged.base_cv_html;
    return merged;
}
//# sourceMappingURL=naukriProfile.js.map