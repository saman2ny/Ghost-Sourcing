"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runNaukriCandidateLane = runNaukriCandidateLane;
exports.decryptCandidateState = decryptCandidateState;
const nodemailer_1 = __importDefault(require("nodemailer"));
const shared_core_1 = require("@autoshortlist/shared-core");
const sessionSeeding_1 = require("./sessionSeeding");
const naukriProfile_1 = require("./naukriProfile");
const resilientGoto_1 = require("./resilientGoto");
const lanePool_1 = require("./lanePool");
function nowIso() { return new Date().toISOString(); }
function makeRunLogger(supabase, candidateId, module, runRef) {
    const steps = [];
    let scoutStats = {};
    let status = 'RUNNING';
    let currentStep = 'Starting...';
    let errorMessage = null;
    let errorStack = null;
    const startedAt = nowIso();
    const persist = async (patch = {}) => {
        const row = {
            candidate_id: candidateId,
            module,
            run_ref: runRef,
            status,
            started_at: startedAt,
            current_step: currentStep,
            error_message: errorMessage,
            error_stack: errorStack,
            scout_stats: scoutStats,
            steps: steps.slice(-200),
            updated_at: nowIso(),
            ...patch,
        };
        const { error } = await supabase.from('candidate_run_logs').upsert(row, { onConflict: 'candidate_id,module,run_ref' });
        if (error)
            console.warn('[run-logs] persist failed:', error.message);
    };
    return {
        steps,
        async log(step, detail = {}, nextStatus) {
            currentStep = step;
            if (nextStatus)
                status = nextStatus;
            steps.push({ at: nowIso(), step, status, detail });
            console.log(`[run-log] ref=${runRef} ${step}`, JSON.stringify(detail));
            await persist().catch(() => { });
        },
        async setScoutStats(stats) {
            scoutStats = { ...scoutStats, ...stats };
            await persist().catch(() => { });
        },
        async fail(err, step = 'failed') {
            status = 'FAILED';
            currentStep = step;
            errorMessage = err instanceof Error ? err.message : String(err);
            errorStack = err instanceof Error ? (err.stack || null) : null;
            steps.push({ at: nowIso(), step, status: 'FAILED', detail: { error: errorMessage } });
            await persist({ finished_at: nowIso() }).catch(() => { });
        },
        async complete(detail = {}) {
            status = 'COMPLETED';
            currentStep = 'Completed.';
            steps.push({ at: nowIso(), step: 'complete', status: 'COMPLETED', detail });
            await persist({ finished_at: nowIso() }).catch(() => { });
        },
    };
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function stripHtmlToText(html) {
    return String(html || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h\d|section|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();
}
function envNum(env, key, fallback) {
    const raw = Number(env[key] ?? process.env[key]);
    return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}
function randomAppliedDelay(env) {
    const min = envNum(env, 'NAUKRI_APPLY_DELAY_MIN_MS', 8000);
    const max = Math.max(min, envNum(env, 'NAUKRI_APPLY_DELAY_MAX_MS', 14000));
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
function randomBrowseDelay() {
    // Skipped / external / already-applied / no-apply actions (fast).
    return Math.floor(Math.random() * (2000 - 1000 + 1)) + 1000;
}
function minFitScore(env) {
    const raw = Number(env.MIN_FIT_SCORE ?? process.env.MIN_FIT_SCORE ?? 80);
    return Number.isFinite(raw) && raw > 0 ? raw : 80;
}
function targetAppliesForRun(env, candidate) {
    const raw = Number(env.NAUKRI_TARGET_APPLIES);
    const configured = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 10;
    const cap = Math.min(10, Number(candidate.daily_apply_cap || 10));
    return Math.max(1, Math.min(configured, cap));
}
const GENERIC_ROLE_WORDS = new Set([
    'developer', 'engineer', 'engineering', 'senior', 'junior', 'lead', 'software',
    'associate', 'specialist', 'architect', 'manager', 'full', 'stack', 'remote',
    'india', 'fresher', 'trainee', 'intern', 'consultant', 'programmer', 'analyst',
    'executive', 'officer', 'staff', 'principal', 'sr', 'jr', 'ii', 'iii', 'iv',
    'l1', 'l2', 'l3', 'l4', 'experience', 'experienced', 'years', 'year', 'yrs',
    'yr', 'opening', 'openings', 'job', 'jobs', 'hiring', 'immediate', 'joiner',
]);
const COMPETING_STACK_RE = /(?:^|[^a-z0-9])(java|springboot|spring\s+boot|spring|j2ee|angularjs|angular|vuejs|vue|python|django|flask|php|laravel|\.net|dotnet|c#|golang|ruby|rails|react[\s-]?native|flutter|android|ios|servicenow|teamcenter|sap|salesforce|aem|blockchain|web3)(?=[^a-z0-9]|$)/i;
const OFF_DOMAIN_TERMS = [
    // competing stacks / wrong primary tech (auto-removed only if candidate has them)
    'react native', 'react-native',
    'flutter', 'android', 'ios ', 'swift', 'kotlin',
    'java ', 'java,', 'java/', 'core java', 'java developer', 'java full stack', 'j2ee', 'spring', 'springboot', 'spring boot',
    '.net', 'dotnet', 'c#', 'asp.net',
    'python', 'django', 'flask',
    'php', 'laravel', 'wordpress',
    'ruby', 'rails', 'golang', 'rust', 'c++',
    'angular', 'angularjs', 'vue', 'vuejs', 'vue.js',
    'blockchain', 'web3',
    // platform / niche / non-dev roles
    'servicenow', 'teamcenter', 'sap ', 'sap-', 'salesforce', 'aem', 'oracle', 'pega', 'workday',
    'mainframe', 'cobol', 'vlsi', 'embedded', 'autocad',
    'manual testing', 'qa engineer', 'business analyst', 'scrum master', 'project manager',
    'abap', 'hana', 'siebel', 'guidewire', 'mulesoft', 'drupal', 'data engineer', 'data scientist',
    'machine learning', 'ml engineer', 'devops', 'sre', 'site reliability',
    'network engineer', 'security engineer', 'cybersecurity', 'qa automation',
    'performance testing', 'etl', 'informatica', 'tableau', 'power bi',
];
function normalizeText(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9.+#]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function extractMeaningfulTokens(values) {
    const out = new Set();
    for (const raw of values) {
        const normalized = normalizeText(raw);
        if (!normalized)
            continue;
        for (const part of normalized.split(' ')) {
            const t = part.trim().replace(/^[.+#]+|[.+#]+$/g, '');
            if (!t || t.length < 2)
                continue;
            if (GENERIC_ROLE_WORDS.has(t))
                continue;
            if (/^\d+$/.test(t))
                continue;
            out.add(t);
            // Common variants.
            if (t === 'reactjs' || t === 'react.js' || t === 'react') {
                out.add('react');
                out.add('reactjs');
                out.add('react.js');
            }
            if (t === 'nextjs' || t === 'next.js' || t === 'next') {
                out.add('nextjs');
                out.add('next.js');
            }
            if (t === 'nodejs' || t === 'node.js' || t === 'node') {
                out.add('node');
                out.add('nodejs');
                out.add('node.js');
            }
            if (t === 'vuejs' || t === 'vue.js' || t === 'vue') {
                out.add('vue');
                out.add('vuejs');
                out.add('vue.js');
            }
            if (t === 'angularjs') {
                out.add('angular');
                out.add('angularjs');
            }
            if (t === 'typescript' || t === 'ts') {
                out.add('typescript');
                out.add('ts');
            }
            if (t === 'javascript' || t === 'js') {
                out.add('javascript');
                out.add('js');
            }
        }
        // keep dot variants from original
        const dotParts = String(raw || '').toLowerCase().match(/[a-z0-9]+\.[a-z0-9]+/g) || [];
        for (const d of dotParts)
            out.add(d);
    }
    return Array.from(out);
}
function candidateHasTerm(candidate, term) {
    const hay = [...(candidate.target_roles || []), ...(candidate.approved_keywords || [])]
        .map((v) => ` ${normalizeText(String(v))} `)
        .join(' ');
    const needle = normalizeText(term);
    if (!needle)
        return false;
    return hay.includes(` ${needle} `) || hay.includes(needle);
}
function buildRelevanceMatcher(candidate) {
    const roleTokens = extractMeaningfulTokens(candidate.target_roles || []);
    const keywordTokens = extractMeaningfulTokens(candidate.approved_keywords || []);
    const allTokens = Array.from(new Set([...roleTokens, ...keywordTokens]));
    const roleHay = normalizeText((candidate.target_roles || []).join(' '));
    const kwHay = normalizeText((candidate.approved_keywords || []).join(' '));
    const isFrontendReact = /react|reactjs|react\.js|frontend|front end|nextjs|next\.js|ui developer/.test(`${roleHay} ${kwHay}`);
    if (isFrontendReact) {
        for (const t of ['react', 'reactjs', 'react.js', 'frontend', 'front end', 'ui', 'ui developer', 'next.js', 'nextjs'])
            allTokens.push(t);
    }
    const offDomain = OFF_DOMAIN_TERMS.filter((term) => !candidateHasTerm(candidate, term));
    return {
        roleTokens: Array.from(new Set(roleTokens)),
        keywordTokens: Array.from(new Set(keywordTokens)),
        allTokens: Array.from(new Set(allTokens)),
        offDomain,
        isFrontendReact,
    };
}
function titleHasToken(titleNorm, token) {
    const t = token.toLowerCase().trim();
    if (!t)
        return false;
    // For dot-variants like react.js, require real token boundaries (avoid "react" matching inside unrelated strings oddly).
    if (t.includes('.')) {
        const re = new RegExp(`(^|[^a-z0-9+#])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9+#]|$)`, 'i');
        return re.test(titleNorm);
    }
    if (t.includes(' '))
        return titleNorm.includes(t);
    const re = new RegExp(`(^|[^a-z0-9+#])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9+#]|$)`, 'i');
    return re.test(titleNorm);
}
function candidateAllowsStackTerm(candidate, term) {
    const hay = normalizeText([...(candidate.target_roles || []), ...(candidate.approved_keywords || [])].join(' '));
    const t = normalizeText(term);
    if (!t)
        return false;
    if (hay.includes(t))
        return true;
    // Special mappings
    if (t === 'react native')
        return /react native|reactnative/.test(hay);
    if (t === 'spring boot' || t === 'springboot')
        return /spring|spring boot|springboot|java/.test(hay) && /spring/.test(hay);
    if (t === 'dotnet')
        return /\.net|dotnet|c#|asp\.net/.test(hay);
    if (t === 'c#')
        return /c#|\.net|dotnet|asp\.net/.test(hay);
    return false;
}
function hasCompetingStackMismatch(titleOrJd, candidate) {
    const raw = String(titleOrJd || '');
    if (!raw.trim())
        return null;
    const m = raw.match(COMPETING_STACK_RE);
    if (!m)
        return null;
    const found = String(m[0] || '').toLowerCase();
    // Map regex hit to a stable token for allowlist checks.
    const token = found.replace(/\s+/g, ' ').trim();
    // Allow only if candidate explicitly has that stack.
    const allow = candidateAllowsStackTerm(candidate, token)
        || (token === 'java' && candidateHasTerm(candidate, 'java'))
        || (token === 'angular' && (candidateHasTerm(candidate, 'angular') || candidateHasTerm(candidate, 'angularjs')))
        || (token === 'vue' && (candidateHasTerm(candidate, 'vue') || candidateHasTerm(candidate, 'vuejs')))
        || (token === 'python' && candidateHasTerm(candidate, 'python'))
        || (token === 'spring' && candidateHasTerm(candidate, 'spring'))
        || (token === 'spring boot' && (candidateHasTerm(candidate, 'spring boot') || candidateHasTerm(candidate, 'spring')))
        || (token === 'react native' && (candidateHasTerm(candidate, 'react native') || candidateHasTerm(candidate, 'react-native')));
    if (allow)
        return null;
    return token;
}
function isRelevantCardTitle(title, matcher, candidate) {
    const titleNorm = ` ${normalizeText(title)} `;
    if (!titleNorm.trim())
        return { keep: false, reason: 'empty_title' };
    // HARD competing-stack check FIRST (word-boundary regex on raw title).
    if (candidate) {
        const hard = hasCompetingStackMismatch(title, candidate);
        if (hard)
            return { keep: false, reason: `competing_stack:${normalizeText(hard)}` };
    }
    // OFF-DOMAIN CHECK FIRST (even if title also contains React/etc in parentheses).
    for (const term of matcher.offDomain) {
        const termNorm = normalizeText(term);
        if (!termNorm)
            continue;
        if (titleHasToken(titleNorm, termNorm) || titleNorm.includes(` ${termNorm} `)) {
            return { keep: false, reason: `off_domain:${termNorm}` };
        }
    }
    // Positive match: title must contain a real non-generic role/tech token from target_roles.
    const roleHit = matcher.roleTokens.some((t) => titleHasToken(titleNorm, t));
    if (roleHit)
        return { keep: true };
    // Strong keyword token match is allowed only when role tokens are unavailable/misconfigured.
    if (matcher.roleTokens.length === 0) {
        const keywordHit = matcher.keywordTokens.some((t) => titleHasToken(titleNorm, t));
        if (keywordHit)
            return { keep: true };
        return { keep: true }; // bad config: don't over-filter
    }
    return { keep: false, reason: 'no_primary_role_token_in_title' };
}
function parseExpRange(text) {
    const m = String(text || '').match(/(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)/i);
    if (m) {
        const minExp = Number(m[1]);
        const maxExp = Number(m[2]);
        if (Number.isFinite(minExp) && Number.isFinite(maxExp))
            return { minExp, maxExp };
    }
    const single = String(text || '').match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:yrs?|years?)/i);
    if (single) {
        const v = Number(single[1]);
        if (Number.isFinite(v))
            return { minExp: v, maxExp: v };
    }
    return { minExp: null, maxExp: null };
}
function candidateExpYears(candidate) {
    const raw = candidate.total_experience_years;
    if (raw === undefined || raw === null || String(raw).trim() === '')
        return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
}
function hasSeniorityMismatch(title, candidate) {
    const candExp = candidateExpYears(candidate);
    if (candExp === null)
        return false;
    const titleNorm = ` ${normalizeText(title)} `;
    const roleHay = ` ${normalizeText((candidate.target_roles || []).join(' '))} `;
    const roleAllows = (term) => roleHay.includes(` ${normalizeText(term)} `) || roleHay.includes(normalizeText(term));
    if (candExp >= 2) {
        for (const term of ['fresher', 'intern', 'trainee']) {
            if (titleNorm.includes(` ${term} `) && !roleAllows(term))
                return true;
        }
    }
    if (candExp <= 3) {
        for (const term of ['lead', 'principal', 'staff', 'architect', 'manager', 'head', 'vp']) {
            if ((titleNorm.includes(` ${term} `) || titleNorm.includes(` ${term.replace(/ /g, '')} `)) && !roleAllows(term))
                return true;
        }
    }
    return false;
}
function getAllowedLocationTokens(candidate) {
    const tokens = new Set(['remote', 'work from home', 'wfh', 'anywhere', 'pan india', 'pan-india', 'hybrid']);
    const add = (v) => {
        const s = String(v || '').trim().toLowerCase();
        if (!s)
            return;
        // split common composite location strings
        for (const part of s.split(/[,/|;]+/)) {
            const p = part.trim().replace(/\s+/g, ' ');
            if (p && p.length >= 2)
                tokens.add(p);
        }
    };
    add(candidate.current_location);
    const pref = candidate.preferred_locations ?? candidate.preferredLocations ?? candidate.target_locations;
    if (Array.isArray(pref))
        for (const p of pref)
            add(p);
    else
        add(pref);
    return Array.from(tokens);
}
function locationMatchesAllowed(jobLocation, allowedTokens) {
    const locNorm = normalizeText(jobLocation);
    if (!locNorm)
        return { known: false, allowed: true }; // unknown location: don't hard-drop
    const locParts = locNorm.split(/[,/|]+/).map((p) => p.trim()).filter(Boolean);
    const hay = ` ${locNorm} `;
    const remoteOk = /remote|work from home|wfh|anywhere|pan india|hybrid/.test(hay);
    if (remoteOk)
        return { known: true, allowed: true };
    for (const token of allowedTokens) {
        const t = normalizeText(token);
        if (!t)
            continue;
        if (/remote|work from home|wfh|anywhere|pan india|hybrid/.test(t))
            continue;
        if (hay.includes(` ${t} `) || hay.includes(t))
            return { known: true, allowed: true };
        // city token match against parts
        if (locParts.some((p) => p === t || p.includes(t) || t.includes(p)))
            return { known: true, allowed: true };
    }
    // If it looks like a concrete city/location string and none matched, reject.
    // Heuristic: has letters and is not just generic text.
    if (locParts.length > 0)
        return { known: true, allowed: false };
    return { known: false, allowed: true };
}
function isExperienceMismatchForCandidate(candidate, minExp, maxExp) {
    const candExp = candidateExpYears(candidate);
    if (candExp === null)
        return false;
    if (minExp === null || minExp === undefined || maxExp === null || maxExp === undefined)
        return false;
    if (!Number.isFinite(minExp) || !Number.isFinite(maxExp))
        return false;
    return !(candExp >= (minExp - 1) && candExp <= (maxExp + 1));
}
function extractExpRangeFromText(text) {
    const t = String(text || '');
    // Prefer explicit "X - Y years" / "Experience: X-Y yrs"
    const m = t.match(/(?:experience\s*[:\-]?\s*)?(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)\s*(?:\+?\s*)?(?:yrs?|years?)/i)
        || t.match(/(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)\s*(?:yrs?|years?)/i);
    if (m) {
        const minExp = Number(m[1]);
        const maxExp = Number(m[2]);
        if (Number.isFinite(minExp) && Number.isFinite(maxExp))
            return { minExp, maxExp };
    }
    return parseExpRange(t);
}
function deterministicFitScore(candidate, job) {
    const keywords = (candidate.approved_keywords || []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
    const roles = (candidate.target_roles || []).map((r) => String(r).trim().toLowerCase()).filter(Boolean);
    const hay = `${job.title || ''} ${job.company || ''} ${job.jdText || ''} ${job.location || ''}`.toLowerCase();
    const titleHay = `${job.title || ''}`.toLowerCase();
    const titleNorm = ` ${normalizeText(job.title || '')} `;
    let score = 0;
    if (keywords.length) {
        const matched = keywords.filter((k) => hay.includes(k.toLowerCase())).length;
        score += Math.round((matched / keywords.length) * 70);
    }
    else {
        score += 25;
    }
    if (roles.length) {
        const roleHit = roles.some((r) => {
            const rn = normalizeText(r);
            if (rn && titleNorm.includes(` ${rn} `))
                return true;
            const tokens = rn.split(/[^a-z0-9.+#]+/).filter((t) => t.length >= 2 && !GENERIC_ROLE_WORDS.has(t));
            if (!tokens.length)
                return false;
            const hits = tokens.filter((t) => titleHasToken(titleNorm, t) || titleHay.includes(t)).length;
            return hits >= Math.max(1, Math.ceil(tokens.length * 0.6));
        });
        score += roleHit ? 30 : 5;
    }
    else {
        score += 15;
    }
    // Strong direct title match boost (keeps local fallback useful when Groq unavailable).
    const directTitleRoleMatch = roles.some((r) => {
        const rn = normalizeText(r);
        return rn.length >= 3 && titleNorm.includes(rn);
    });
    if (directTitleRoleMatch)
        score = Math.max(score, 85);
    // Hard cap for mismatched experience/location (applies to local scoring and external quick fit).
    const expFromJob = (job.minExp !== null && job.minExp !== undefined && job.maxExp !== null && job.maxExp !== undefined)
        ? { minExp: job.minExp, maxExp: job.maxExp }
        : extractExpRangeFromText(`${job.jdText || ''} ${job.title || ''}`);
    if (isExperienceMismatchForCandidate(candidate, expFromJob.minExp, expFromJob.maxExp)) {
        score = Math.min(score, 30);
    }
    const allowedLoc = getAllowedLocationTokens(candidate);
    const locCheck = locationMatchesAllowed(String(job.location || ''), allowedLoc);
    if (locCheck.known && !locCheck.allowed) {
        score = Math.min(score, 30);
    }
    if (hasSeniorityMismatch(job.title || '', candidate)) {
        score = Math.min(score, 30);
    }
    return Math.max(0, Math.min(100, score));
}
async function safeGoto(pageRef, context, url, timeout = 30000) {
    const recreatePage = async () => {
        try {
            if (!pageRef.current.isClosed())
                await pageRef.current.close().catch(() => { });
        }
        catch { }
        pageRef.current = await context.newPage();
        return pageRef.current;
    };
    try {
        pageRef.current = await (0, resilientGoto_1.resilientGoto)(pageRef.current, url, {
            waitUntil: 'domcontentloaded',
            timeout,
            label: 'naukriRunner.safeGoto',
            resetLaneBrowser: async () => { await (0, lanePool_1.resetLaneBrowser)('naukriRunner.nav_crash'); },
            recreatePage,
        });
        return pageRef.current;
    }
    catch (err) {
        // Last-resort: if navigation threw but browser landed on a valid naukri page, keep going.
        try {
            if (!pageRef.current.isClosed()) {
                const currentUrl = pageRef.current.url();
                if (currentUrl.includes('naukri.com') && !/\/nlogin\//i.test(currentUrl)) {
                    const bodyOk = await pageRef.current.evaluate(() => ((document.body?.innerText || '').trim().length > 20)).catch(() => false);
                    if (bodyOk)
                        return pageRef.current;
                }
            }
        }
        catch { }
        throw err;
    }
}
async function scoreFitFast(env, candidate, job) {
    // Fast local baseline (always available, never blocks/fails the run).
    const localScore = deterministicFitScore(candidate, job);
    const candExp = candidateExpYears(candidate);
    const allowedLoc = getAllowedLocationTokens(candidate);
    const cvSummary = stripHtmlToText(String(candidate.base_cv_html || '')).slice(0, 1800);
    const prompt = [
        `TARGET_ROLES: ${JSON.stringify((candidate.target_roles || []).slice(0, 12))}`,
        `APPROVED_KEYWORDS: ${JSON.stringify((candidate.approved_keywords || []).slice(0, 60))}`,
        `CANDIDATE_EXPERIENCE_YEARS: ${candExp ?? ''}`,
        `CANDIDATE_LOCATION: ${String(candidate.current_location || '')}`,
        `ALLOWED_LOCATIONS: ${JSON.stringify(allowedLoc.slice(0, 12))}`,
        `CANDIDATE_CV_SUMMARY: ${cvSummary}`,
        `JOB_TITLE: ${job.title || ''}`,
        `COMPANY: ${job.company || ''}`,
        `JOB_LOCATION: ${job.location || ''}`,
        `JOB_EXPERIENCE_RANGE: ${job.expText || (job.minExp != null && job.maxExp != null ? `${job.minExp}-${job.maxExp} Yrs` : '')}`,
        `JD: ${(job.jdText || '').slice(0, 2500)}`,
    ].join('\n');
    try {
        const model = String(env.GROQ_MODEL || '');
        const isReasoningModel = /qwen|deepseek|gpt-oss|reason/i.test(model);
        const body = {
            model,
            temperature: 0,
            max_tokens: 512,
            messages: [
                {
                    role: 'system',
                    content: 'Reply with ONLY a JSON object like {"fitScore": 85}. No markdown, no explanation. If required experience does not overlap candidate experience within +/-1 year, OR the JD is strictly onsite in a different city than allowed locations, return fitScore <= 30.',
                },
                { role: 'user', content: `Score candidate-job fit from 0 to 100 using role/skills/experience/location.\n${prompt}` },
            ],
        };
        // Reasoning models can spend tokens on hidden reasoning and return empty content.
        if (isReasoningModel) {
            body.reasoning_effort = 'none';
            body.reasoning_format = 'hidden';
        }
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
            console.warn(`[worker-naukri] Groq score error status=${res.status} retryable=${retryable} body=${errBody.slice(0, 200)}`);
            return localScore;
        }
        const data = (await res.json());
        const choice = data.choices?.[0];
        const content = String(choice?.message?.content || '').trim();
        const reasoning = String(choice?.message?.reasoning || '').trim();
        const textForParse = content || reasoning;
        // Prefer explicit fitScore field; tolerate plain integer responses.
        const fitMatch = textForParse.match(/"fitScore"\s*:\s*(\d{1,3})/i);
        const bareInt = !fitMatch ? textForParse.match(/(?:^|\b)(100|\d{1,2})(?:\b|$)/) : null;
        const score = Number(fitMatch?.[1] ?? bareInt?.[1]);
        if (Number.isFinite(score)) {
            const bounded = Math.max(0, Math.min(100, Math.round(score)));
            // Enforce hard cap locally even if model ignores instruction.
            const expMismatch = isExperienceMismatchForCandidate(candidate, job.minExp ?? null, job.maxExp ?? null);
            const loc = locationMatchesAllowed(String(job.location || ''), allowedLoc);
            const competingStack = hasCompetingStackMismatch(`${job.title || ''} ${job.jdText || ''}`, candidate);
            const offDomain = !isRelevantCardTitle(job.title || '', buildRelevanceMatcher(candidate), candidate).keep;
            if (expMismatch || (loc.known && !loc.allowed) || Boolean(competingStack) || offDomain)
                return Math.min(bounded, 30);
            return bounded;
        }
        const choiceDebug = JSON.stringify({
            finish_reason: choice?.finish_reason,
            model,
            content: content.slice(0, 200),
            reasoning: reasoning.slice(0, 200),
            hasContent: Boolean(content),
            hasReasoning: Boolean(reasoning),
        });
        console.warn(`[worker-naukri] Groq score unparsable finish_reason=${String(choice?.finish_reason || '')} model=${model} choice=${choiceDebug.slice(0, 400)}`);
        return localScore;
    }
    catch (err) {
        // Genuine network/timeout/rate-limit style transport failure.
        console.warn('[worker-naukri] Groq score network/timeout fallback:', err instanceof Error ? err.message : String(err));
        return localScore;
    }
}
async function handleScreeningModalOrDrawer(page, candidate) {
    // Fast exit if Naukri already shows applied confirmation.
    const appliedNow = await page
        .locator('span:has-text("Applied"), button:has-text("Applied"), .already-applied, [class*="applied" i]')
        .first()
        .isVisible({ timeout: 250 })
        .catch(() => false);
    if (appliedNow)
        return;
    const container = page.locator('div.chatbot_Drawer, div[class*="chatbot"], div.ltCont, div[role="dialog"]').first();
    if (!(await container.isVisible({ timeout: 1500 }).catch(() => false)))
        return;
    for (let i = 0; i < 5; i += 1) {
        if (!(await container.isVisible({ timeout: 500 }).catch(() => false)))
            break;
        const bodyText = (await container.innerText().catch(() => '')).toLowerCase();
        if (bodyText.includes('successfully applied') || bodyText.includes('application submitted'))
            return;
        const input = container.locator('input[type="text"], input[type="number"], textarea').last();
        if (await input.isVisible({ timeout: 300 }).catch(() => false)) {
            const answer = bodyText.includes('location') ? (candidate.current_location || 'Bengaluru') : '1';
            await input.fill(answer).catch(() => { });
            await container.locator('button:has-text("Save"), button:has-text("Submit"), button:has-text("Send"), button:has-text("Next")').first().click().catch(() => { });
            await page.waitForTimeout(400);
            continue;
        }
        const radio = container.locator('input[type="radio"]').first();
        if (await radio.isVisible({ timeout: 250 }).catch(() => false)) {
            await radio.check().catch(() => { });
            await container.locator('button:has-text("Save"), button:has-text("Submit"), button:has-text("Apply"), button:has-text("Next")').first().click().catch(() => { });
            await page.waitForTimeout(400);
            continue;
        }
        const submit = container.locator('button:has-text("Submit"), button:has-text("Apply"), button[type="submit"]').first();
        if (await submit.isVisible({ timeout: 250 }).catch(() => false)) {
            await submit.click().catch(() => { });
            await page.waitForTimeout(400);
            continue;
        }
        break;
    }
}
async function runNaukriCandidateLane(env, supabase, context, candidate, runJob) {
    const page = await context.newPage();
    const runRef = String(runJob?.data?.runRef || (runJob?.id != null ? String(runJob.id) : `adhoc_${candidate.id}_${Date.now()}`));
    const rlog = makeRunLogger(supabase, candidate.id, 'naukri', runRef);
    const recentJobs = [];
    let processed = 0;
    let total = 0;
    const emitProgress = async (currentStep, lastJob) => {
        if (lastJob) {
            recentJobs.unshift({ ...lastJob, at: new Date().toISOString() });
            if (recentJobs.length > 8)
                recentJobs.length = 8;
        }
        const payload = {
            runRef,
            candidateId: candidate.id,
            module: 'naukri',
            status: 'RUNNING',
            processed,
            total,
            currentStep,
            recentJobs: recentJobs.slice(0, 5),
        };
        try {
            await runJob?.updateProgress(payload);
        }
        catch (err) {
            console.warn('[worker-naukri] progress update failed:', err instanceof Error ? err.message : String(err));
        }
    };
    const recordJob = async (jd, status, fitScore) => {
        const row = {
            candidate_id: candidate.id,
            module: 'naukri',
            external_job_id: jd.externalJobId,
            title: jd.title,
            company: jd.company,
            url: jd.url,
            status,
            fit_score: fitScore,
            run_ref: runRef,
            location: jd.location || candidate.current_location || null,
        };
        const { data, error } = await supabase.from('applied_jobs').insert(row).select('id, title, company, status, applied_at, location, url').single();
        if (error) {
            // Backward-compat if migration not applied yet.
            const fallback = { ...row };
            delete fallback.run_ref;
            delete fallback.location;
            await supabase.from('applied_jobs').insert(fallback);
        }
        await supabase.rpc('append_candidate_application', {
            p_candidate_id: candidate.id,
            p_entry: { module: 'naukri', externalJobId: jd.externalJobId, title: jd.title, company: jd.company, status, appliedAt: new Date().toISOString(), runRef },
        });
        return data || { title: jd.title, company: jd.company, status, location: row.location, url: jd.url };
    };
    const mailer = env.SMTP_HOST
        ? nodemailer_1.default.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_PORT === 465,
            auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        })
        : null;
    let detachExternalListener = null;
    try {
        await rlog.log('run_start', { candidateId: candidate.id, runRef });
        console.log('[candidate-cv] run start', JSON.stringify((0, naukriProfile_1.buildCandidateCvLogBlock)(candidate, {})));
        await emitProgress('Authenticating Naukri session');
        await rlog.log('session_check_start', { url: page.url() }).catch(() => { });
        const auth = await (0, sessionSeeding_1.ensureNaukriSession)(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
        await rlog.log('session_check_result', { ok: auth.ok, reason: auth.reason || null, url: page.url() }).catch(() => { });
        if (!auth.ok) {
            await supabase.from('candidates').update({ status: auth.reason === 'OTP_REQUIRED' ? 'OTP_REQUIRED' : 'VERIFICATION_REQUIRED' }).eq('id', candidate.id);
            await rlog.fail(new Error(`Session halted: ${auth.reason || 'unknown'}`), 'session_check_failed').catch(() => { });
            return { halted: auth.reason, runRef, processed, total };
        }
        // Let post-login SPA settle (but do not force a blind reload race).
        await page.waitForTimeout(1500).catch(() => { });
        let workingCandidate = candidate;
        const dbCvPoisoned = (0, naukriProfile_1.isInvalidOrNavbarCv)(String(candidate.base_cv_html || ''));
        const missingExp = candidate.total_experience_years === null
            || candidate.total_experience_years === undefined
            || Number(candidate.total_experience_years) <= 0
            || !Number.isFinite(Number(candidate.total_experience_years));
        const needsProfileSync = dbCvPoisoned || missingExp;
        if (needsProfileSync) {
            if (dbCvPoisoned)
                console.warn('[candidate-cv] detected poisoned/navbar base_cv_html; refetching Naukri profile', JSON.stringify({ candidateId: candidate.id }));
            await rlog.log('profile_sync_start', { dbCvPoisoned, missingExp, url: page.url() }).catch(() => { });
            try {
                // If ensureNaukriSession already landed on /mnjuser/profile, wait for hydrated DOM before any navigation.
                if (/\/mnjuser\/profile/i.test(page.url())) {
                    await page.locator('#lazyAttachCV, #attachCV, [id*="attachCV" i], .attachCV, .experienceOneTheme, [class*="experienceOneTheme" i], text=/\d+\s*Years?/i')
                        .first()
                        .waitFor({ state: 'attached', timeout: 8000 })
                        .catch(() => { });
                }
                const snap = await (0, naukriProfile_1.fetchNaukriProfileAndCv)(page, candidate, { allowDownload: true });
                workingCandidate = await (0, naukriProfile_1.syncNaukriProfileToCandidate)(supabase, candidate, snap);
                console.log('[candidate-cv] run profile snapshot', JSON.stringify((0, naukriProfile_1.buildCandidateCvLogBlock)(workingCandidate, snap)));
                await rlog.log('profile_sync_done', { totalExperienceYears: workingCandidate.total_experience_years ?? null, cvSource: snap.cvSource || null }).catch(() => { });
            }
            catch (err) {
                console.warn('[candidate-cv] run profile fetch failed:', err instanceof Error ? err.message : String(err));
                await rlog.log('profile_sync_failed', { error: err instanceof Error ? err.message : String(err) }).catch(() => { });
            }
        }
        else {
            console.log('[candidate-cv] run profile snapshot', JSON.stringify((0, naukriProfile_1.buildCandidateCvLogBlock)(candidate, {
                cvSource: candidate.base_cv_html ? 'db_base_cv_html' : 'missing',
                cvText: '',
            })));
            await rlog.log('profile_sync_skipped', { reason: 'not_needed' }).catch(() => { });
        }
        const { data: existingRows } = await supabase
            .from('applied_jobs')
            .select('external_job_id')
            .eq('candidate_id', candidate.id)
            .eq('module', 'naukri');
        const seen = new Set((existingRows || []).map((r) => r.external_job_id));
        for (const entry of (workingCandidate.applied_history || [])) {
            if (entry?.externalJobId)
                seen.add(entry.externalJobId);
        }
        const roles = workingCandidate.target_roles.length ? workingCandidate.target_roles : ['software-developer'];
        const targetApplies = targetAppliesForRun(env, workingCandidate);
        const maxScoutPool = 100;
        const deadlineAt = Date.now() + 19 * 60 * 1000;
        const scouted = [];
        let scoutRawCards = 0;
        let scoutAfterFilter = 0;
        let scoutDroppedIrrelevant = 0;
        let scoutDroppedExp = 0;
        let scoutDroppedLoc = 0;
        let scoutLastUrl = '';
        let scoutLastTitle = '';
        let scoutReason = '';
        const relevance = buildRelevanceMatcher(workingCandidate);
        const pageRef = { current: page };
        const externalJobIds = new Map(); // jobId -> isExternal
        const maxExternalPerRun = Math.max(0, Number(env.MAX_EXTERNAL_PER_RUN ?? process.env.MAX_EXTERNAL_PER_RUN ?? 0));
        const skipExternalJobs = String(env.SKIP_EXTERNAL_JOBS ?? process.env.SKIP_EXTERNAL_JOBS ?? 'true').toLowerCase() !== 'false';
        const markExternalFromPayload = (payload) => {
            const visit = (node) => {
                if (!node || typeof node !== 'object')
                    return;
                if (Array.isArray(node)) {
                    for (const it of node)
                        visit(it);
                    return;
                }
                const rec = node;
                const jobId = String(rec.jobId ?? rec.job_id ?? rec.jobID ?? rec.listingId ?? rec.jobListingId ?? '').match(/(\d{6,})/)?.[1] || '';
                if (jobId) {
                    const companyUrl = String(rec.companySiteUrl || rec.applyRedirectUrl || rec.redirectUrl || rec.externalApplyUrl || rec.applyUrl || rec.jdURL || '').trim();
                    const isNaukriUrl = /naukri\.com/i.test(companyUrl);
                    const extFlag = Boolean(rec.isExternalApply === true || rec.externalApply === true || rec.applyOnCompanySite === true ||
                        rec.isCompanySiteApply === true || rec.isExternal === true || rec.external === true ||
                        (companyUrl && !isNaukriUrl));
                    if (extFlag)
                        externalJobIds.set(jobId, true);
                    else if (!externalJobIds.has(jobId))
                        externalJobIds.set(jobId, false);
                }
                for (const v of Object.values(rec))
                    visit(v);
            };
            visit(payload);
        };
        // Context-level listener survives page replacements from safeGoto().
        const externalResponseHandler = async (res) => {
            try {
                const url = String(res.url() || '');
                if (!/jobapi\/v3\/search|recommendapi/i.test(url))
                    return;
                if (res.status() !== 200)
                    return;
                const ct = String((await res.allHeaders())['content-type'] || '');
                if (!/application\/json/i.test(ct))
                    return;
                const json = await res.json().catch(() => null);
                if (json)
                    markExternalFromPayload(json);
            }
            catch { /* ignore */ }
        };
        context.on('response', externalResponseHandler);
        detachExternalListener = () => { try {
            context.off('response', externalResponseHandler);
        }
        catch { /* ignore */ } };
        await emitProgress(`Scouting jobs for ${roles[0] || 'target role'} (target ${targetApplies} applies)`);
        // Let any post-login SPA redirect settle before first scout navigation.
        await pageRef.current.waitForTimeout(1200).catch(() => { });
        const buildRoleSearchUrls = (role) => {
            const slug = encodeURIComponent(role.trim().replace(/\s+/g, '-').toLowerCase());
            const cityRaw = String(workingCandidate.current_location || '').trim();
            const citySlug = encodeURIComponent(cityRaw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
            const exp = workingCandidate.total_experience_years;
            const hasExp = exp !== undefined && exp !== null && String(exp).trim() !== '' && Number.isFinite(Number(exp));
            const expQuery = hasExp ? `?experience=${encodeURIComponent(String(exp))}` : '';
            return [
                ...(citySlug ? [`https://www.naukri.com/${slug}-jobs-in-${citySlug}${expQuery}`] : []),
                `https://www.naukri.com/${slug}-jobs${expQuery}`,
                ...(citySlug ? [`https://www.naukri.com/${slug}-jobs-in-${citySlug}`] : []),
                `https://www.naukri.com/${slug}-jobs`,
                ...[2, 3, 4, 5].flatMap((n) => [
                    ...(citySlug ? [`https://www.naukri.com/${slug}-jobs-in-${citySlug}-${n}${expQuery}`] : []),
                    `https://www.naukri.com/${slug}-jobs-${n}${expQuery}`,
                    `https://www.naukri.com/${slug}-jobs-${n}`,
                ]),
            ];
        };
        const collectFromUrl = async (searchUrl) => {
            if (scouted.length >= maxScoutPool)
                return;
            if (Date.now() >= deadlineAt) {
                scoutReason = 'deadline_reached_during_scout';
                return;
            }
            try {
                await safeGoto(pageRef, context, searchUrl, 20000);
                await pageRef.current.locator('article.jobTuple, div.srp-jobtuple-wrapper, div.cust-job-tuple, div[data-job-id], a[href*="job-listings"]').first().waitFor({ state: 'attached', timeout: 8000 }).catch(() => { });
                await pageRef.current.waitForTimeout(700).catch(() => { });
                const pageTitle = (await pageRef.current.title().catch(() => ''));
                const pageTitleLower = pageTitle.toLowerCase();
                const bodyText = (await pageRef.current.locator('body').innerText().catch(() => '')).toLowerCase();
                scoutLastUrl = pageRef.current.url();
                scoutLastTitle = pageTitle;
                if (pageTitleLower.includes('access denied') || bodyText.includes('errors.edgesuite.net') || bodyText.includes("you don't have permission to access")) {
                    scoutReason = 'blocked_access_denied';
                    console.log(`[naukri-scout] url=${scoutLastUrl} title=${JSON.stringify(scoutLastTitle)} rawCards=${scoutRawCards} droppedIrrelevant=${scoutDroppedIrrelevant} droppedExp=${scoutDroppedExp} droppedLoc=${scoutDroppedLoc} kept=${scoutAfterFilter} reason=${scoutReason}`);
                    throw new Error('Blocked by Naukri CDN (Access Denied)');
                }
                if (pageRef.current.url().includes('/nlogin/')) {
                    scoutReason = 'not_logged_in';
                    console.log(`[naukri-scout] url=${scoutLastUrl} title=${JSON.stringify(scoutLastTitle)} rawCards=${scoutRawCards} droppedIrrelevant=${scoutDroppedIrrelevant} droppedExp=${scoutDroppedExp} droppedLoc=${scoutDroppedLoc} kept=${scoutAfterFilter} reason=${scoutReason}`);
                    throw new Error('NAUKRI_NOT_LOGGED_IN');
                }
                const cards = await pageRef.current.evaluate(() => {
                    const nodes = Array.from(document.querySelectorAll('article.jobTuple, div.srp-jobtuple-wrapper, div.cust-job-tuple, div[data-job-id], article[data-job-id], a[href*="job-listings"]'));
                    return nodes.map((el) => {
                        const card = el.matches('a[href*="job-listings"]') ? (el.closest('article, div.srp-jobtuple-wrapper, div.cust-job-tuple, div[data-job-id]') || el) : el;
                        const titleEl = card.querySelector('a.title, a[class*="title" i], h2 a, h3 a') || (el.matches('a[href*="job-listings"]') ? el : null);
                        const compEl = card.querySelector('a.comp-name, span.comp-name') || card.querySelector('p.comp-name, a[class*="comp-name" i]');
                        const locEl = card.querySelector('.locWdth, span.loc, span.locWdth, span[class*="loc" i], li.experience + li, li[class*="loc" i]');
                        const expEl = card.querySelector('.expwdth, span.exp, span[class*="exp" i], li.experience, span.ni-job-tuple-icon-srp-experience');
                        const href = titleEl?.getAttribute('href') || card.querySelector('a[href*="job-listings"]')?.getAttribute('href') || el.getAttribute?.('href') || '';
                        const expText = expEl?.textContent?.trim() || '';
                        const expMatch = expText.match(/(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)/i);
                        const expSingle = !expMatch ? expText.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:yrs?|years?)/i) : null;
                        const cardText = (card.textContent || '').toLowerCase();
                        const externalBadge = /company site|external|apply on company site/.test(cardText);
                        return {
                            id: card.getAttribute('data-job-id') || '',
                            title: titleEl?.textContent?.trim() || '',
                            company: compEl?.textContent?.trim() || '',
                            location: locEl?.textContent?.trim() || '',
                            expText,
                            minExp: expMatch ? Number(expMatch[1]) : (expSingle ? Number(expSingle[1]) : null),
                            maxExp: expMatch ? Number(expMatch[2]) : (expSingle ? Number(expSingle[1]) : null),
                            url: href || '',
                            externalBadge,
                        };
                    });
                });
                scoutRawCards += cards.length;
                if (cards.length === 0) {
                    console.log(`[naukri-scout-empty] status=loaded url=${scoutLastUrl} title=${JSON.stringify(scoutLastTitle)} body=${JSON.stringify(bodyText.slice(0, 200))}`);
                    return;
                }
                for (const c of cards) {
                    if (scouted.length >= maxScoutPool)
                        break;
                    const rel = isRelevantCardTitle(c.title || '', relevance, workingCandidate);
                    if (!rel.keep) {
                        scoutDroppedIrrelevant += 1;
                        continue;
                    }
                    // Experience gate (scout-time hard filter)
                    const candExp = candidateExpYears(workingCandidate);
                    const minExp = typeof c.minExp === 'number' && Number.isFinite(c.minExp) ? c.minExp : null;
                    const maxExp = typeof c.maxExp === 'number' && Number.isFinite(c.maxExp) ? c.maxExp : null;
                    if (candExp !== null && minExp !== null && maxExp !== null) {
                        if (!(candExp >= (minExp - 1) && candExp <= (maxExp + 1))) {
                            scoutDroppedExp += 1;
                            continue;
                        }
                    }
                    if (candExp !== null && candExp >= 3) {
                        const tnorm = ` ${normalizeText(c.title || '')} ${String(c.title || '').toLowerCase()} `;
                        if (/\b(fresher|intern|internship|trainee|entry level|graduate trainee)\b/.test(tnorm) || /\b0\s*[-to]\s*1\b|\b0\s*[-to]\s*2\b/.test(tnorm)) {
                            scoutDroppedExp += 1;
                            continue;
                        }
                    }
                    if (hasSeniorityMismatch(c.title || '', workingCandidate)) {
                        scoutDroppedExp += 1;
                        continue;
                    }
                    // Location gate (scout-time hard filter) - keep only candidate city or Remote/WFH/Anywhere.
                    const allowedLoc = getAllowedLocationTokens(workingCandidate);
                    const hasConcreteAllowedCity = allowedLoc.some((t) => !/remote|work from home|wfh|anywhere|pan india|hybrid/.test(normalizeText(t)));
                    const locCheck = locationMatchesAllowed(c.location || '', allowedLoc);
                    if (locCheck.known && !locCheck.allowed) {
                        scoutDroppedLoc += 1;
                        continue;
                    }
                    // If candidate has a concrete city, unknown non-remote card locations from pan-India searches are risky; drop when clearly other-city-like.
                    if (hasConcreteAllowedCity && !locCheck.known) {
                        const locNorm = normalizeText(c.location || '');
                        if (locNorm && !/remote|work from home|wfh|anywhere|pan india|india/.test(locNorm)) {
                            // Unknown city string that didn't match allowed tokens -> treat as other onsite city.
                            scoutDroppedLoc += 1;
                            continue;
                        }
                    }
                    const jobId = c.id || (c.url.match(/(\d{6,})/)?.[1] ?? '');
                    if (!jobId || seen.has(jobId) || !c.url)
                        continue;
                    const apiExternal = externalJobIds.get(jobId);
                    const isExternal = apiExternal === true || (apiExternal !== false && Boolean(c.externalBadge));
                    // Drop known externals completely when SKIP_EXTERNAL_JOBS is not 'false' (default).
                    if (isExternal && skipExternalJobs) {
                        // still keep scouting more native jobs
                        continue;
                    }
                    seen.add(jobId);
                    scouted.push({
                        externalJobId: jobId,
                        title: c.title || 'Role',
                        company: c.company || 'Company',
                        location: c.location || workingCandidate.current_location || '',
                        expText: c.expText || '',
                        minExp,
                        maxExp,
                        url: c.url.startsWith('http') ? c.url : `https://www.naukri.com${c.url}`,
                        isExternal,
                    });
                    scoutAfterFilter += 1;
                }
            }
            catch (err) {
                if (err instanceof Error && err.message === 'NAUKRI_NOT_LOGGED_IN')
                    throw err;
                console.warn('[naukri-scout] source skipped:', searchUrl, err instanceof Error ? err.message : String(err));
            }
        };
        try {
            // 1) Exact target-role searches first.
            for (const role of roles) {
                if (scouted.length >= maxScoutPool)
                    break;
                if (Date.now() >= deadlineAt) {
                    scoutReason = 'deadline_reached_during_scout';
                    break;
                }
                await emitProgress(`Scouting "${role}" on Naukri`);
                const seenUrls = new Set();
                const urls = buildRoleSearchUrls(role).filter((u) => (seenUrls.has(u) ? false : (seenUrls.add(u), true)));
                for (const searchUrl of urls) {
                    if (scouted.length >= maxScoutPool)
                        break;
                    const nativeSoFar = scouted.filter((j) => j.isExternal !== true).length;
                    if (nativeSoFar >= targetApplies * 3)
                        break;
                    await collectFromUrl(searchUrl);
                }
            }
            // 2) Recommended feed only after role searches, and only if native pool still needs cards.
            const nativeAfterRoles = scouted.filter((j) => j.isExternal !== true).length;
            if (nativeAfterRoles < targetApplies * 3 && scouted.length < maxScoutPool && Date.now() < deadlineAt) {
                await emitProgress('Scouting recommended jobs');
                await collectFromUrl('https://www.naukri.com/mnjuser/recommendedjobs');
            }
        }
        catch (err) {
            if (err instanceof Error && err.message === 'NAUKRI_NOT_LOGGED_IN') {
                return { halted: 'VERIFICATION_REQUIRED', runRef, processed, total, scouted: 0 };
            }
            throw err;
        }
        // Prioritize confirmed native-apply jobs first; push known externals to the end.
        scouted.sort((a, b) => {
            const av = a.isExternal === true ? 1 : (a.isExternal === false ? -1 : 0);
            const bv = b.isExternal === true ? 1 : (b.isExternal === false ? -1 : 0);
            return av - bv;
        });
        const nativeCount = scouted.filter((j) => j.isExternal !== true).length;
        const externalCount = scouted.length - nativeCount;
        if (scouted.length === 0 && !scoutReason) {
            scoutReason = scoutRawCards === 0
                ? 'no_cards_found'
                : 'all_cards_filtered_dedupe_or_missing_fields';
        }
        const reasonPart = scouted.length === 0 ? ` reason=${scoutReason || 'unknown'}` : (scoutReason ? ` reason=${scoutReason}` : '');
        console.log(`[naukri-scout] url=${scoutLastUrl} title=${JSON.stringify(scoutLastTitle)} rawCards=${scoutRawCards} droppedIrrelevant=${scoutDroppedIrrelevant} droppedExp=${scoutDroppedExp} droppedLoc=${scoutDroppedLoc} kept=${scoutAfterFilter} native=${nativeCount} external=${externalCount}${reasonPart}`);
        await rlog.setScoutStats({ url: scoutLastUrl, title: scoutLastTitle, rawCards: scoutRawCards, droppedIrrelevant: scoutDroppedIrrelevant, droppedExp: scoutDroppedExp, droppedLoc: scoutDroppedLoc, kept: scoutAfterFilter, native: nativeCount, external: externalCount, reason: scoutReason || null });
        await rlog.log('scout_counts', { rawCards: scoutRawCards, kept: scoutAfterFilter, native: nativeCount, external: externalCount, droppedIrrelevant: scoutDroppedIrrelevant, droppedExp: scoutDroppedExp, droppedLoc: scoutDroppedLoc, reason: scoutReason || null }).catch(() => { });
        total = scouted.length;
        await emitProgress(total ? `Found ${total} relevant jobs (${nativeCount} native, ${externalCount} external). Targeting ${targetApplies} applies (fit>=${minFitScore(env)})...` : 'No new relevant jobs found for target roles.');
        let directApplied = 0;
        let externalLogged = 0;
        const fitThreshold = minFitScore(env);
        for (let i = 0; i < scouted.length; i += 1) {
            if (directApplied >= targetApplies) {
                await emitProgress(`Target reached (${directApplied}/${targetApplies} verified applies).`);
                break;
            }
            if (Date.now() >= deadlineAt) {
                await emitProgress(`Stopped at 19-minute cap (${directApplied}/${targetApplies} verified applies).`);
                break;
            }
            const jd = scouted[i];
            try {
                await safeGoto(pageRef, context, jd.url, 15000);
                jd.jdText = (await pageRef.current.locator('section.job-desc, div.dang-inner-html, div.styles_JDC__dang-inner-html__h0K4t').first().innerText({ timeout: 2500 }).catch(() => '')).slice(0, 2500);
                // Applicability check BEFORE Groq (fast 500ms).
                const pageText = (await pageRef.current.locator('body').innerText({ timeout: 1200 }).catch(() => '')).toLowerCase();
                const applyOnCompany = await pageRef.current.locator('button:has-text("Apply on company site"), a:has-text("Apply on company site")').first().isVisible({ timeout: 500 }).catch(() => false);
                const alreadyApplied = pageText.includes('already applied') ||
                    (await pageRef.current.locator('button:has-text("Applied"), span:has-text("Already applied"), div:has-text("Already applied")').first().isVisible({ timeout: 500 }).catch(() => false));
                const jobClosed = /job (has )?expired|no longer accepting applications|no longer available|this job is closed/.test(pageText);
                if (alreadyApplied || jobClosed) {
                    console.warn(`[worker-naukri] skip ${jd.externalJobId}: ${alreadyApplied ? 'already_applied' : 'job_closed'}`);
                    if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                // JD-level competing-stack guard (catches "Java Fullstack ... (ReactJS)" cases).
                const jdCompeting = hasCompetingStackMismatch(`${jd.title || ''} ${jd.jdText || ''}`, workingCandidate);
                if (jdCompeting) {
                    console.log(`[worker-naukri] skip competing-stack(${jdCompeting}): ${jd.title} @ ${jd.company}`);
                    if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                if (applyOnCompany) {
                    // External listings must NEVER consume direct-apply quota.
                    if (externalLogged >= maxExternalPerRun) {
                        console.log(`[worker-naukri] skip external (cap ${externalLogged}/${maxExternalPerRun}): ${jd.title} @ ${jd.company}`);
                        if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                            await sleep(randomBrowseDelay());
                        continue;
                    }
                    const quickFit = deterministicFitScore(workingCandidate, jd);
                    if (quickFit >= fitThreshold) {
                        const logged = await recordJob(jd, 'EXTERNAL_REDIRECT', quickFit);
                        externalLogged += 1;
                        processed += 1;
                        await rlog.log('apply_attempt', { outcome: 'EXTERNAL_REDIRECT', title: jd.title, company: jd.company, fitScore: quickFit, url: jd.url }).catch(() => { });
                        await emitProgress(`External (${externalLogged}/${maxExternalPerRun}, ${quickFit}%): ${jd.title} @ ${jd.company}`, {
                            ...logged, title: jd.title, company: jd.company, status: 'EXTERNAL_REDIRECT', location: jd.location || candidate.current_location || '',
                        });
                    }
                    else {
                        console.log(`[worker-naukri] skip external low-fit ${quickFit} < ${fitThreshold}: ${jd.title}`);
                    }
                    if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                // Real on-site apply: lightweight fit scoring only.
                const fitScore = await scoreFitFast(env, workingCandidate, jd);
                if (fitScore < fitThreshold) {
                    console.log(`[worker-naukri] skip low-fit ${fitScore} < ${fitThreshold}: ${jd.title} @ ${jd.company}`);
                    if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                await emitProgress(`Applying (${fitScore}%): ${jd.title} @ ${jd.company} (${directApplied}/${targetApplies})`);
                // Click apply and verify confirmation (fast).
                await pageRef.current.locator('#apply-button, button:has-text("Apply")').first().click({ timeout: 8000 });
                await handleScreeningModalOrDrawer(pageRef.current, workingCandidate);
                const confirmDeadline = Date.now() + 4000;
                let confirmed = false;
                while (Date.now() < confirmDeadline) {
                    const body = (await pageRef.current.locator('body').innerText({ timeout: 800 }).catch(() => '')).toLowerCase();
                    const applyBtnVisible = await pageRef.current.locator('#apply-button, button:has-text("Apply")').first().isVisible({ timeout: 250 }).catch(() => false);
                    const appliedSignal = /successfully applied|application submitted|applied successfully|you have successfully applied/.test(body)
                        || body.includes('already applied')
                        || (await pageRef.current.locator('span:has-text("Applied"), div:has-text("Applied"), button:has-text("Applied")').first().isVisible({ timeout: 250 }).catch(() => false));
                    if (appliedSignal || !applyBtnVisible) {
                        confirmed = true;
                        break;
                    }
                    await pageRef.current.waitForTimeout(250);
                }
                if (!confirmed) {
                    console.warn(`[worker-naukri] unconfirmed apply skipped (no FAILED row): ${jd.title} @ ${jd.company}`);
                    if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                const logged = await recordJob(jd, 'APPLIED', fitScore);
                directApplied += 1;
                processed += 1;
                await rlog.log('apply_attempt', { outcome: 'APPLIED', title: jd.title, company: jd.company, fitScore, url: jd.url }).catch(() => { });
                await emitProgress(`Applied (${directApplied}/${targetApplies}, ${fitScore}%): ${jd.title} @ ${jd.company}`, {
                    ...logged, title: jd.title, company: jd.company, status: 'APPLIED', location: jd.location || candidate.current_location || '',
                });
                // Fire-and-forget plain-text mail (never blocks apply loop). Disabled by default to avoid noisy SMTP errors.
                const enableApplyEmail = String(env.ENABLE_APPLY_EMAIL ?? process.env.ENABLE_APPLY_EMAIL ?? 'false').toLowerCase() === 'true';
                if (enableApplyEmail && mailer && candidate.email) {
                    void mailer.sendMail({
                        from: env.SMTP_USER || 'no-reply@autoshortlist.local',
                        to: candidate.email,
                        subject: `[AutoShortlist] Applied: ${jd.title} at ${jd.company}`,
                        text: `Company: ${jd.company}\nRole: ${jd.title}\nFit: ${fitScore}%\nURL: ${jd.url}\n\n${jd.jdText || ''}`,
                    }).catch((e) => console.warn('[worker-naukri] mail send failed:', e instanceof Error ? e.message : String(e)));
                }
                if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt) {
                    await sleep(randomAppliedDelay(env));
                }
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.warn(`[worker-naukri] JD skipped (no FAILED row): ${jd.externalJobId} ${jd.title} - ${msg}`);
                await rlog.log('apply_attempt', { outcome: 'SKIPPED_ERROR', title: jd.title, company: jd.company, url: jd.url, error: msg }).catch(() => { });
                if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                    await sleep(randomBrowseDelay());
            }
        }
        const stoppedByDeadline = Date.now() >= deadlineAt && directApplied < targetApplies;
        await emitProgress(directApplied ? `Completed. Verified ${directApplied}/${targetApplies} direct applies.${externalLogged ? ` External logged: ${externalLogged}.` : ''}${stoppedByDeadline ? ' (19-min cap)' : ''}` : `Completed run.${externalLogged ? ` External logged: ${externalLogged}.` : ''}`);
        const result = { scouted: scouted.length, applied: directApplied, externalLogged, processed, total, runRef, targetApplies, stoppedByDeadline };
        await rlog.complete(result);
        return result;
    }
    catch (err) {
        await rlog.fail(err, 'run_failed').catch(() => { });
        throw err;
    }
    finally {
        try {
            detachExternalListener?.();
        }
        catch { /* ignore */ }
        try {
            const stateJson = JSON.stringify(await context.storageState());
            const encryptedState = await (0, shared_core_1.encryptVaultText)(supabase, stateJson, env.DB_ENCRYPTION_SECRET);
            await supabase
                .from('candidates')
                .update({
                encrypted_naukri_storage_state: encryptedState,
                encrypted_storage_state: encryptedState,
            })
                .eq('id', candidate.id);
        }
        catch (stateErr) {
            console.warn('[worker-naukri] failed to persist storageState:', stateErr instanceof Error ? stateErr.message : String(stateErr));
        }
        try {
            if (!page.isClosed())
                await page.close().catch(() => { });
        }
        catch { }
        // context is owned by caller (lanePool) or by browser context; close here only if safe
        try {
            await context.close().catch(() => { });
        }
        catch { }
    }
}
async function decryptCandidateState(supabase, candidate, secret) {
    return (0, shared_core_1.decryptVaultText)(supabase, candidate.encrypted_naukri_storage_state || candidate.encrypted_storage_state, secret);
}
//# sourceMappingURL=naukriRunner.js.map