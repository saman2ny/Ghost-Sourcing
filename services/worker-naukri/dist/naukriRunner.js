"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeSearchProgress = computeSearchProgress;
exports.runNaukriCandidateLane = runNaukriCandidateLane;
exports.runNaukriScoutCounts = runNaukriScoutCounts;
exports.decryptCandidateState = decryptCandidateState;
exports.runProfileFreshnessBoost = runProfileFreshnessBoost;
exports.fetchNaukriProfileFromLive = fetchNaukriProfileFromLive;
const nodemailer_1 = __importDefault(require("nodemailer"));
const shared_core_1 = require("@autoshortlist/shared-core");
const sessionSeeding_1 = require("./sessionSeeding");
const naukriProfile_1 = require("./naukriProfile");
const resilientGoto_1 = require("./resilientGoto");
const lanePool_1 = require("./lanePool");
const scoutPlanner_1 = require("./scoutPlanner");
const pacingPolicy_1 = require("./pacingPolicy");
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
        async setStatus(nextStatus, step = currentStep, detail = {}) {
            status = nextStatus;
            currentStep = step;
            steps.push({ at: nowIso(), step, status, detail });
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
function computeSearchProgress(params) {
    const startPage = Math.max(1, Math.floor(Number(params.startPage) || 1));
    const pagesCrawled = Math.max(0, Math.floor(Number(params.pagesCrawled) || 0));
    const pageSize = Math.max(1, Math.floor(Number(params.pageSize) || 20));
    const totalJobsAvailable = Math.max(0, Math.floor(Number(params.totalJobsAvailable) || 0));
    const rawScanned = Math.max(0, (startPage + pagesCrawled - 1) * pageSize);
    const totalScannedSoFar = totalJobsAvailable > 0 ? Math.min(totalJobsAvailable, rawScanned) : rawScanned;
    const nextPage = startPage + pagesCrawled;
    const maxPagesPerKeyword = Math.max(1, Number(process.env.NAUKRI_MAX_PAGES_PER_KEYWORD || 10));
    const noNewIdsOnValidPage = params.noNewIdsOnValidPage === true;
    const isComplete = (totalJobsAvailable > 0 && totalScannedSoFar >= totalJobsAvailable)
        || nextPage > maxPagesPerKeyword
        || (pagesCrawled > 0 && noNewIdsOnValidPage);
    return { nextPage, totalScannedSoFar, isComplete };
}
function randomAppliedDelay(env) {
    const min = envNum(env, 'NAUKRI_APPLY_DELAY_MIN_MS', 500);
    const max = Math.max(min, envNum(env, 'NAUKRI_APPLY_DELAY_MAX_MS', 900));
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
function randomBrowseDelay() {
    // Skipped / external / already-applied / no-apply actions (fast).
    return Math.floor(Math.random() * (300 - 150 + 1)) + 150;
}
function targetAppliesForRun(env, candidate) {
    const raw = Number(env.NAUKRI_TARGET_APPLIES);
    const configured = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 35;
    const cap = Math.max(35, Number(candidate.daily_apply_cap || 35));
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
const COMPETING_STACK_RE = /(?:^|[^a-z0-9])(java|springboot|spring\s+boot|spring|j2ee|angularjs|angular|vuejs|vue|python|django|flask|php|laravel|\.net|dot\s*net|dotnet|c#|golang|ruby|rails|react[\s-]?native|flutter|android|ios|servicenow|teamcenter|sap|salesforce|aem|blockchain|web3|alteryx|uipath|rpa|facets|power\s+platform|amazon\s+connect)(?=[^a-z0-9]|$)/i;
const OFF_DOMAIN_TERMS = [
    // competing stacks / wrong primary tech (auto-removed only if candidate has them)
    'react native', 'react-native',
    'flutter', 'android', 'ios ', 'swift', 'kotlin',
    'java ', 'java,', 'java/', 'core java', 'java developer', 'java full stack', 'j2ee', 'spring', 'springboot', 'spring boot',
    '.net', 'dot net', 'dotnet', 'c#', 'asp.net',
    'python', 'django', 'flask',
    'php', 'laravel', 'wordpress',
    'ruby', 'rails', 'golang', 'rust', 'c++',
    'angular', 'angularjs', 'vue', 'vuejs', 'vue.js',
    'blockchain', 'web3',
    // platform / niche / non-dev roles
    'servicenow', 'teamcenter', 'sap ', 'sap-', 'salesforce', 'aem', 'oracle', 'pega', 'workday',
    'mainframe', 'cobol', 'vlsi', 'embedded', 'autocad',
    'alteryx', 'uipath', 'rpa', 'facets', 'power platform', 'copilot', 'amazon connect', 'l2/l3', 'triple a',
    'manual testing', 'qa engineer', 'qa analyst', 'business analyst', 'scrum master', 'project manager',
    'abap', 'hana', 'siebel', 'guidewire', 'mulesoft', 'drupal', 'data engineer', 'data scientist',
    'ai ml', 'ai/ml', 'agentic ai', 'machine learning', 'ml engineer', 'devops', 'sre', 'site reliability',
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
    return hay.includes(` ${needle} `);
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
    const hay = ` ${normalizeText([...(candidate.target_roles || []), ...(candidate.approved_keywords || [])].join(' '))} `;
    const t = normalizeText(term);
    if (!t)
        return false;
    if (hay.includes(` ${t} `))
        return true;
    // Special mappings
    if (t === 'react native')
        return /react native|reactnative/.test(hay);
    if (t === 'spring boot' || t === 'springboot')
        return /\b(spring|spring boot|springboot)\b/.test(hay);
    if (t === 'dotnet')
        return /\.net|\bdotnet\b|c#|asp\.net/.test(hay);
    if (t === 'c#')
        return /c#|\.net|\bdotnet\b|asp\.net/.test(hay);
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
function isRelevantCardTitle(title, matcher, candidate, cardSkills) {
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
    // Positive match: title or card skills must contain a real non-generic role/tech token from target_roles, approved_keywords, or frontend aliases.
    const combinedNorm = cardSkills ? `${titleNorm} ${normalizeText(cardSkills)} ` : titleNorm;
    const positiveHit = matcher.allTokens.some((t) => titleHasToken(combinedNorm, t));
    if (positiveHit)
        return { keep: true };
    if (matcher.allTokens.length === 0) {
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
function hasCompetingBackendOrErpTitle(titleRaw, candidate) {
    const title = String(titleRaw || '').trim();
    if (!title)
        return null;
    const hay = ` ${normalizeText([...(candidate.target_roles || []), ...(candidate.approved_keywords || [])].join(' '))} `;
    const has = (terms) => terms.some((t) => hay.includes(` ${normalizeText(t)} `));
    const guards = [
        { label: 'java', re: /\bjava\b/i, allowIf: ['java', 'j2ee', 'core java', 'java full stack', 'java developer'] },
        { label: 'spring', re: /\bspring(\s*boot)?\b/i, allowIf: ['spring', 'spring boot', 'springboot', 'java'] },
        { label: 'dotnet', re: /(\.net\b|\bdot\s*net\b|\basp\.net\b|\bc#\b|\bdotnet\b)/i, allowIf: ['.net', 'dotnet', 'c#', 'asp.net', 'dot net'] },
        { label: 'sap', re: /\b(sap|abap|s\/4\s*hana|s4hana)\b/i, allowIf: ['sap', 'abap', 's4hana', 'sap abap'] },
        { label: 'jde', re: /\b(jde|jd\s*edwards)\b/i, allowIf: ['jde', 'jd edwards'] },
        { label: 'salesforce', re: /\b(salesforce|sfcc|sfdc|apex)\b/i, allowIf: ['salesforce', 'sfcc', 'sfdc', 'apex'] },
        { label: 'oracle_erp', re: /\b(oracle\s*(ebs|fusion|apps)|peoplesoft|siebel|workday)\b/i, allowIf: ['oracle ebs', 'oracle fusion', 'peoplesoft', 'siebel', 'workday'] },
        { label: 'php', re: /\b(php|laravel|symfony|drupal|magento|wordpress)\b/i, allowIf: ['php', 'laravel', 'symfony', 'drupal', 'magento', 'wordpress'] },
        { label: 'python', re: /\b(python|django|flask|fastapi)\b/i, allowIf: ['python', 'django', 'flask', 'fastapi'] },
        { label: 'golang', re: /\b(golang)\b/i, allowIf: ['golang', 'go'] },
        { label: 'ruby', re: /\b(ruby\s+on\s+rails|ror)\b/i, allowIf: ['ruby', 'ruby on rails', 'ror'] },
        { label: 'mainframe', re: /\b(mainframe|cobol|as400|as\/400)\b/i, allowIf: ['mainframe', 'cobol', 'as400'] },
        { label: 'servicenow', re: /\bservicenow\b/i, allowIf: ['servicenow'] },
        { label: 'aem', re: /\b(aem|adobe\s*experience\s*manager|adobe\s*target)\b/i, allowIf: ['aem', 'adobe experience manager', 'adobe target'] },
        { label: 'mulesoft', re: /\bmulesoft\b/i, allowIf: ['mulesoft'] },
        { label: 'snowflake', re: /\bsnowflake\b/i, allowIf: ['snowflake'] },
        { label: 'scada', re: /\b(scada|plc)\b/i, allowIf: ['scada', 'plc'] },
    ];
    for (const g of guards) {
        if (g.re.test(title) && !has(g.allowIf))
            return g.label;
    }
    return null;
}
function hasExcludedPrimaryBackendStack(titleRaw, candidate) {
    const title = String(titleRaw || '').toLowerCase();
    if (!title)
        return null;
    const approved = new Set((candidate.approved_keywords || []).map((k) => normalizeText(String(k || ''))).filter(Boolean));
    const allow = (token) => approved.has(normalizeText(token));
    const checks = [
        { label: 'java', re: /\bjava\b/i, token: 'java' },
        { label: 'dotnet', re: /\b(\.net|dot\s*net|asp\.net|c#)\b/i, token: '.net' },
        { label: 'php', re: /\bphp\b/i, token: 'php' },
        { label: 'python', re: /\bpython\b/i, token: 'python' },
    ];
    for (const c of checks) {
        if (c.re.test(title) && !allow(c.token) && !(c.token === '.net' && (allow('dotnet') || allow('c#'))))
            return c.label;
    }
    return null;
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
async function extractNaukriMatchBadges(page) {
    const empty = {
        found: false,
        keyskillsMatched: false,
        keyskillsExplicitlyUnmatched: false,
        locationMatched: false,
        locationExplicitlyUnmatched: false,
        workExperienceMatched: false,
        workExperienceExplicitlyUnmatched: false,
        raw: {},
    };
    try {
        // Lazy-loaded on many JDs: scroll down and bring "Job match score" into view (fast).
        await page.evaluate(() => { try {
            window.scrollBy(0, 700);
        }
        catch { /* ignore */ } }).catch(() => { });
        const matchHeading = page.locator('text=/Job match score/i').first();
        await matchHeading.waitFor({ state: 'attached', timeout: 1200 }).catch(() => { });
        await matchHeading.scrollIntoViewIfNeeded().catch(() => { });
        await page.waitForTimeout(100).catch(() => { });
        const result = await page.evaluate(() => {
            const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
            const isVisible = (el) => {
                const r = el.getBoundingClientRect?.();
                const st = window.getComputedStyle(el);
                return !!r && r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
            };
            const labelMap = {
                'keyskills': 'keyskills',
                'key skills': 'keyskills',
                'skills': 'keyskills',
                'location': 'location',
                'work experience': 'workExperience',
                'experience': 'workExperience',
            };
            // Strictly require the real "Job match score" container that ALSO contains the detail badges
            // (Keyskills / Location / Work Experience). Never pick the heading-only wrapper or document.body.
            const headEl = Array.from(document.querySelectorAll('span,div,h2,h3')).find((el) => /^job match score$/i.test((el.textContent || '').trim()));
            let container = null;
            if (headEl) {
                let p = headEl.parentElement;
                while (p && p !== document.body) {
                    const t = norm(p.innerText || '');
                    if (t.includes('keyskills') || t.includes('key skills') || t.includes('work experience')) {
                        container = p;
                        break;
                    }
                    p = p.parentElement;
                }
            }
            if (!container) {
                const all = Array.from(document.querySelectorAll('div,section,aside,ul'));
                const matchingContainers = all.filter((el) => {
                    if (!isVisible(el))
                        return false;
                    const txt = norm(el.innerText || '');
                    return txt.includes('job match score') && (txt.includes('keyskills') || txt.includes('work experience')) && txt.length < 3000;
                });
                matchingContainers.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
                container = matchingContainers[0] || null;
            }
            if (!container)
                return {};
            const out = {};
            // Fast exact path: Naukri renders each row as <div class="styles_MS__details__..."><i class="ni-icon-check_circle|ni-icon-crossMatchscore"></i><span>Keyskills</span></div>
            const detailRows = Array.from(container.querySelectorAll('[class*="MS__details"], [class*="match-score"] > div'));
            for (const row of detailRows) {
                const labelTxt = norm(row.querySelector('span')?.innerText || row.innerText || '');
                if (!labelTxt || labelTxt.includes('early applicant'))
                    continue;
                const key = labelMap[labelTxt];
                if (!key)
                    continue;
                const iconEl = row.querySelector('i, svg');
                const icls = String(iconEl?.className || '').toLowerCase();
                if (icls.includes('check_circle') || icls.includes('check')) {
                    out[key] = { matched: true, unmatched: false, text: labelTxt };
                    continue;
                }
                if (icls.includes('crossmatchscore') || icls.includes('cross') || icls.includes('close')) {
                    out[key] = { matched: false, unmatched: true, text: labelTxt };
                    continue;
                }
            }
            if (out.keyskills || out.location || out.workExperience) {
                return out;
            }
            const nodes = Array.from(container.querySelectorAll('div,span,li,p,label,section,i,button,a')).filter((el) => isVisible(el));
            for (const el of nodes) {
                const txt = norm(el.innerText || el.textContent || '');
                if (!txt || txt.length > 80)
                    continue;
                if (txt.includes('early applicant'))
                    continue;
                const key = labelMap[txt];
                if (!key)
                    continue;
                // Look for match/mismatch signals in the label element and nearby ancestors/siblings.
                const candidates = [el];
                if (el.parentElement)
                    candidates.push(el.parentElement);
                if (el.parentElement?.parentElement)
                    candidates.push(el.parentElement.parentElement);
                if (el.previousElementSibling)
                    candidates.push(el.previousElementSibling);
                if (el.nextElementSibling)
                    candidates.push(el.nextElementSibling);
                let matched = false;
                let unmatched = false;
                for (const c of candidates) {
                    const cls = String(c.className || '').toLowerCase();
                    const aria = String(c.getAttribute?.('aria-label') || '').toLowerCase();
                    const title = String(c.getAttribute?.('title') || '').toLowerCase();
                    const dataTest = String(c.getAttribute?.('data-testid') || '').toLowerCase();
                    const textBlob = norm(c.innerText || c.textContent || '');
                    const blob = ` ${cls} ${aria} ${title} ${dataTest} ${textBlob} `;
                    const hasCross = /[×✕✖⊗]/.test(c.innerText || c.textContent || '') || /(\bunmatch|mismatch|cross|close|not[\s_-]*match\b)/.test(blob) || /ni-icon-cross|icon.*cross|cross.*icon|close_circle|cancel/.test(blob);
                    const hasCheck = /[✓✔]/.test(c.innerText || c.textContent || '') || /(\bmatch\b|\bmatched\b|tick|check|green|success)/.test(blob) || /ni-icon-check|icon.*check|check.*icon|check_circle/.test(blob);
                    if (hasCheck && !hasCross)
                        matched = true;
                    if (hasCross && !hasCheck)
                        unmatched = true;
                    // SVG/icon hints
                    const icons = Array.from(c.querySelectorAll?.('svg, i, [class*="icon"], [class*="ni-icon"]') || []);
                    for (const icon of icons) {
                        const icls = String(icon.className?.toString?.() || icon.getAttribute?.('class') || '').toLowerCase();
                        const istyle = String(icon.getAttribute?.('style') || '').toLowerCase();
                        const fill = String(icon.getAttribute?.('fill') || '').toLowerCase();
                        const iconText = String(icon.textContent || '');
                        const iconBlob = ` ${icls} ${istyle} ${fill} ${norm(iconText)} `;
                        const iconCross = /[×✕✖⊗]/.test(iconText) || /cross|close|mismatch|unmatch|cancel/.test(iconBlob);
                        const iconCheck = /[✓✔]/.test(iconText) || /check|tick|success|matched|green/.test(iconBlob);
                        if (iconCheck && !iconCross)
                            matched = true;
                        if (iconCross && !iconCheck)
                            unmatched = true;
                    }
                }
                // If still unknown, infer from computed color / backgroundColor on icon-like children.
                if (!matched && !unmatched) {
                    const isGreenRgb = (s) => {
                        const matches = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g) || [];
                        return matches.some((m) => {
                            const p = m.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
                            if (!p)
                                return false;
                            const r = Number(p[1]), g = Number(p[2]), b = Number(p[3]);
                            return g >= 110 && g > r + 25 && g > b + 20;
                        });
                    };
                    for (const c of candidates) {
                        const iconEls = [c, ...Array.from(c.querySelectorAll?.('i, svg path, svg circle, svg, span') || [])];
                        for (const icon of iconEls) {
                            try {
                                const st = window.getComputedStyle(icon);
                                const color = `${st.color || ''} ${st.backgroundColor || ''} ${st.fill || ''} ${st.stroke || ''}`.toLowerCase();
                                if (isGreenRgb(color)) {
                                    matched = true;
                                    break;
                                }
                                if (/rgb\(\s*(2[0-4]\d|25[0-5]),\s*(\d{1,2}|1[0-2]\d),/.test(color))
                                    unmatched = true;
                            }
                            catch { /* ignore */ }
                        }
                        if (matched)
                            break;
                    }
                }
                const prev = out[key];
                out[key] = {
                    matched: Boolean(prev?.matched || (matched && !unmatched)),
                    unmatched: Boolean(prev?.unmatched || (unmatched && !matched)),
                    text: txt,
                };
            }
            return out;
        });
        const keyskills = result?.keyskills;
        const location = result?.location;
        const workExperience = result?.workExperience;
        const found = Boolean(keyskills || location || workExperience);
        return {
            found,
            keyskillsMatched: Boolean(keyskills?.matched && !keyskills?.unmatched),
            keyskillsExplicitlyUnmatched: Boolean(keyskills?.unmatched && !keyskills?.matched),
            locationMatched: Boolean(location?.matched && !location?.unmatched),
            locationExplicitlyUnmatched: Boolean(location?.unmatched && !location?.matched),
            workExperienceMatched: Boolean(workExperience?.matched && !workExperience?.unmatched),
            workExperienceExplicitlyUnmatched: Boolean(workExperience?.unmatched && !workExperience?.matched),
            raw: {
                keyskills: keyskills ? (keyskills.matched ? 'matched' : keyskills.unmatched ? 'unmatched' : 'unknown') : 'missing',
                location: location ? (location.matched ? 'matched' : location.unmatched ? 'unmatched' : 'unknown') : 'missing',
                workExperience: workExperience ? (workExperience.matched ? 'matched' : workExperience.unmatched ? 'unmatched' : 'unknown') : 'missing',
            },
        };
    }
    catch {
        return empty;
    }
}
async function handleScreeningModalOrDrawer(page, candidate) {
    const container = page.locator('div.chatbot_Drawer, div[class*="chatbot_Drawer"], div.ltCont, div[role="dialog"]').first();
    if (!(await container.isVisible({ timeout: 2500 }).catch(() => false)))
        return { unresolvedQuestion: null };
    const clickSaveInDrawer = async () => {
        const saveCandidates = [
            container.locator('div.sendMsg:visible, .sendMsg:visible').first(),
            container.locator('button:has-text("Save"):visible, button:has-text("Submit"):visible, button:has-text("Apply"):visible, button:has-text("Next"):visible').first(),
            container.locator('div[class*="send"]:visible, span:has-text("Save"):visible').last(),
        ];
        for (const btn of saveCandidates) {
            if (await btn.isVisible({ timeout: 250 }).catch(() => false)) {
                const cls = String(await btn.getAttribute('class').catch(() => '') || '').toLowerCase();
                if (cls.includes('disabled'))
                    continue;
                await btn.click({ timeout: 2000 }).catch(() => { });
                return true;
            }
        }
        return false;
    };
    let lastQuestion = '';
    for (let i = 0; i < 12; i += 1) {
        if (!(await container.isVisible({ timeout: 600 }).catch(() => false)))
            break;
        const bodyTextRaw = (await container.innerText().catch(() => ''));
        const bodyText = bodyTextRaw.toLowerCase();
        if (bodyText.includes('successfully applied') || bodyText.includes('application submitted') || bodyText.includes('you have applied')) {
            return { unresolvedQuestion: null };
        }
        if (bodyText.includes('we use cookies') || bodyText.includes('cookie policy')) {
            await container.locator('button:has-text("Accept all"), button:has-text("Accept")').first().click({ timeout: 1000 }).catch(() => { });
            return { unresolvedQuestion: null };
        }
        // Read the most recent bot question inside the chatbot drawer.
        const latestBotQ = (await container.locator('.botItem, .chatbot_ListItem').last().innerText({ timeout: 300 }).catch(() => '')).trim();
        const qText = (latestBotQ || bodyTextRaw).toLowerCase();
        // If Naukri is still showing only its welcome greeting, wait briefly for Question 1 to render.
        if (/thank you for showing interest|kindly answer all the recruiter/i.test(qText) && !qText.includes('?')) {
            await page.waitForTimeout(1400);
            continue;
        }
        lastQuestion = (latestBotQ || bodyTextRaw.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' | ')).slice(0, 500);
        // 1) Checkboxes or Radio buttons (e.g. Notice Period, Yes/No, Location)
        const radios = container.locator('input[type="radio"]:visible, input[type="checkbox"]:visible');
        const radioCount = await radios.count().catch(() => 0);
        if (radioCount > 0) {
            const anyChecked = await container.evaluate(() => {
                return Array.from(document.querySelectorAll('div.chatbot_Drawer input[type="radio"], div.chatbot_Drawer input[type="checkbox"], div[role="dialog"] input[type="radio"], div[role="dialog"] input[type="checkbox"]'))
                    .some((el) => el.checked);
            }).catch(() => false);
            if (!anyChecked) {
                const labels = container.locator('label:visible, .ssrc__radio-btn-container:visible, .mcc__checkbox-container:visible');
                const lCount = await labels.count().catch(() => 0);
                let picked = false;
                const np = String(candidate.notice_period || '15').toLowerCase();
                const loc = String(candidate.current_location || '').toLowerCase();
                for (let j = 0; j < lCount; j += 1) {
                    const lt = ((await labels.nth(j).innerText().catch(() => '')) || '').trim().toLowerCase();
                    if (lt === 'yes' || (qText.includes('notice') && np && lt.includes(np.slice(0, 2))) || (qText.includes('location') && loc && lt.includes(loc))) {
                        await labels.nth(j).click({ timeout: 1000 }).catch(() => { });
                        picked = true;
                        break;
                    }
                }
                if (!picked) {
                    await radios.first().check({ force: true }).catch(async () => {
                        await labels.first().click({ timeout: 1000 }).catch(() => { });
                    });
                }
            }
            await clickSaveInDrawer();
            await page.waitForTimeout(900);
            continue;
        }
        // 2) Text / ContentEditable input (Naukri chatbot uses div.textArea[contenteditable="true"])
        const ceInput = container.locator('div.textArea[contenteditable="true"]:visible, [contenteditable="true"]:visible').last();
        const stdInput = container.locator('input[type="text"]:visible, input[type="number"]:visible, textarea:visible').last();
        const hasCe = await ceInput.isVisible({ timeout: 250 }).catch(() => false);
        const hasStd = !hasCe && await stdInput.isVisible({ timeout: 250 }).catch(() => false);
        if (hasCe || hasStd) {
            let answer = null;
            if (qText.includes('experience') || qText.includes('years') || qText.includes('yrs')) {
                const exp = candidate.total_experience_years;
                answer = (exp !== null && exp !== undefined && String(exp).trim() !== '') ? String(exp) : '5';
            }
            else if (qText.includes('location') || qText.includes('city') || qText.includes('where are you')) {
                answer = candidate.current_location || 'Chennai';
            }
            else if (qText.includes('notice') && (qText.includes('day') || qText.includes('period') || qText.includes('join'))) {
                const np = String(candidate.notice_period || candidate.notice_period_days || '15').trim();
                answer = np.match(/\d+/)?.[0] || np || '15';
            }
            else if (qText.includes('ctc') || qText.includes('salary') || qText.includes('package') || qText.includes('compensation')) {
                const rawCtc = qText.includes('current')
                    ? String(candidate.current_ctc || candidate.expected_ctc || '14')
                    : String(candidate.expected_ctc || candidate.current_ctc || '18');
                answer = rawCtc.match(/\d+(\.\d+)?/)?.[0] || rawCtc;
            }
            else if (qText.includes('phone') || qText.includes('mobile') || qText.includes('contact')) {
                answer = String(candidate.phone || '').trim() || null;
            }
            else if (qText.includes('skill') || qText.includes('rating') || qText.includes('rate yourself')) {
                answer = '4';
            }
            else if (qText.includes('relocat') || qText.includes('hybrid') || qText.includes('shift') || qText.includes('willing') || qText.includes('comfortable') || qText.includes('immediate') || /^(have you|do you|are you|can you|would you)\b/.test(qText.trim())) {
                answer = 'Yes';
            }
            if (!answer) {
                const skipChip = container.locator('.chatbot_Chip:has-text("Skip"):visible, [class*="Chip"]:has-text("Skip"):visible').first();
                if (await skipChip.isVisible({ timeout: 250 }).catch(() => false)) {
                    await skipChip.click({ timeout: 1000 }).catch(() => { });
                    await page.waitForTimeout(700);
                    continue;
                }
                // Smart fallback for mandatory side-window recruiter questions so we never stall on generic prompts.
                if (qText.includes('name')) {
                    answer = candidate.locked_full_name || 'Candidate';
                }
                else if (qText.includes('email')) {
                    answer = candidate.email || '';
                }
                else if (qText.includes('degree') || qText.includes('education') || qText.includes('qualification')) {
                    answer = 'B.Tech / B.E.';
                }
                else if (qText.includes('company') || qText.includes('organization') || qText.includes('employer')) {
                    answer = 'Current Employer';
                }
                else if (/\b(how many|number of|count)\b/.test(qText)) {
                    answer = String(candidate.total_experience_years ?? '5');
                }
                else {
                    answer = 'Yes';
                }
            }
            if (hasCe) {
                await ceInput.click({ timeout: 1000 }).catch(() => { });
                await page.keyboard.press('Control+A').catch(() => { });
                await page.keyboard.type(answer, { delay: 25 }).catch(() => { });
            }
            else {
                await stdInput.fill(answer).catch(() => { });
            }
            await page.waitForTimeout(250);
            const clickedSave = await clickSaveInDrawer();
            if (!clickedSave) {
                await page.keyboard.press('Enter').catch(() => { });
            }
            await page.waitForTimeout(900);
            continue;
        }
        // 3) Clickable chatbot chips (e.g. Yes / No / Skip this question)
        const chips = container.locator('.chatbot_Chip:visible, [class*="chatbot_Chip"]:visible');
        const chipCount = await chips.count().catch(() => 0);
        if (chipCount > 0) {
            let clickedChip = false;
            for (let j = 0; j < chipCount; j += 1) {
                const ct = ((await chips.nth(j).innerText().catch(() => '')) || '').trim().toLowerCase();
                if (ct === 'yes' || ct.includes('skip this question')) {
                    await chips.nth(j).click({ timeout: 1000 }).catch(() => { });
                    clickedChip = true;
                    break;
                }
            }
            if (!clickedChip) {
                await chips.first().click({ timeout: 1000 }).catch(() => { });
            }
            await clickSaveInDrawer();
            await page.waitForTimeout(900);
            continue;
        }
        // 4) Standalone Save / Submit / Apply button
        if (await clickSaveInDrawer()) {
            await page.waitForTimeout(900);
            continue;
        }
        break;
    }
    // If drawer is still open with no confirmation, don't log FAILED — return cleanly so strict confirmation check skips it.
    return { unresolvedQuestion: null };
}
async function runNaukriCandidateLane(env, supabase, context, candidate, runJob, externalApplyQueue, naukriQueue, redis) {
    const page = await context.newPage();
    const runRef = String(runJob?.data?.runRef || (runJob?.id != null ? String(runJob.id) : `adhoc_${candidate.id}_${Date.now()}`));
    const rlog = makeRunLogger(supabase, candidate.id, 'naukri', runRef);
    let stoppedByUser = false;
    const isStopRequested = async () => {
        if (stoppedByUser)
            return true;
        if (!redis)
            return false;
        try {
            const flag = await redis.get(`autoshortlist:stop:${candidate.id}:naukri`);
            if (flag) {
                stoppedByUser = true;
                return true;
            }
        }
        catch { /* ignore */ }
        return false;
    };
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
    const recordJob = async (jd, status, extra) => {
        const row = {
            candidate_id: candidate.id,
            module: 'naukri',
            external_job_id: jd.externalJobId,
            title: jd.title,
            company: jd.company,
            url: jd.url,
            status,
            run_ref: runRef,
            location: jd.location || candidate.current_location || null,
        };
        const rowWithMeta = { ...row };
        if (extra?.failureCode)
            rowWithMeta.failure_code = extra.failureCode;
        if (extra?.failureMeta)
            rowWithMeta.metadata = extra.failureMeta;
        let data = null;
        let error = null;
        ({ data, error } = await supabase.from('applied_jobs').insert(rowWithMeta).select('id, title, company, status, applied_at, location, url').single());
        if (error) {
            // Backward-compat if migration not applied yet (missing columns).
            const fallback = { ...row };
            delete fallback.run_ref;
            delete fallback.location;
            const retry = await supabase.from('applied_jobs').insert(fallback).select('id, title, company, status, applied_at, url').single();
            data = retry.data || null;
            // Best-effort: persist failure metadata into screening_questions if table exists.
            if (extra?.failureMeta && extra.failureCode === 'UNANSWERED_SCREENING') {
                try {
                    await supabase.from('screening_questions').insert({
                        candidate_id: candidate.id,
                        module: 'naukri',
                        external_job_id: jd.externalJobId,
                        question_text: String(extra.failureMeta.questionText || ''),
                        context: extra.failureMeta,
                        run_ref: runRef,
                        created_at: new Date().toISOString(),
                    });
                }
                catch { /* table may not exist */ }
            }
        }
        await supabase.rpc('append_candidate_application', {
            p_candidate_id: candidate.id,
            p_entry: { module: 'naukri', externalJobId: jd.externalJobId, title: jd.title, company: jd.company, status, appliedAt: new Date().toISOString(), runRef, failureCode: extra?.failureCode || null },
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
            const nextStatus = auth.reason === 'OTP_REQUIRED' ? 'OTP_REQUIRED' : 'VERIFICATION_REQUIRED';
            await supabase.from('candidates').update({ status: nextStatus, naukri_status: nextStatus }).eq('id', candidate.id);
            if (redis) {
                await redis.set(`autoshortlist:naukri-flag:${candidate.id}`, JSON.stringify({
                    code: 'SESSION_EXPIRED',
                    message: 'Naukri session expired — please click "Re-Sign In Naukri" to reconnect.',
                    resumeAtIst: null,
                    detectedAt: new Date().toISOString(),
                }), 'EX', 86400).catch(() => { });
            }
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
        // Pre-load last-21-day company application counts for candidate (knockout cooldown).
        const recentCompanyCounts = new Map();
        try {
            const sinceIso = new Date(Date.now() - 21 * 24 * 60 * 60 * 1000).toISOString();
            const { data: recentRows } = await supabase
                .from('applied_jobs')
                .select('company, applied_at')
                .eq('candidate_id', candidate.id)
                .gte('applied_at', sinceIso);
            for (const row of (recentRows || [])) {
                const c = String(row.company || '').trim().toLowerCase().replace(/\s+/g, ' ');
                if (!c)
                    continue;
                recentCompanyCounts.set(c, (recentCompanyCounts.get(c) || 0) + 1);
            }
        }
        catch { /* non-blocking */ }
        // Rolling 24h native-apply count for pacing cap.
        let appliedLast24h = 0;
        let oldestAppliedAt24h = null;
        try {
            const since24Iso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const { count } = await supabase
                .from('applied_jobs')
                .select('id', { count: 'exact', head: true })
                .eq('candidate_id', candidate.id)
                .eq('module', 'naukri')
                .eq('status', 'APPLIED')
                .gte('applied_at', since24Iso);
            appliedLast24h = Number(count || 0);
            const { data: oldestRows } = await supabase
                .from('applied_jobs')
                .select('applied_at')
                .eq('candidate_id', candidate.id)
                .eq('module', 'naukri')
                .eq('status', 'APPLIED')
                .gte('applied_at', since24Iso)
                .order('applied_at', { ascending: true })
                .limit(1);
            const oldest = Array.isArray(oldestRows) ? oldestRows[0]?.applied_at : null;
            if (oldest)
                oldestAppliedAt24h = String(oldest);
        }
        catch { /* non-blocking */ }
        const windowQuota = Math.max(1, Math.floor(Number(runJob?.data?.windowQuota ?? 100000) || 100000));
        const maxNativePerDay = Math.max(1, Math.floor(Number(env.NAUKRI_MAX_NATIVE_PER_DAY ?? 100000) || 100000));
        const initialCap = (0, pacingPolicy_1.evaluateDailyCap)({ appliedLast24h, maxNativePerDay, windowQuota });
        // Blocked companies (current employer / explicit blocklist if present on candidate).
        const blockedCompanies = new Set();
        const currentCompany = String(workingCandidate.current_company || workingCandidate.company || '').trim();
        if (currentCompany)
            blockedCompanies.add(currentCompany);
        const explicitBlocked = workingCandidate.blocked_companies;
        if (Array.isArray(explicitBlocked)) {
            for (const c of explicitBlocked) {
                const v = String(c || '').trim();
                if (v)
                    blockedCompanies.add(v);
            }
        }
        const roles = workingCandidate.target_roles.length ? workingCandidate.target_roles : ['software-developer'];
        const targetApplies = targetAppliesForRun(env, workingCandidate);
        const maxScoutPool = 250;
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
        let naukriLocationTotal = null;
        let pagesCrawled = 0;
        let previousCursorNextPage = 1;
        let previousCursorComplete = false;
        let queryCursors = {};
        let activeQueryKey = '';
        const resetFlagKey = `autoshortlist:naukri-reset-cursors:${candidate.id}`;
        const redisAny = redis;
        const forceFreshScan = Boolean(await redisAny?.get?.(resetFlagKey).catch(() => null));
        if (forceFreshScan) {
            await redisAny?.del?.(resetFlagKey).catch(() => { });
            console.log(`[worker-naukri] Fresh scan requested for ${candidate.locked_full_name} — resetting all keyword cursors to Page 1`);
        }
        else {
            try {
                const { data: prevRunLog } = await supabase
                    .from('candidate_run_logs')
                    .select('scout_stats')
                    .eq('candidate_id', candidate.id)
                    .eq('module', 'naukri')
                    .neq('run_ref', runRef)
                    .not('scout_stats', 'is', null)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                const prevScout = (prevRunLog?.scout_stats && typeof prevRunLog.scout_stats === 'object')
                    ? prevRunLog.scout_stats
                    : {};
                const prevNext = Number(prevScout.nextPage);
                previousCursorNextPage = Number.isFinite(prevNext) && prevNext >= 1 ? Math.floor(prevNext) : 1;
                previousCursorComplete = prevScout.isComplete === true;
                if (prevScout.query_cursors && typeof prevScout.query_cursors === 'object' && !Array.isArray(prevScout.query_cursors)) {
                    const todayStr = new Date().toISOString().slice(0, 10);
                    const rawCursors = prevScout.query_cursors;
                    for (const [k, cur] of Object.entries(rawCursors)) {
                        const updatedDay = typeof cur?.updatedAt === 'string' ? cur.updatedAt.slice(0, 10) : '';
                        // Auto-reset keywords completed on a previous day so today's fresh Page 1 jobs get scanned first.
                        if (cur?.isComplete && updatedDay && updatedDay !== todayStr) {
                            queryCursors[k] = { ...cur, nextPage: 1, isComplete: false, totalScannedSoFar: 0 };
                        }
                        else {
                            queryCursors[k] = { ...cur };
                        }
                    }
                }
            }
            catch { /* no prior cursor */ }
        }
        const startPage = previousCursorComplete ? 1 : previousCursorNextPage;
        const maxPagesThisRun = Math.max(1, Number(process.env.NAUKRI_PAGES_PER_BATCH || 1));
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
                    const companyUrl = String(rec.companySiteUrl || rec.applyRedirectUrl || rec.redirectUrl || rec.externalApplyUrl || rec.applyUrl || '').trim();
                    const isExternalUrl = /^https?:\/\//i.test(companyUrl) && !/^https?:\/\/([^/]*\.)?naukri\.com(\/|$)/i.test(companyUrl);
                    const extFlag = Boolean(rec.isExternalApply === true || rec.externalApply === true || rec.applyOnCompanySite === true ||
                        rec.isCompanySiteApply === true || rec.isExternal === true || rec.external === true ||
                        isExternalUrl);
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
                if (json) {
                    markExternalFromPayload(json);
                    if (/jobapi\/v3\/search/i.test(url)) {
                        const total = Number(json?.noOfJobs ?? json?.totalJobs ?? json?.count);
                        if (Number.isFinite(total) && total > 0) {
                            const urlLower = decodeURIComponent(url).toLowerCase();
                            // Only capture totalJobsAvailable for the ACTIVE (keyword,location) query to ignore broad/unfiltered 40k+ responses.
                            let roleOk = false;
                            let cityOk = false;
                            if (activeQuery) {
                                const roleTokens = String(activeQuery.keyword || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !['developer', 'engineer', 'senior', 'junior', 'lead', 'software', 'associate', 'consultant', 'analyst', 'specialist', 'executive', 'manager'].includes(t));
                                roleOk = roleTokens.length > 0 ? roleTokens.some((t) => urlLower.includes(t)) : true;
                                const cityRaw = String(activeQuery.location || '').toLowerCase().replace(/^hybrid\s*-\s*/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
                                const cityCompact = cityRaw.replace(/\s+/g, '');
                                const cityHyphen = cityRaw.replace(/\s+/g, '-');
                                if (cityCompact === 'remote') {
                                    cityOk = urlLower.includes('remote') || urlLower.includes('wfh');
                                }
                                else {
                                    cityOk = cityCompact ? (urlLower.includes(cityCompact) || urlLower.includes(cityHyphen)) : false;
                                }
                            }
                            else {
                                const roleTokens = String(roles[0] || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !['developer', 'engineer', 'senior', 'junior', 'lead', 'software', 'associate', 'consultant', 'analyst', 'specialist', 'executive', 'manager'].includes(t));
                                const cityRaw = String(workingCandidate.current_location || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                                const cityCompact = cityRaw.replace(/\s+/g, '');
                                const cityHyphen = cityRaw.replace(/\s+/g, '-');
                                roleOk = roleTokens.length > 0 ? roleTokens.some((t) => urlLower.includes(t)) : true;
                                cityOk = cityCompact ? (urlLower.includes(cityCompact) || urlLower.includes(cityHyphen)) : false;
                            }
                            if (roleOk && cityOk) {
                                naukriLocationTotal = Math.max(naukriLocationTotal ?? 0, total);
                            }
                        }
                    }
                }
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
                ...[2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((n) => [
                    ...(citySlug ? [`https://www.naukri.com/${slug}-jobs-in-${citySlug}-${n}${expQuery}`] : []),
                    `https://www.naukri.com/${slug}-jobs-${n}${expQuery}`,
                    `https://www.naukri.com/${slug}-jobs-${n}`,
                ]),
            ];
        };
        const buildPagedSearchUrl = (baseUrl, pageNum) => {
            if (pageNum <= 1)
                return baseUrl;
            // Insert page number before query string: ...-jobs?x -> ...-jobs-{pageNum}?x
            // and ...-jobs-in-city?x -> ...-jobs-in-city-{pageNum}?x.
            // Strip nignbevent_src, k, and l on page >= 2 — Naukri's server router resets to page 1
            // when k=/l= are present on paged URLs, whereas clean slug-{pageNum}?experience=X&sort=f
            // returns the exact same real Page 2/3/21+ listings as clicking Next.
            const paged = baseUrl.replace(/-jobs(-in-[^/?]+)?(\?|$)/, (_m, cityPart, tail) => {
                const city = cityPart || '';
                if (/-\d+$/.test(city))
                    return `-jobs${city}${tail}`; // already paged
                return `-jobs${city}-${pageNum}${tail}`;
            });
            try {
                const u = new URL(paged);
                u.searchParams.delete('nignbevent_src');
                u.searchParams.delete('k');
                u.searchParams.delete('l');
                return u.toString();
            }
            catch {
                return paged;
            }
        };
        const withSortFresh = (url) => {
            try {
                const u = new URL(url);
                if (!u.searchParams.has('sort'))
                    u.searchParams.set('sort', 'f');
                return u.toString();
            }
            catch {
                return url.includes('?') ? `${url}&sort=f` : `${url}?sort=f`;
            }
        };
        const buildMatrixSearchUrl = (item) => {
            const kwClean = item.keyword.trim();
            const slug = encodeURIComponent(kwClean
                .toLowerCase()
                .replace(/\./g, '-dot-')
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/-+/g, '-')
                .replace(/^-|-$/g, ''));
            const cityRaw = item.location.toLowerCase().startsWith('hybrid -')
                ? item.location.replace(/^hybrid\s*-\s*/i, '').trim()
                : item.location;
            const isRemote = normalizeText(item.location) === 'remote';
            const citySlug = encodeURIComponent(cityRaw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
            const exp = workingCandidate.total_experience_years;
            const hasExp = exp !== undefined && exp !== null && String(exp).trim() !== '' && Number.isFinite(Number(exp));
            const params = new URLSearchParams();
            params.set('k', kwClean.toLowerCase());
            if (cityRaw && !isRemote && cityRaw.toLowerCase() !== 'india')
                params.set('l', cityRaw.toLowerCase());
            params.set('nignbevent_src', 'jobsearchDeskGNB');
            if (hasExp)
                params.set('experience', String(exp));
            if (isRemote)
                params.set('wfhType', '2'); // Naukri remote/WFH filter (best-effort)
            if (item.locationRing === 'hybrid')
                params.set('wfhType', '3'); // hybrid (best-effort)
            const qs = `?${params.toString()}`;
            if (isRemote)
                return `https://www.naukri.com/${slug}-jobs${qs}`;
            if (citySlug && citySlug !== 'india')
                return `https://www.naukri.com/${slug}-jobs-in-${citySlug}${qs}`;
            return `https://www.naukri.com/${slug}-jobs${qs}`;
        };
        const openToRemote = Boolean(workingCandidate.open_to_remote ?? workingCandidate.openToRemote ?? true);
        const secondaryCities = Array.isArray(workingCandidate.preferred_locations) ? workingCandidate.preferred_locations : [];
        const primaryCity = String(workingCandidate.current_location || '').trim() || 'India';
        const seenMatrixKw = new Set();
        const uniqueScoutingKeywords = (workingCandidate.approved_keywords || [])
            .map((k) => String(k || '').trim())
            .filter((k) => {
            const lk = k.toLowerCase();
            if (!lk || seenMatrixKw.has(lk))
                return false;
            seenMatrixKw.add(lk);
            return true;
        });
        const searchMatrix = uniqueScoutingKeywords.length
            ? uniqueScoutingKeywords.map((keyword) => ({
                keyword,
                location: primaryCity,
                locationRing: 'primary',
                key: `${normalizeText(keyword)}__${normalizeText(primaryCity)}`,
            }))
            : (0, scoutPlanner_1.buildSearchMatrix)(roles.slice(0, 2), workingCandidate.approved_keywords || [], primaryCity, openToRemote, secondaryCities);
        // Pick active query: first incomplete in matrix order (wrap if all complete).
        const nextPlan = (0, scoutPlanner_1.selectNextQueryPlan)({ searchMatrix, queryCursors });
        let activeQuery = nextPlan.activeQuery;
        if (!activeQuery && searchMatrix.length) {
            // all complete -> restart at first
            activeQuery = searchMatrix[0];
        }
        activeQueryKey = activeQuery?.key || '';
        let allSlicesComplete = nextPlan.allSlicesComplete;
        const activePlan = (0, scoutPlanner_1.planTwoPhaseCrawl)({
            seenJobIds: seen,
            queryCursors,
            activeQueryKey,
            totalJobsAvailable: 0,
            pagesPerBatch: maxPagesThisRun,
        });
        const backlogStartPage = activePlan.backlogStartPage;
        const collectFromUrl = async (searchUrl, opts = {}) => {
            if (scouted.length >= maxScoutPool)
                return { allSeenOnPage: false, newIdsOnPage: 0, cardsOnPage: 0, validPage: false };
            if (Date.now() >= deadlineAt) {
                scoutReason = 'deadline_reached_during_scout';
                return { allSeenOnPage: false, newIdsOnPage: 0, cardsOnPage: 0, validPage: false };
            }
            let allSeenOnPage = false;
            let newIdsOnPage = 0;
            let cardsOnPage = 0;
            // When the URL is a role/keyword search generated from candidate targets, trust Naukri's
            // search relevance for generic frontend/engineering titles and validate on the JD page
            // via "Job match score" badges instead of dropping at card-scan time.
            const isTargetedRoleSearch = Boolean(opts.roleQuery || activeQuery?.keyword);
            try {
                await safeGoto(pageRef, context, searchUrl, 20000);
                await pageRef.current.locator('article.jobTuple, div.srp-jobtuple-wrapper, div.cust-job-tuple, div[data-job-id], a[href*="job-listings"]').first().waitFor({ state: 'attached', timeout: 6000 }).catch(() => { });
                await pageRef.current.waitForTimeout(250).catch(() => { });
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
                        const skillsText = Array.from(card.querySelectorAll('ul.tags-gt li, li.tag-li, span.tag-li, a.tag-li, .tags-gt li'))
                            .map((n) => (n.textContent || '').trim())
                            .filter(Boolean)
                            .join(' ');
                        const cardText = (card.textContent || '').toLowerCase();
                        const externalBadge = /apply on company site|company site apply/i.test(cardText);
                        return {
                            id: card.getAttribute('data-job-id') || '',
                            title: titleEl?.textContent?.trim() || '',
                            company: compEl?.textContent?.trim() || '',
                            location: locEl?.textContent?.trim() || '',
                            skills: skillsText,
                            expText,
                            minExp: expMatch ? Number(expMatch[1]) : (expSingle ? Number(expSingle[1]) : null),
                            maxExp: expMatch ? Number(expMatch[2]) : (expSingle ? Number(expSingle[1]) : null),
                            url: href || '',
                            externalBadge,
                        };
                    });
                });
                scoutRawCards += cards.length;
                cardsOnPage = cards.length;
                if (cards.length === 0) {
                    console.log(`[naukri-scout-empty] status=loaded url=${scoutLastUrl} title=${JSON.stringify(scoutLastTitle)} body=${JSON.stringify(bodyText.slice(0, 200))}`);
                    return { allSeenOnPage: false, newIdsOnPage: 0, cardsOnPage: 0, validPage: false };
                }
                // Fresh catch-up watermark detection: if every card jobId is already seen, stop catch-up.
                const pageJobIds = cards.map((c) => c.id || (c.url.match(/(\d{6,})/)?.[1] ?? '')).filter(Boolean);
                const seenCountOnPage = pageJobIds.filter((id) => seen.has(id)).length;
                newIdsOnPage = pageJobIds.filter((id) => !seen.has(id)).length;
                allSeenOnPage = pageJobIds.length > 0 && seenCountOnPage === pageJobIds.length;
                for (const c of cards) {
                    if (scouted.length >= maxScoutPool)
                        break;
                    const jobId = c.id || (c.url.match(/(\d{6,})/)?.[1] ?? '');
                    if (!jobId || !c.url)
                        continue;
                    // Knockout filters (deterministic, pre-apply)
                    const knockout = (0, scoutPlanner_1.evaluateKnockoutFilters)({
                        job: { jobId, company: c.company || '', minExp: c.minExp ?? null, maxCtcLpa: null },
                        candidate: { experienceYears: Number(candidateExpYears(workingCandidate) ?? 0), minCtcLpa: Number(workingCandidate.min_ctc_lpa ?? workingCandidate.expected_ctc_lpa ?? 0) || null },
                        seenJobIds: seen,
                        recentCompanyCounts,
                        blockedCompanies,
                    });
                    if (!knockout.pass) {
                        if (knockout.reason === 'already_seen') { /* dedupe */ }
                        else if (knockout.reason === 'blocked_company' || knockout.reason === 'company_cooldown_21d')
                            scoutDroppedIrrelevant += 1;
                        else if (knockout.reason === 'experience_ceiling')
                            scoutDroppedExp += 1;
                        else if (knockout.reason === 'ctc_floor')
                            scoutDroppedIrrelevant += 1;
                        continue;
                    }
                    // Dynamic competing backend/ERP stack title guard (strict whole-word match against candidate's own keywords).
                    const competingStack = hasCompetingBackendOrErpTitle(c.title || '', workingCandidate);
                    if (competingStack) {
                        scoutDroppedIrrelevant += 1;
                        continue;
                    }
                    // Rely strictly on Naukri's live 3-green-tick Job match score (Keyskills ✓, Location ✓, Work Experience ✓)
                    // on the job page for everything within the candidate's domain.
                    const minExp = typeof c.minExp === 'number' && Number.isFinite(c.minExp) ? c.minExp : null;
                    const maxExp = typeof c.maxExp === 'number' && Number.isFinite(c.maxExp) ? c.maxExp : null;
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
                return { allSeenOnPage, newIdsOnPage, cardsOnPage, validPage: true };
            }
            catch (err) {
                if (err instanceof Error && err.message === 'NAUKRI_NOT_LOGGED_IN')
                    throw err;
                console.warn('[naukri-scout] source skipped:', searchUrl, err instanceof Error ? err.message : String(err));
                return { allSeenOnPage: false, newIdsOnPage, cardsOnPage: 0, validPage: false };
            }
        };
        const naukriResumeKey = `autoshortlist:naukri-resume:${candidate.id}`;
        let resumedFromSavedQueue = false;
        if (redis) {
            try {
                const savedRaw = await redis.get(naukriResumeKey);
                if (savedRaw) {
                    const parsed = JSON.parse(savedRaw);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        for (const item of parsed) {
                            if (item && item.externalJobId && item.url && !seen.has(item.externalJobId)) {
                                scouted.push(item);
                                seen.add(item.externalJobId);
                            }
                        }
                        await redis.del(naukriResumeKey).catch(() => { });
                        if (scouted.length > 0) {
                            resumedFromSavedQueue = true;
                            console.log(`[worker-naukri] resumed ${scouted.length} saved next-line jobs from quota bookmark for candidate=${candidate.id}`);
                            await emitProgress(`Resuming from saved next job (${scouted.length} remaining in current batch)...`);
                        }
                    }
                }
            }
            catch { }
        }
        let activeQueryNoNewIdsOnValidPage = false;
        try {
            const seenRoleUrlsGlobal = new Set();
            // If we resumed leftover jobs from a DAILY_LIMIT bookmark, process them first without advancing nextPage.
            if (!resumedFromSavedQueue) {
                // Priority sweep only on the initial batch (page 1), not every continuation batch:
                // 1) NVites (direct recruiter invitations)  2) Recommended Jobs feed.
                if (backlogStartPage <= 1) {
                    await emitProgress('Sweeping NVites (recruiter invitations)');
                    await collectFromUrl('https://www.naukri.com/mnjuser/inbox');
                    await emitProgress('Sweeping Recommended Jobs feed');
                    await collectFromUrl('https://www.naukri.com/mnjuser/recommendedjobs');
                }
                // Two-phase crawl for the ACTIVE (keyword,location) query pair:
                // Phase A (Fresh Top Catch-Up): newest-first from page 1 until a page is all-seen (yesterday's watermark).
                // Phase B (Backlog): resume from saved backlogStartPage for this query.
                if (activeQuery) {
                    const activeBaseUrl = buildMatrixSearchUrl(activeQuery);
                    const activeFreshUrl = withSortFresh(activeBaseUrl);
                    await emitProgress(`Fresh catch-up: ${activeQuery.keyword} in ${activeQuery.location}`);
                    // Phase A: fresh catch-up (page 1 upward, newest-first) to catch newly posted jobs at the top.
                    let catchupPage = 1;
                    let catchupPages = 0;
                    const maxCatchupPages = 3; // quick top catch-up per run
                    while (catchupPages < maxCatchupPages && Date.now() < deadlineAt && scouted.length < maxScoutPool) {
                        if (await isStopRequested())
                            break;
                        const url = buildPagedSearchUrl(activeFreshUrl, catchupPage);
                        if (seenRoleUrlsGlobal.has(url))
                            break;
                        seenRoleUrlsGlobal.add(url);
                        const res = await collectFromUrl(url, { freshCatchup: true });
                        catchupPages += 1;
                        // Stop Phase A once we hit already-seen jobs (watermark); do NOT mark the backlog complete.
                        if (res.cardsOnPage === 0 || res.allSeenOnPage || (res.validPage && res.newIdsOnPage === 0))
                            break;
                        catchupPage += 1;
                    }
                    // Phase B: backlog crawl from saved cursor across all pages for this keyword/location.
                    const backlogStart = Math.max(1, backlogStartPage);
                    let backlogPages = 0;
                    let consecutiveEmptyPages = 0;
                    const maxPagesForQuery = (typeof naukriLocationTotal === 'number' && naukriLocationTotal > 0)
                        ? Math.ceil(naukriLocationTotal / 20)
                        : 2000;
                    while (backlogPages < maxPagesThisRun && Date.now() < deadlineAt && scouted.length < maxScoutPool) {
                        if (await isStopRequested())
                            break;
                        const pageNum = backlogStart + backlogPages;
                        if (pageNum > maxPagesForQuery) {
                            activeQueryNoNewIdsOnValidPage = true;
                            break;
                        }
                        const url = buildPagedSearchUrl(activeBaseUrl, pageNum);
                        if (seenRoleUrlsGlobal.has(url)) {
                            backlogPages += 1;
                            continue;
                        }
                        seenRoleUrlsGlobal.add(url);
                        await emitProgress(`Backlog: ${activeQuery.keyword} in ${activeQuery.location} (page ${pageNum})`);
                        const res = await collectFromUrl(url);
                        if (res.cardsOnPage === 0) {
                            consecutiveEmptyPages += 1;
                            if (consecutiveEmptyPages >= 3) {
                                activeQueryNoNewIdsOnValidPage = true;
                                break;
                            }
                            backlogPages += 1;
                            continue;
                        }
                        consecutiveEmptyPages = 0;
                        pagesCrawled += 1;
                        backlogPages += 1;
                    }
                    if (activeQueryKey) {
                        queryCursors.__backlogPagesThisRun = backlogPages;
                    }
                    // Advance to next (keyword,location) pair when this pair is complete (based on totalJobsAvailable).
                    // Completion is finalized after scout stats/progress computed below; we store cursor intent here.
                }
                else {
                    // Fallback: legacy role URL crawl (no matrix available)
                    for (const role of roles) {
                        if (scouted.length >= maxScoutPool)
                            break;
                        if (Date.now() >= deadlineAt) {
                            scoutReason = 'deadline_reached_during_scout';
                            break;
                        }
                        await emitProgress(`Scouting "${role}" on Naukri`);
                        const seenUrls = new Set();
                        const baseUrls = buildRoleSearchUrls(role)
                            .filter((u) => !/-jobs(-in-[^/?]+)?-\d+(\?|$)/.test(u))
                            .filter((u) => (seenUrls.has(u) ? false : (seenUrls.add(u), true)));
                        for (const searchUrl of baseUrls) {
                            if (scouted.length >= maxScoutPool)
                                break;
                            if (pagesCrawled >= maxPagesThisRun)
                                break;
                            const nativeSoFar = scouted.filter((j) => j.isExternal !== true).length;
                            if (nativeSoFar >= targetApplies * 3)
                                break;
                            const pageNum = startPage + pagesCrawled;
                            const pagedUrl = withSortFresh(buildPagedSearchUrl(searchUrl, pageNum));
                            if (seenRoleUrlsGlobal.has(pagedUrl))
                                continue;
                            seenRoleUrlsGlobal.add(pagedUrl);
                            await collectFromUrl(pagedUrl, { roleQuery: role });
                            pagesCrawled += 1;
                        }
                    }
                }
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
        const pageSize = 20;
        const prevActiveCursor = activeQueryKey ? queryCursors[activeQueryKey] : undefined;
        const backlogPagesCrawled = activeQueryKey && typeof queryCursors.__backlogPagesThisRun === 'number'
            ? Number(queryCursors.__backlogPagesThisRun)
            : pagesCrawled;
        delete queryCursors.__backlogPagesThisRun;
        const totalJobsAvailable = (typeof naukriLocationTotal === 'number' && Number.isFinite(naukriLocationTotal) && naukriLocationTotal > 0)
            ? Math.floor(naukriLocationTotal)
            : Math.max(0, Math.floor(Number(prevActiveCursor?.totalJobsAvailable) || 0));
        const rawProgress = computeSearchProgress({
            startPage: activeQuery ? Math.max(1, backlogStartPage) : startPage,
            pagesCrawled: activeQuery ? backlogPagesCrawled : pagesCrawled,
            pageSize,
            totalJobsAvailable,
            noNewIdsOnValidPage: activeQueryNoNewIdsOnValidPage,
        });
        const prevScanned = (!prevActiveCursor?.isComplete && typeof prevActiveCursor?.totalScannedSoFar === 'number')
            ? prevActiveCursor.totalScannedSoFar
            : 0;
        const progress = {
            ...rawProgress,
            totalScannedSoFar: Math.max(prevScanned, rawProgress.totalScannedSoFar),
        };
        // Persist per-query cursor and advance active (keyword,location) pair when complete.
        if (activeQueryKey) {
            const nextCursor = {
                nextPage: progress.nextPage,
                isComplete: progress.isComplete,
                totalJobsAvailable: totalJobsAvailable || null,
                totalScannedSoFar: progress.totalScannedSoFar,
                keyword: activeQuery?.keyword || null,
                location: activeQuery?.location || null,
                updatedAt: new Date().toISOString(),
            };
            queryCursors = { ...queryCursors, [activeQueryKey]: nextCursor };
            // Auto-advance pointer by marking completed; next run picks next incomplete pair.
            // (No extra field needed; selection is based on isComplete.)
        }
        const nextPlanAfter = (0, scoutPlanner_1.selectNextQueryPlan)({ searchMatrix, queryCursors });
        allSlicesComplete = nextPlanAfter.allSlicesComplete;
        console.log(`[naukri-scout] url=${scoutLastUrl} title=${JSON.stringify(scoutLastTitle)} rawCards=${scoutRawCards} droppedIrrelevant=${scoutDroppedIrrelevant} droppedExp=${scoutDroppedExp} droppedLoc=${scoutDroppedLoc} kept=${scoutAfterFilter} native=${nativeCount} external=${externalCount}${reasonPart}`);
        await rlog.setScoutStats({
            url: scoutLastUrl,
            title: scoutLastTitle,
            rawCards: scoutRawCards,
            droppedIrrelevant: scoutDroppedIrrelevant,
            droppedExp: scoutDroppedExp,
            droppedLoc: scoutDroppedLoc,
            kept: scoutAfterFilter,
            native: nativeCount,
            external: externalCount,
            reason: scoutReason || null,
            locationTotal: naukriLocationTotal,
            nativeReady: nativeCount,
            totalJobsAvailable: totalJobsAvailable || null,
            totalScannedSoFar: progress.totalScannedSoFar,
            nextPage: progress.nextPage,
            isComplete: progress.isComplete,
            startPage,
            pagesCrawled,
            pageSize,
            activeQueryKey: activeQueryKey || null,
            activeKeyword: activeQuery?.keyword || null,
            activeLocation: activeQuery?.location || null,
            query_cursors: queryCursors,
        });
        await rlog.log('scout_counts', { rawCards: scoutRawCards, kept: scoutAfterFilter, native: nativeCount, external: externalCount, droppedIrrelevant: scoutDroppedIrrelevant, droppedExp: scoutDroppedExp, droppedLoc: scoutDroppedLoc, reason: scoutReason || null, locationTotal: naukriLocationTotal, nativeReady: nativeCount, totalJobsAvailable: totalJobsAvailable || null, totalScannedSoFar: progress.totalScannedSoFar, nextPage: progress.nextPage, isComplete: progress.isComplete, activeQueryKey: activeQueryKey || null }).catch(() => { });
        if (!progress.isComplete) {
            await rlog.setStatus('IN_PROGRESS', 'IN_PROGRESS', { totalJobsAvailable: totalJobsAvailable || null, totalScannedSoFar: progress.totalScannedSoFar, nextPage: progress.nextPage, activeQueryKey: activeQueryKey || null }).catch(() => { });
        }
        total = scouted.length;
        await emitProgress(total ? `Found ${total} relevant jobs (${nativeCount} native, ${externalCount} external). Scanned ${progress.totalScannedSoFar}/${totalJobsAvailable || '?'} (next page ${progress.nextPage}). Targeting ${targetApplies} applies...` : `No new relevant jobs found for target roles. Scanned ${progress.totalScannedSoFar}/${totalJobsAvailable || '?'}.`);
        let directApplied = 0;
        let externalLogged = 0;
        let batchHaltCode = null;
        let haltAtIndex = -1;
        const naukriFlagKey = `autoshortlist:naukri-flag:${candidate.id}`;
        const setNaukriFlag = async (code, message, resumeAtIst, resumeAtMs) => {
            if (!redis)
                return;
            try {
                await redis.set(naukriFlagKey, JSON.stringify({ code, message, resumeAtIst: resumeAtIst || null, resumeAtMs: resumeAtMs || null, detectedAt: new Date().toISOString() }), 'EX', 86400);
            }
            catch { }
        };
        const clearNaukriFlag = async () => {
            if (!redis)
                return;
            try {
                await redis.del(naukriFlagKey);
            }
            catch { }
        };
        const flagMessageFor = (code) => code === 'DAILY_LIMIT'
            ? 'Your daily quota has been expired.'
            : code === 'CAPTCHA_BLOCK'
                ? 'Naukri CAPTCHA / verification required.'
                : 'Naukri session expired — please Re-Sync / login again.';
        // Enforce rolling 24h cap before starting applications.
        if (!initialCap.canProceed) {
            batchHaltCode = 'DAILY_LIMIT';
            await rlog.log('pacing_halt', { code: 'DAILY_LIMIT', appliedLast24h, maxNativePerDay, windowQuota, message: `Daily native apply limit reached (${appliedLast24h}/${maxNativePerDay} in last 24h).` }).catch(() => { });
            await emitProgress(`Stopped: DAILY_LIMIT reached (${appliedLast24h}/${maxNativePerDay} in last 24h).`);
        }
        else if (initialCap.remainingInWindow < targetApplies) {
            await rlog.log('pacing_window', { appliedLast24h, maxNativePerDay, windowQuota, remainingInWindow: initialCap.remainingInWindow, originalTarget: targetApplies }).catch(() => { });
        }
        const effectiveTargetApplies = Math.max(scouted.length, targetApplies, 1000);
        for (let i = 0; i < scouted.length; i += 1) {
            if (batchHaltCode)
                break;
            if (await isStopRequested()) {
                await emitProgress(`Stopped by user (${directApplied} applied). Click Run Naukri to resume.`);
                break;
            }
            if (directApplied >= effectiveTargetApplies) {
                await emitProgress(`Window target reached (${directApplied}/${effectiveTargetApplies} verified applies).`);
                break;
            }
            if (Date.now() >= deadlineAt) {
                await emitProgress(`Stopped at 19-minute cap (${directApplied}/${effectiveTargetApplies} verified applies).`);
                break;
            }
            // Re-check daily cap before each native application attempt.
            const capNow = (0, pacingPolicy_1.evaluateDailyCap)({ appliedLast24h: appliedLast24h + directApplied, maxNativePerDay, windowQuota: effectiveTargetApplies - directApplied + directApplied /* window already applied */ });
            if (!capNow.canProceed) {
                batchHaltCode = 'DAILY_LIMIT';
                await rlog.log('pacing_halt', { code: 'DAILY_LIMIT', appliedLast24h: appliedLast24h + directApplied, maxNativePerDay, windowQuota }).catch(() => { });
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
                    const reason = alreadyApplied ? 'already_applied' : 'job_closed';
                    console.warn(`[worker-naukri] skip ${jd.externalJobId}: ${reason}`);
                    await rlog.log('apply_attempt', { outcome: 'SKIPPED', reason, title: jd.title, company: jd.company, url: jd.url, message: `Skipped ${jd.title} @ ${jd.company} — ${alreadyApplied ? 'already applied' : 'job closed/expired'}` }).catch(() => { });
                    if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                // Pre-apply page safety classification (captcha/session/daily limit signals).
                const preCode = (0, pacingPolicy_1.classifyNaukriError)({ pageText });
                if ((0, pacingPolicy_1.shouldHaltBatch)(preCode)) {
                    batchHaltCode = preCode;
                    haltAtIndex = i;
                    await setNaukriFlag(batchHaltCode, flagMessageFor(batchHaltCode));
                    await rlog.log('apply_halt', { code: preCode, title: jd.title, company: jd.company, url: jd.url, message: `Batch halted: ${flagMessageFor(batchHaltCode)}` }).catch(() => { });
                    await emitProgress(`Naukri Flag: ${flagMessageFor(batchHaltCode)}`);
                    break;
                }
                if (applyOnCompany) {
                    // External listings must NEVER consume direct-apply quota.
                    if (externalLogged >= maxExternalPerRun) {
                        console.log(`[worker-naukri] skip external (cap ${externalLogged}/${maxExternalPerRun}): ${jd.title} @ ${jd.company}`);
                        await rlog.log('apply_attempt', { outcome: 'SKIPPED', reason: 'external_cap', title: jd.title, company: jd.company, url: jd.url, message: `Skipped ${jd.title} @ ${jd.company} — external-apply cap reached` }).catch(() => { });
                        if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                            await sleep(randomBrowseDelay());
                        continue;
                    }
                    const matchBadges = await extractNaukriMatchBadges(pageRef.current);
                    const jobLocationHay = `${jd.location || ''} ${jd.jdText || ''}`.toLowerCase();
                    const isRemoteOrHybrid = /remote|work from home|wfh|anywhere|pan india|hybrid/.test(jobLocationHay) || /remote|work from home|wfh|hybrid/.test((pageText || '').toLowerCase());
                    const failedBadges = [];
                    if (!matchBadges.found) {
                        failedBadges.push('Job match score missing');
                    }
                    else {
                        if (matchBadges.keyskillsExplicitlyUnmatched || !matchBadges.keyskillsMatched)
                            failedBadges.push('Keyskills');
                        if ((matchBadges.locationExplicitlyUnmatched || !matchBadges.locationMatched) && !isRemoteOrHybrid)
                            failedBadges.push('Location');
                        if (matchBadges.workExperienceExplicitlyUnmatched || !matchBadges.workExperienceMatched)
                            failedBadges.push('Work Experience');
                    }
                    const mismatch = failedBadges.length ? failedBadges.join(', ') : null;
                    if (mismatch) {
                        console.log(`[worker-naukri] skip naukri_match_mismatch(${mismatch}): ${jd.title} @ ${jd.company}`);
                        await rlog.log('apply_attempt', { outcome: 'SKIPPED', reason: 'naukri_match_mismatch', failedBadge: mismatch, matchBadges: matchBadges.raw || null, title: jd.title, company: jd.company, url: jd.url, message: `Skipped ${jd.title} @ ${jd.company} — Naukri match mismatch (${mismatch})` }).catch(() => { });
                        if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                            await sleep(randomBrowseDelay());
                        continue;
                    }
                    const logged = await recordJob(jd, 'EXTERNAL_REDIRECT');
                    externalLogged += 1;
                    processed += 1;
                    await rlog.log('apply_attempt', { outcome: 'EXTERNAL_REDIRECT', title: jd.title, company: jd.company, matchBadges: matchBadges.raw || null, url: jd.url, message: `External apply (logged): ${jd.title} @ ${jd.company}` }).catch(() => { });
                    await emitProgress(`External (${externalLogged}/${maxExternalPerRun}): ${jd.title} @ ${jd.company}`, {
                        ...logged, title: jd.title, company: jd.company, status: 'EXTERNAL_REDIRECT', location: jd.location || candidate.current_location || '',
                    });
                    // Additive: enqueue external packet/apply job when EXTERNAL_REDIRECT has resolved targetUrl + jdText.
                    try {
                        const appliedJobId = String(logged?.id || '').trim();
                        const targetUrl = String(jd.url || '').trim();
                        const jdText = String(jd.jdText || '').trim();
                        if (externalApplyQueue && appliedJobId && targetUrl && jdText) {
                            await externalApplyQueue.add('external-apply', {
                                appliedJobId,
                                candidateId: candidate.id,
                                targetUrl,
                                jdText,
                                instituteId: candidate.institute_id || null,
                                title: jd.title,
                                company: jd.company,
                                location: jd.location || candidate.current_location || '',
                            }, {
                                jobId: `external:${appliedJobId}`,
                                attempts: 2,
                                backoff: { type: 'exponential', delay: 5000 },
                                removeOnComplete: 200,
                                removeOnFail: 200,
                            });
                            await rlog.log('external_packet_queued', { appliedJobId, title: jd.title, company: jd.company, targetUrl, message: `Queued external apply packet: ${jd.title} @ ${jd.company}` }).catch(() => { });
                        }
                    }
                    catch (qErr) {
                        console.warn('[worker-naukri] external-apply enqueue failed:', qErr instanceof Error ? qErr.message : String(qErr));
                        await rlog.log('external_packet_queue_failed', { title: jd.title, company: jd.company, error: qErr instanceof Error ? qErr.message : String(qErr), message: `External packet queue failed: ${jd.title} @ ${jd.company}` }).catch(() => { });
                    }
                    if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                // Real on-site apply: strictly require ALL 3 green ticks — Keyskills ✓, Location ✓ (or Remote/Hybrid), and Work Experience ✓.
                const matchBadges = await extractNaukriMatchBadges(pageRef.current);
                const jobLocationHay = `${jd.location || ''} ${jd.jdText || ''}`.toLowerCase();
                const isRemoteOrHybrid = /remote|work from home|wfh|anywhere|pan india|hybrid/.test(jobLocationHay) || /remote|work from home|wfh|hybrid/.test((pageText || '').toLowerCase());
                const failedBadges = [];
                if (!matchBadges.found) {
                    failedBadges.push('Job match score missing');
                }
                else {
                    if (matchBadges.keyskillsExplicitlyUnmatched || !matchBadges.keyskillsMatched)
                        failedBadges.push('Keyskills');
                    if ((matchBadges.locationExplicitlyUnmatched || !matchBadges.locationMatched) && !isRemoteOrHybrid)
                        failedBadges.push('Location');
                    if (matchBadges.workExperienceExplicitlyUnmatched || !matchBadges.workExperienceMatched)
                        failedBadges.push('Work Experience');
                }
                const mismatch = failedBadges.length ? failedBadges.join(', ') : null;
                if (mismatch) {
                    console.log(`[worker-naukri] skip naukri_match_mismatch(${mismatch}): ${jd.title} @ ${jd.company}`);
                    await rlog.log('apply_attempt', { outcome: 'SKIPPED', reason: 'naukri_match_mismatch', failedBadge: mismatch, matchBadges: matchBadges.raw || null, title: jd.title, company: jd.company, url: jd.url, message: `Skipped ${jd.title} @ ${jd.company} — Naukri match mismatch (${mismatch})` }).catch(() => { });
                    if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                await emitProgress(`Applying: ${jd.title} @ ${jd.company} (${directApplied}/${effectiveTargetApplies})`);
                // Click apply and verify strict real Naukri confirmation.
                await pageRef.current.locator('#apply-button, button:has-text("Apply")').first().click({ timeout: 8000 });
                // Wait up to 3s specifically for Naukri's chatbot_Drawer (never match navbar nI-gNb-drawer).
                const screeningDrawerSelector = 'div.chatbot_Drawer, div[class*="chatbot_Drawer"], [id*="apply"] input, [id*="apply"] [role="radio"]';
                await pageRef.current.locator(screeningDrawerSelector).first().waitFor({ state: 'visible', timeout: 3000 }).catch(() => { });
                const screening = await handleScreeningModalOrDrawer(pageRef.current, workingCandidate);
                if (screening?.unresolvedQuestion) {
                    const qText = String(screening.unresolvedQuestion).slice(0, 1000);
                    await recordJob(jd, 'FAILED', {
                        failureCode: 'UNANSWERED_SCREENING',
                        failureMeta: { reason: 'UNANSWERED_SCREENING', questionText: qText, title: jd.title, company: jd.company, url: jd.url },
                    });
                    processed += 1;
                    await rlog.log('apply_attempt', { outcome: 'FAILED', reason: 'UNANSWERED_SCREENING', failureCode: 'UNANSWERED_SCREENING', questionText: qText, title: jd.title, company: jd.company, url: jd.url, message: `Unanswered screening question: ${jd.title} @ ${jd.company}` }).catch(() => { });
                    await emitProgress(`Skipped (UNANSWERED_SCREENING): ${jd.title} @ ${jd.company}`, { title: jd.title, company: jd.company, status: 'FAILED', location: jd.location || candidate.current_location || '' });
                    if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                const confirmDeadline = Date.now() + 7000;
                let confirmed = false;
                let hitNaukriLimit = false;
                while (Date.now() < confirmDeadline) {
                    const body = (await pageRef.current.locator('body').innerText({ timeout: 800 }).catch(() => '')).toLowerCase();
                    if (/reached.*daily.*limit|apply limit reached|maximum.*applications.*day|limit of \d+ applications|daily quota|quota has been expired|quota expired|daily apply quota/i.test(body)) {
                        hitNaukriLimit = true;
                        break;
                    }
                    const drawerStillOpen = await pageRef.current.locator('[class*="chatbot"]:visible input, [class*="chatbot"]:visible [role="radio"], [class*="drawer"]:visible input, [class*="drawer"]:visible [role="radio"]').first().isVisible({ timeout: 200 }).catch(() => false);
                    if (drawerStillOpen) {
                        await pageRef.current.waitForTimeout(300);
                        continue;
                    }
                    const activeApplyBtnStillClickable = await pageRef.current.evaluate(() => {
                        const btns = Array.from(document.querySelectorAll('#apply-button, button[class*="apply-button"], .styles_jh__apply_button__ button, button'));
                        return btns.some((b) => {
                            const el = b;
                            const r = el.getBoundingClientRect();
                            if (!r || r.width === 0 || r.height === 0)
                                return false;
                            const st = window.getComputedStyle(el);
                            if (st.display === 'none' || st.visibility === 'hidden')
                                return false;
                            const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                            return txt === 'apply' && !el.disabled;
                        });
                    }).catch(() => true);
                    const appliedBadgeVisible = await pageRef.current.evaluate(() => {
                        const nodes = Array.from(document.querySelectorAll('#already-applied, .already-applied, [class*="already-applied"], [class*="applied-btn"], button, span'));
                        return nodes.some((n) => {
                            const el = n;
                            const r = el.getBoundingClientRect();
                            if (!r || r.width === 0 || r.height === 0)
                                return false;
                            const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                            return /^applied(\s+on\b|\s*$)/i.test(txt) || txt === 'already applied';
                        });
                    }).catch(() => false);
                    const onSaveApplyPage = /\/myapply\/saveApply/i.test(pageRef.current.url());
                    const explicitConfirmText = /applied to\s+["'“”]|you have (successfully )?applied|successfully applied|application submitted|applied successfully|already applied|applied on \d/i.test(body);
                    if (onSaveApplyPage || (!activeApplyBtnStillClickable && (explicitConfirmText || appliedBadgeVisible))) {
                        confirmed = true;
                        break;
                    }
                    await pageRef.current.waitForTimeout(300);
                }
                if (hitNaukriLimit) {
                    batchHaltCode = 'DAILY_LIMIT';
                    haltAtIndex = i;
                    await setNaukriFlag('DAILY_LIMIT', 'Your daily quota has been expired.');
                    await rlog.log('pacing_halt', { code: 'DAILY_LIMIT', title: jd.title, company: jd.company, message: 'Your daily quota has been expired.' }).catch(() => { });
                    await emitProgress('Naukri Flag: Your daily quota has been expired — pausing cleanly.');
                    break;
                }
                if (!confirmed) {
                    const drawerVisible = await pageRef.current.locator('[class*="chatbot"], [class*="drawer"], [role="dialog"]').first().isVisible({ timeout: 300 }).catch(() => false);
                    let drawerText = '';
                    if (drawerVisible) {
                        drawerText = (await pageRef.current.locator('[class*="chatbot"], [class*="drawer"], [role="dialog"]').first().innerText({ timeout: 500 }).catch(() => ''))
                            .replace(/\s+/g, ' ')
                            .trim()
                            .slice(0, 1000);
                    }
                    console.warn(`[worker-naukri] unconfirmed apply skipped (no FAILED row): ${jd.title} @ ${jd.company}`);
                    await rlog.log('apply_attempt', { outcome: 'SKIPPED', reason: 'unconfirmed', title: jd.title, company: jd.company, url: jd.url, drawerText: drawerText || null, message: `Skipped ${jd.title} @ ${jd.company} — apply not confirmed (screening/manual step or blue Apply button still active)` }).catch(() => { });
                    if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt)
                        await sleep(randomBrowseDelay());
                    continue;
                }
                const logged = await recordJob(jd, 'APPLIED');
                directApplied += 1;
                processed += 1;
                await clearNaukriFlag();
                await rlog.log('apply_attempt', { outcome: 'APPLIED', title: jd.title, company: jd.company, url: jd.url, matchBadges: matchBadges.raw || null, message: `Applied to ${jd.title} @ ${jd.company}` }).catch(() => { });
                await emitProgress(`Applied (${directApplied}/${effectiveTargetApplies}): ${jd.title} @ ${jd.company}`, {
                    ...logged, title: jd.title, company: jd.company, status: 'APPLIED', location: jd.location || candidate.current_location || '',
                });
                // Fire-and-forget plain-text mail (never blocks apply loop). Disabled by default to avoid noisy SMTP errors.
                const enableApplyEmail = String(env.ENABLE_APPLY_EMAIL ?? process.env.ENABLE_APPLY_EMAIL ?? 'false').toLowerCase() === 'true';
                if (enableApplyEmail && mailer && candidate.email) {
                    void mailer.sendMail({
                        from: env.SMTP_USER || 'no-reply@autoshortlist.local',
                        to: candidate.email,
                        subject: `[AutoShortlist] Applied: ${jd.title} at ${jd.company}`,
                        text: `Company: ${jd.company}\nRole: ${jd.title}\nURL: ${jd.url}\n\n${jd.jdText || ''}`,
                    }).catch((e) => console.warn('[worker-naukri] mail send failed:', e instanceof Error ? e.message : String(e)));
                }
                if (i < scouted.length - 1 && directApplied < effectiveTargetApplies && Date.now() < deadlineAt) {
                    await sleep(randomAppliedDelay(env));
                }
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.warn(`[worker-naukri] JD skipped (no FAILED row): ${jd.externalJobId} ${jd.title} - ${msg}`);
                await rlog.log('apply_attempt', { outcome: 'SKIPPED_ERROR', title: jd.title, company: jd.company, url: jd.url, error: msg, message: `Skipped ${jd.title} @ ${jd.company} — error: ${msg}` }).catch(() => { });
                if (i < scouted.length - 1 && directApplied < targetApplies && Date.now() < deadlineAt)
                    await sleep(randomBrowseDelay());
            }
        }
        // Preserve exact next unchecked job(s) when Naukri hits DAILY_LIMIT so resume starts from the very next line job.
        if (batchHaltCode === 'DAILY_LIMIT' && haltAtIndex >= 0 && redis) {
            const remainingJobs = scouted.slice(haltAtIndex);
            if (remainingJobs.length > 0) {
                try {
                    await redis.set(naukriResumeKey, JSON.stringify(remainingJobs), 'EX', 48 * 3600);
                    console.log(`[worker-naukri] bookmarked ${remainingJobs.length} remaining jobs starting at "${remainingJobs[0]?.title || ''}" for quota resume`);
                }
                catch { }
            }
        }
        const stoppedByDeadline = Date.now() >= deadlineAt && directApplied < targetApplies;
        const remainingIn24h = Math.max(0, maxNativePerDay - (appliedLast24h + directApplied));
        const userStopped = stoppedByUser || await isStopRequested();
        const shouldChain = (!allSlicesComplete || (batchHaltCode === 'DAILY_LIMIT' && haltAtIndex >= 0)) && !userStopped;
        let continuation = { enqueued: false };
        if (shouldChain && naukriQueue) {
            const queueAny = naukriQueue;
            if (batchHaltCode === 'DAILY_LIMIT') {
                // Schedule for next 12:05 AM IST (Naukri daily quota reset). If we already retried with 0 applies, retry in 2 hours (handles rolling 24h windows too).
                const now = Date.now();
                const istOffsetMs = 5.5 * 60 * 60 * 1000;
                const istNow = new Date(now + istOffsetMs);
                const nextMidnightUtcMs = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + 1, 0, 5, 0) - istOffsetMs;
                const msUntilNextMidnightIst = nextMidnightUtcMs - now;
                const delayMs = (directApplied === 0 && resumedFromSavedQueue)
                    ? 2 * 60 * 60 * 1000
                    : Math.max(5 * 60 * 1000, Math.min(24 * 60 * 60 * 1000, msUntilNextMidnightIst));
                const resumeAtIst = new Date(now + delayMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true });
                const jobId = `naukri-continue-${candidate.id}-${Date.now()}`;
                try {
                    await queueAny.add('apply-run', {
                        candidateId: candidate.id,
                        trigger: 'auto_continue_daily_limit',
                        continuation: true,
                    }, { delay: delayMs, jobId, removeOnComplete: 200, removeOnFail: 200 });
                    continuation = { enqueued: true, delayMs, resumeAtIst, reason: 'DAILY_LIMIT' };
                    await setNaukriFlag('DAILY_LIMIT', 'Your daily quota has been expired.', resumeAtIst, now + delayMs);
                    await rlog.log('auto_continue_scheduled', { reason: 'DAILY_LIMIT', delayMs, resumeAtIst, jobId, remainingIn24h, appliedLast24h: appliedLast24h + directApplied, maxNativePerDay }).catch(() => { });
                }
                catch (qErr) {
                    console.warn('[worker-naukri] failed to enqueue daily-limit continuation:', qErr instanceof Error ? qErr.message : String(qErr));
                    await rlog.log('auto_continue_enqueue_failed', { reason: 'DAILY_LIMIT', error: qErr instanceof Error ? qErr.message : String(qErr) }).catch(() => { });
                }
            }
            else if (batchHaltCode !== 'CAPTCHA_BLOCK' && batchHaltCode !== 'SESSION_EXPIRED') {
                const delayMs = 2_000;
                const jobId = `naukri-continue-${candidate.id}-${Date.now()}`;
                try {
                    await queueAny.add('apply-run', {
                        candidateId: candidate.id,
                        trigger: 'auto_continue_slice',
                        continuation: true,
                    }, { delay: delayMs, jobId, removeOnComplete: 200, removeOnFail: 200 });
                    continuation = { enqueued: true, delayMs, reason: 'next_slice' };
                    await rlog.log('auto_continue_scheduled', { reason: 'next_slice', delayMs, jobId, allSlicesComplete, activeQueryKey: activeQueryKey || null }).catch(() => { });
                }
                catch (qErr) {
                    console.warn('[worker-naukri] failed to enqueue continuation:', qErr instanceof Error ? qErr.message : String(qErr));
                    await rlog.log('auto_continue_enqueue_failed', { reason: 'next_slice', error: qErr instanceof Error ? qErr.message : String(qErr) }).catch(() => { });
                }
            }
        }
        const baseCompletionMessage = userStopped
            ? `Stopped by user. Scanned ${progress.totalScannedSoFar}/${totalJobsAvailable || '?'} jobs (next page ${progress.nextPage}). Click Run Naukri to resume.`
            : allSlicesComplete
                ? (directApplied ? `Completed. Verified ${directApplied}/${targetApplies} direct applies.${externalLogged ? ` External logged: ${externalLogged}.` : ''}${stoppedByDeadline ? ' (19-min cap)' : ''}` : `Completed run.${externalLogged ? ` External logged: ${externalLogged}.` : ''}`)
                : `In progress. Scanned ${progress.totalScannedSoFar}/${totalJobsAvailable || '?'} jobs. Next page ${progress.nextPage}.${directApplied ? ` Verified ${directApplied}/${targetApplies} direct applies.` : ''}${externalLogged ? ` External logged: ${externalLogged}.` : ''}${stoppedByDeadline ? ' (19-min cap)' : ''}`;
        const completionMessage = (!allSlicesComplete && !userStopped && continuation.enqueued && continuation.reason === 'DAILY_LIMIT' && continuation.resumeAtIst)
            ? `Paused for Naukri 24h limit — auto-resuming at ${continuation.resumeAtIst}. ${directApplied ? `Verified ${directApplied}/${targetApplies} direct applies.` : ''}${externalLogged ? ` External logged: ${externalLogged}.` : ''}`
            : (!allSlicesComplete && !userStopped && continuation.enqueued && continuation.reason === 'next_slice')
                ? `${baseCompletionMessage} Auto-continuing in 15s.`
                : baseCompletionMessage;
        await emitProgress(completionMessage);
        const result = { scouted: scouted.length, applied: directApplied, externalLogged, processed, total, runRef, targetApplies, stoppedByDeadline, stoppedByUser: userStopped, totalJobsAvailable: totalJobsAvailable || null, totalScannedSoFar: progress.totalScannedSoFar, nextPage: progress.nextPage, isComplete: allSlicesComplete, allSlicesComplete, batchHaltCode, continuation };
        if (allSlicesComplete) {
            await rlog.complete(result);
        }
        else if (userStopped) {
            await rlog.setScoutStats({ totalJobsAvailable: totalJobsAvailable || null, totalScannedSoFar: progress.totalScannedSoFar, nextPage: progress.nextPage, isComplete: progress.isComplete, allSlicesComplete: false, activeQueryKey: activeQueryKey || null, query_cursors: queryCursors });
            await rlog.log('run_stopped_by_user', { ...result, message: completionMessage }, 'PAUSED').catch(() => { });
        }
        else {
            await rlog.setScoutStats({ totalJobsAvailable: totalJobsAvailable || null, totalScannedSoFar: progress.totalScannedSoFar, nextPage: progress.nextPage, isComplete: progress.isComplete, allSlicesComplete: false, activeQueryKey: activeQueryKey || null, query_cursors: queryCursors });
            await rlog.log('run_in_progress', { ...result, message: completionMessage }, 'IN_PROGRESS').catch(() => { });
        }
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
async function runNaukriScoutCounts(redis, context, candidate, keywords, location) {
    const page = await context.newPage();
    const locClean = String(location || candidate.current_location || '').trim();
    const locSlug = locClean && locClean.toLowerCase() !== 'india'
        ? encodeURIComponent(locClean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
        : '';
    const expYears = candidateExpYears(candidate);
    const counts = [];
    let totalAcrossKeywords = 0;
    const redisKey = `autoshortlist:scout_counts:${candidate.id}`;
    const saveProgress = async (status) => {
        await redis.set(redisKey, JSON.stringify({
            status,
            location: locClean || 'India',
            experienceYears: expYears,
            totalKeywords: keywords.length,
            completedKeywords: counts.length,
            totalAcrossKeywords,
            counts,
            updatedAt: new Date().toISOString(),
        }), 'EX', 86400).catch(() => { });
    };
    try {
        for (const kw of keywords) {
            const kwSlug = encodeURIComponent(kw
                .toLowerCase()
                .replace(/\./g, '-dot-')
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/-+/g, '-')
                .replace(/^-|-$/g, ''));
            if (!kwSlug)
                continue;
            const baseUrl = locSlug
                ? `https://www.naukri.com/${kwSlug}-jobs-in-${locSlug}`
                : `https://www.naukri.com/${kwSlug}-jobs`;
            const params = new URLSearchParams();
            params.set('k', kw.toLowerCase());
            if (locClean && locClean.toLowerCase() !== 'india')
                params.set('l', locClean.toLowerCase());
            params.set('nignbevent_src', 'jobsearchDeskGNB');
            if (expYears !== null)
                params.set('experience', String(Math.max(0, Math.round(expYears))));
            const url = `${baseUrl}?${params.toString()}`;
            let foundCount = null;
            try {
                await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
                await page.locator('.styles_count-string__DlPaZ, [class*="count-string"]').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => { });
                await page.waitForTimeout(800);
                foundCount = await page.evaluate(() => {
                    const countEl = document.querySelector('.styles_count-string__DlPaZ, [class*="count-string"]');
                    if (countEl) {
                        const txt = String(countEl.innerText || '').trim();
                        const ofMatch = txt.match(/\bof\s+([\d,]+)/i);
                        if (ofMatch) {
                            const n = Number(ofMatch[1].replace(/,/g, ''));
                            if (Number.isFinite(n) && n >= 0)
                                return n;
                        }
                    }
                    const cards = document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, [data-job-id]').length;
                    return cards > 0 ? cards : 0;
                });
            }
            catch {
                foundCount = null;
            }
            if (typeof foundCount === 'number' && Number.isFinite(foundCount)) {
                totalAcrossKeywords += foundCount;
            }
            counts.push({ keyword: kw, count: foundCount, url });
            await saveProgress('RUNNING');
            await sleep(700);
        }
        await saveProgress('DONE');
        return { status: 'DONE', totalAcrossKeywords, counts };
    }
    catch {
        await saveProgress('FAILED');
        return { status: 'FAILED', totalAcrossKeywords, counts };
    }
    finally {
        await page.close().catch(() => { });
    }
}
async function decryptCandidateState(supabase, candidate, secret) {
    return (0, shared_core_1.decryptVaultText)(supabase, candidate.encrypted_naukri_storage_state || candidate.encrypted_storage_state, secret);
}
async function runProfileFreshnessBoost(env, supabase, context, candidate) {
    const candidateId = candidate.id;
    const now = new Date().toISOString();
    const lastRefreshedAt = candidate.last_profile_refresh_at ?? candidate.lastProfileRefreshAt ?? null;
    if (!(0, pacingPolicy_1.shouldRefreshProfile)(lastRefreshedAt ? String(lastRefreshedAt) : null, now, 48)) {
        return { boosted: false, reason: 'refresh_not_due', candidateId };
    }
    const page = await context.newPage();
    try {
        const auth = await (0, sessionSeeding_1.ensureNaukriSession)(page, candidate, supabase, env.DB_ENCRYPTION_SECRET);
        if (!auth.ok) {
            return { boosted: false, reason: `auth_${String(auth.reason || 'failed')}`, candidateId };
        }
        await safeGoto({ current: page }, context, 'https://www.naukri.com/mnjuser/profile', 30000);
        await page.waitForTimeout(1500).catch(() => { });
        // Open resume headline edit (best-effort selectors; no job title/fact changes).
        const headlineSection = page.locator('.resumeHeadline, [class*="resumeHeadline"], #resumeHeadline').first();
        await headlineSection.waitFor({ state: 'visible', timeout: 8000 }).catch(() => { });
        const editBtn = page.locator('.resumeHeadline .edit, .resumeHeadline [class*="edit"], [class*="resumeHeadline"] button:has-text("Edit"), [class*="resumeHeadline"] span.edit').first();
        if (await editBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
            await editBtn.click().catch(() => { });
        }
        else {
            // fallback: click pencil icon near headline
            await headlineSection.locator('span, button').filter({ hasText: /edit/i }).first().click().catch(() => { });
        }
        const headlineInput = page.locator('textarea#resumeHeadlineTxt, textarea[name*="resumeHeadline"], textarea[placeholder*="headline" i], .resumeHeadline textarea, div[role="dialog"] textarea').first();
        const visible = await headlineInput.isVisible({ timeout: 5000 }).catch(() => false);
        if (!visible) {
            return { boosted: false, reason: 'headline_input_not_found', candidateId };
        }
        const current = (await headlineInput.inputValue().catch(() => '')).trim();
        if (!current) {
            return { boosted: false, reason: 'headline_empty', candidateId };
        }
        // Toggle a trailing period (or re-save cleanly) without changing meaning/facts.
        const toggled = current.endsWith('.') ? current.slice(0, -1).trimEnd() : `${current}.`;
        await headlineInput.fill(toggled);
        await page.waitForTimeout(300);
        const saveBtn = page.locator('button:has-text("Save"), button[type="submit"]:has-text("Save"), .resumeHeadline button.btn-primary, div[role="dialog"] button:has-text("Save")').first();
        await saveBtn.click({ timeout: 5000 }).catch(() => { });
        await page.waitForTimeout(1200);
        // Verify save took effect (best-effort) then normalize back if we added a period? No - toggling once is enough.
        // Persist refresh timestamp.
        await supabase
            .from('candidates')
            .update({ last_profile_refresh_at: now })
            .eq('id', candidateId);
        return { boosted: true, candidateId };
    }
    catch (err) {
        return { boosted: false, reason: err instanceof Error ? err.message : String(err), candidateId };
    }
    finally {
        try {
            if (!page.isClosed())
                await page.close().catch(() => { });
        }
        catch { }
    }
}
async function fetchNaukriProfileFromLive(redis, supabase, context, candidate) {
    const page = await context.newPage();
    const cacheKey = `autoshortlist:profile_fetch:${candidate.id}`;
    try {
        let rawApiProfile = null;
        page.on('response', async (res) => {
            try {
                const u = res.url();
                if (!/fullprofiles|resman-aggregator|mynaukri.*profile/i.test(u))
                    return;
                if (res.status() !== 200)
                    return;
                const ct = String(res.headers()['content-type'] || '');
                if (!ct.includes('json'))
                    return;
                const j = await res.json().catch(() => null);
                if (j && typeof j === 'object') {
                    if (j.profile || j.employment || j.education || j.keySkills || j.resumeHeadline || j.profileSummary || Array.isArray(j.profile)) {
                        rawApiProfile = j;
                    }
                }
            }
            catch { /* ignore */ }
        });
        await page.goto('https://www.naukri.com/mnjuser/profile', { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(3000);
        if (page.url().includes('/nlogin/')) {
            const fail = { status: 'FAILED', error: 'Naukri session expired — please reconnect.' };
            await redis.set(cacheKey, JSON.stringify(fail), 'EX', 300).catch(() => { });
            return { ok: false, error: fail.error };
        }
        const domData = await page.evaluate(() => {
            const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
            const pickText = (selectors) => {
                for (const sel of selectors) {
                    const el = document.querySelector(sel);
                    const t = clean(el?.innerText || el?.textContent);
                    if (t && t.length > 2)
                        return t;
                }
                return '';
            };
            const resumeHeadline = pickText([
                '.resumeHeadline .prefill div',
                '.resumeHeadline .widgetCont div',
                '#lazyResumeHead .prefill',
                '#lazyResumeHead .widgetCont',
            ]).replace(/^Resume headline\s*edit\s*/i, '').trim();
            const profileSummary = pickText([
                '.profileSummary .prefill div',
                '.profileSummary .widgetCont div',
                '#lazyProfileSummary .prefill',
                '#lazyProfileSummary .widgetCont',
            ]).replace(/^Profile summary\s*edit\s*/i, '').trim();
            const keySkills = Array.from(document.querySelectorAll('.keySkills .chip, #lazyKeySkills .chip, .keySkills .prefill span.chip'))
                .map((el) => clean(el.textContent))
                .filter((s) => s && s.length <= 60);
            const employments = Array.from(document.querySelectorAll('.employment .emp-item, #lazyEmployment .emp-item, #lazyEmployment .card-content > div'))
                .map((el) => {
                const lines = String(el.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
                if (lines.length < 2)
                    return null;
                return {
                    designation: lines[0].replace(/\s*edit$/i, '').trim(),
                    company: lines[1] || '',
                    isCurrent: /present|current/i.test(lines.join(' ')),
                    description: lines.slice(2).join(' · ').slice(0, 400),
                };
            })
                .filter(Boolean);
            const educations = Array.from(document.querySelectorAll('.education .edu-item, #lazyEducation .edu-item, #lazyEducation .card-content > div'))
                .map((el) => {
                const lines = String(el.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
                if (lines.length < 2)
                    return null;
                return {
                    course: lines[0].replace(/\s*edit$/i, '').trim(),
                    university: lines[1] || '',
                    passingYear: (lines.join(' ').match(/\b(19|20)\d{2}\b/) || [''])[0],
                    courseType: /full time/i.test(lines.join(' ')) ? 'Full Time' : '',
                };
            })
                .filter(Boolean);
            const itSkills = Array.from(document.querySelectorAll('#lazyITSkills tbody tr, .itSkills tbody tr'))
                .map((tr) => {
                const tds = Array.from(tr.querySelectorAll('td')).map((td) => clean(td.textContent));
                if (!tds[0])
                    return null;
                return {
                    skill: tds[0],
                    version: tds[1] || '',
                    lastUsed: tds[2] || '',
                    expYears: (tds[3] || '').match(/(\d+)\s*yr/i)?.[1] || '',
                    expMonths: (tds[3] || '').match(/(\d+)\s*mo/i)?.[1] || '',
                };
            })
                .filter(Boolean);
            const projects = Array.from(document.querySelectorAll('#lazyProject .project-item, .projects .project-item, #lazyProject .card-content > div'))
                .map((el) => {
                const lines = String(el.innerText || '').split('\n').map((l) => l.trim()).filter(Boolean);
                if (!lines[0])
                    return null;
                return {
                    title: lines[0].replace(/\s*edit$/i, '').trim(),
                    client: lines[1] || '',
                    details: lines.slice(2).join(' · ').slice(0, 500),
                };
            })
                .filter(Boolean);
            return { resumeHeadline, profileSummary, keySkills, employments, educations, itSkills, projects };
        });
        // Prefer structured Naukri API JSON (v2/users/self?expand_level=4) if captured; merge with DOM fallback cleanly.
        const pickVal = (v) => {
            if (v === null || v === undefined)
                return '';
            if (typeof v === 'string' || typeof v === 'number')
                return String(v).trim();
            if (typeof v === 'object') {
                const candidateStr = v.value ?? v.label ?? v.name ?? v.subValue ?? '';
                return (typeof candidateStr === 'string' || typeof candidateStr === 'number') ? String(candidateStr).trim() : '';
            }
            return '';
        };
        const mapCourseType = (raw) => {
            const c = raw.trim().toUpperCase();
            if (c === 'F')
                return 'Full Time';
            if (c === 'P')
                return 'Part Time';
            if (c === 'C')
                return 'Correspondence';
            return raw.trim() || 'Full Time';
        };
        const mapEmpType = (raw) => {
            const c = raw.trim().toUpperCase();
            if (c === 'F')
                return 'Full-time';
            if (c === 'P')
                return 'Part-time';
            if (c === 'I')
                return 'Internship';
            return raw.trim() || 'Full-time';
        };
        const apiProf = Array.isArray(rawApiProfile?.profile) ? rawApiProfile.profile[0] : (rawApiProfile?.profile || rawApiProfile || {});
        const apiHeadline = pickVal(apiProf?.resumeHeadline || rawApiProfile?.resumeHeadline);
        const apiSummary = pickVal(apiProf?.summary || apiProf?.profileSummary || rawApiProfile?.profileSummary);
        const rawApiSkills = rawApiProfile?.keySkills || apiProf?.keySkills || [];
        const apiSkills = Array.isArray(rawApiSkills)
            ? rawApiSkills.map((s) => pickVal(s?.skill || s)).filter(Boolean)
            : typeof rawApiSkills === 'string'
                ? rawApiSkills.split(',').map((s) => s.trim()).filter(Boolean)
                : [];
        const rawEmps = rawApiProfile?.employments || rawApiProfile?.employment || [];
        const apiEmployments = Array.isArray(rawEmps)
            ? rawEmps.map((e) => {
                const isCurrent = Boolean(e?.isCurrent
                    || e?.currentlyWorking
                    || String(e?.employmentType || '').toLowerCase() === 'current'
                    || (!e?.endDate && String(e?.employmentType || '').toLowerCase() !== 'previous'));
                const startStr = pickVal(e?.startDate?.year || e?.fromYear || e?.startDate);
                const endStr = pickVal(e?.endDate?.year || e?.toYear || e?.endDate);
                return {
                    designation: pickVal(e?.designation || e?.jobTitle),
                    company: pickVal(e?.organization || e?.company),
                    employmentType: mapEmpType(pickVal(e?.experienceType)),
                    isCurrent,
                    fromYear: startStr.match(/\b(19|20)\d{2}\b/)?.[0] || startStr,
                    toYear: isCurrent ? '' : (endStr.match(/\b(19|20)\d{2}\b/)?.[0] || endStr),
                    noticePeriod: pickVal(e?.noticePeriod || apiProf?.noticePeriod),
                    description: pickVal(e?.jobDescription || e?.jobProfile || e?.description).slice(0, 1500),
                };
            }).filter((e) => e.designation || e.company)
            : [];
        const rawEdus = rawApiProfile?.educations || rawApiProfile?.education || [];
        const apiEducations = Array.isArray(rawEdus)
            ? rawEdus.map((e) => ({
                level: pickVal(e?.educationType || e?.level),
                course: pickVal(e?.course || e?.degree),
                specialization: pickVal(e?.specialisation || e?.specialization),
                university: pickVal(e?.entityInstitute || e?.institute || e?.university),
                startYear: pickVal(e?.yearOfStart || e?.startYear),
                endYear: pickVal(e?.yearOfCompletion || e?.endYear || e?.passingYear),
                passingYear: pickVal(e?.yearOfCompletion || e?.passingYear),
                courseType: mapCourseType(pickVal(e?.courseType)),
            })).filter((e) => e.course || e.university)
            : [];
        const rawIt = rawApiProfile?.itskills || rawApiProfile?.itSkills || [];
        const apiItSkills = Array.isArray(rawIt)
            ? rawIt.map((s) => {
                const lastUsedRaw = pickVal(s?.lastUsed);
                const skillName = pickVal(s?.skill || s?.entitySkill || s?.name);
                return {
                    name: skillName,
                    skill: skillName,
                    version: pickVal(s?.version),
                    lastUsed: lastUsedRaw === '0' ? '' : lastUsedRaw,
                    expYears: pickVal(s?.experienceTime?.year ?? s?.experience?.year ?? s?.expYears),
                    expMonths: pickVal(s?.experienceTime?.month ?? s?.experience?.month ?? s?.expMonths),
                };
            }).filter((s) => s.name)
            : [];
        const rawProjs = rawApiProfile?.projects || rawApiProfile?.project || [];
        const apiProjects = Array.isArray(rawProjs)
            ? rawProjs.map((p) => ({
                title: pickVal(p?.title || p?.projectTitle),
                client: pickVal(p?.client),
                status: pickVal(p?.status || 'Finished'),
                details: pickVal(p?.details || p?.description).slice(0, 1000),
            })).filter((p) => p.title)
            : [];
        const mergedSkillsRaw = apiSkills.length ? apiSkills : (domData.keySkills.length ? domData.keySkills : (candidate.approved_keywords || []));
        const seenSk = new Set();
        const keySkills = mergedSkillsRaw.filter((k) => {
            const lk = String(k || '').trim().toLowerCase();
            if (!lk || seenSk.has(lk))
                return false;
            seenSk.add(lk);
            return true;
        });
        const naukriProfile = {
            resumeHeadline: apiHeadline || domData.resumeHeadline || '',
            profileSummary: apiSummary || domData.profileSummary || '',
            keySkills,
            employments: apiEmployments.length ? apiEmployments : domData.employments,
            educations: apiEducations.length ? apiEducations : domData.educations,
            itSkills: apiItSkills.length ? apiItSkills : domData.itSkills,
            projects: apiProjects.length ? apiProjects : domData.projects,
            fetchedFromNaukriAt: new Date().toISOString(),
        };
        const existingBreakdown = (candidate.cv_rating_breakdown && typeof candidate.cv_rating_breakdown === 'object')
            ? candidate.cv_rating_breakdown
            : {};
        await supabase
            .from('candidates')
            .update({
            cv_rating_breakdown: { ...existingBreakdown, naukriProfile },
        })
            .eq('id', candidate.id);
        await redis.set(cacheKey, JSON.stringify({ status: 'DONE', naukriProfile }), 'EX', 300).catch(() => { });
        return { ok: true, naukriProfile };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await redis.set(cacheKey, JSON.stringify({ status: 'FAILED', error: msg }), 'EX', 300).catch(() => { });
        return { ok: false, error: msg };
    }
    finally {
        try {
            if (!page.isClosed())
                await page.close().catch(() => { });
        }
        catch { }
    }
}
//# sourceMappingURL=naukriRunner.js.map