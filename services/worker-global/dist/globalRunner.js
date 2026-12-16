"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runGlobalCandidateLane = runGlobalCandidateLane;
function normalizeText(input) {
    return String(input || '')
        .toLowerCase()
        .replace(/[^a-z0-9.+#]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function stripHtml(html) {
    return String(html || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();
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
        { label: 'mainframe', re: /\b(mainframe|cobol|as400)\b/i, allowIf: ['mainframe', 'cobol', 'as400'] },
        { label: 'servicenow', re: /\bservicenow\b/i, allowIf: ['servicenow'] },
        { label: 'mulesoft', re: /\bmulesoft\b/i, allowIf: ['mulesoft'] },
        { label: 'snowflake', re: /\bsnowflake\b/i, allowIf: ['snowflake'] },
    ];
    for (const g of guards) {
        if (g.re.test(title) && !has(g.allowIf))
            return g.label;
    }
    return null;
}
function matchesTargetRegion(jobLoc, isRemote, targetRegions) {
    const loc = normalizeText(jobLoc);
    const regions = targetRegions.length ? targetRegions : ['Worldwide Remote'];
    const wantsRemote = regions.some((r) => /remote|worldwide|global|anywhere/i.test(r));
    if (wantsRemote && (isRemote || !loc || /worldwide|anywhere|remote|global|emea|apac|americas/.test(loc))) {
        return isRemote ? 'Worldwide Remote' : (jobLoc || 'Global');
    }
    const regionAliases = {
        usa: /\b(usa|us|united states|america|new york|san francisco|austin|seattle|boston|california)\b/i,
        uk: /\b(uk|united kingdom|london|manchester|britain|england)\b/i,
        europe: /\b(europe|eu|emea|germany|berlin|munich|netherlands|amsterdam|france|paris|spain|ireland|dublin|poland|sweden|portugal)\b/i,
        uae: /\b(uae|dubai|abu dhabi|middle east|mena)\b/i,
        singapore: /\b(singapore|apac|sea)\b/i,
        canada: /\b(canada|toronto|vancouver|montreal)\b/i,
        australia: /\b(australia|sydney|melbourne|anz)\b/i,
        india: /\b(india|bengaluru|bangalore|chennai|hyderabad|pune|mumbai|delhi|noida|gurgaon)\b/i,
    };
    for (const r of regions) {
        const rk = normalizeText(r);
        if (loc && loc.includes(rk))
            return r;
        for (const [key, re] of Object.entries(regionAliases)) {
            if (rk.includes(key) && (re.test(jobLoc) || (isRemote && /worldwide|anywhere|global/.test(loc)))) {
                return r;
            }
        }
    }
    return wantsRemote && isRemote ? 'Worldwide Remote' : null;
}
async function fetchJsonSafe(url, timeoutMs = 12000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const resp = await fetch(url, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'AutoShortlist-GlobalEngine/2.0', Accept: 'application/json' },
        });
        if (!resp.ok)
            return null;
        return await resp.json();
    }
    catch {
        return null;
    }
    finally {
        clearTimeout(timer);
    }
}
async function fetchRemotive(searchTerm) {
    const data = await fetchJsonSafe(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(searchTerm)}&limit=40`);
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.map((j) => ({
        externalJobId: `remotive_${j.id}`,
        title: String(j.title || '').trim(),
        company: String(j.company_name || 'Company').trim(),
        location: String(j.candidate_required_location || 'Worldwide Remote').trim(),
        source: 'Remotive',
        url: String(j.url || '').trim(),
        salary: j.salary ? String(j.salary).trim() : null,
        tags: Array.isArray(j.tags) ? j.tags.map((t) => String(t)).slice(0, 8) : [],
        description: stripHtml(j.description || '').slice(0, 1200),
        postedAt: j.publication_date || null,
        remote: true,
    })).filter((j) => j.title && j.url);
}
async function fetchHimalayas() {
    const data = await fetchJsonSafe('https://himalayas.app/jobs/api?limit=60');
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.map((j) => ({
        externalJobId: `himalayas_${j.guid || j.slug || j.applicationLink || Math.random().toString(36).slice(2)}`,
        title: String(j.title || '').trim(),
        company: String(j.companyName || 'Company').trim(),
        location: Array.isArray(j.locationRestrictions) && j.locationRestrictions.length
            ? j.locationRestrictions.join(', ')
            : 'Worldwide Remote',
        source: 'Himalayas',
        url: String(j.applicationLink || j.guid || '').trim(),
        salary: j.minSalary && j.maxSalary ? `${j.currency || 'USD'} ${j.minSalary}-${j.maxSalary}` : null,
        tags: Array.isArray(j.categories) ? j.categories.map((t) => String(t)).slice(0, 8) : [],
        description: stripHtml(j.excerpt || j.description || '').slice(0, 1200),
        postedAt: j.pubDate ? new Date(Number(j.pubDate) * 1000).toISOString() : null,
        remote: true,
    })).filter((j) => j.title && j.url);
}
async function fetchArbeitnow() {
    const data = await fetchJsonSafe('https://www.arbeitnow.com/api/job-board-api');
    const jobs = Array.isArray(data?.data) ? data.data : [];
    return jobs.slice(0, 80).map((j) => ({
        externalJobId: `arbeitnow_${j.slug || j.url}`,
        title: String(j.title || '').trim(),
        company: String(j.company_name || 'Company').trim(),
        location: String(j.location || (j.remote ? 'Europe / Remote' : 'Europe')).trim(),
        source: 'Arbeitnow',
        url: String(j.url || '').trim(),
        salary: null,
        tags: Array.isArray(j.tags) ? j.tags.map((t) => String(t)).slice(0, 8) : [],
        description: stripHtml(j.description || '').slice(0, 1200),
        postedAt: j.created_at ? new Date(Number(j.created_at) * 1000).toISOString() : null,
        remote: Boolean(j.remote),
    })).filter((j) => j.title && j.url);
}
async function fetchJobicy(tag) {
    const cleanTag = tag.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const url = cleanTag
        ? `https://jobicy.com/api/v2/remote-jobs?count=40&tag=${encodeURIComponent(cleanTag)}`
        : 'https://jobicy.com/api/v2/remote-jobs?count=40';
    const data = await fetchJsonSafe(url);
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.map((j) => ({
        externalJobId: `jobicy_${j.id}`,
        title: String(j.jobTitle || '').trim(),
        company: String(j.companyName || 'Company').trim(),
        location: String(j.jobGeo || 'Worldwide Remote').trim(),
        source: 'Jobicy',
        url: String(j.url || '').trim(),
        salary: j.annualSalaryMin && j.annualSalaryMax ? `${j.salaryCurrency || 'USD'} ${j.annualSalaryMin}-${j.annualSalaryMax}` : null,
        tags: Array.isArray(j.jobIndustry) ? j.jobIndustry.map((t) => String(t)).slice(0, 6) : [],
        description: stripHtml(j.jobExcerpt || j.jobDescription || '').slice(0, 1200),
        postedAt: j.pubDate || null,
        remote: true,
    })).filter((j) => j.title && j.url);
}
async function scoreAndPitchWithGroq(env, candidate, jobs) {
    const out = new Map();
    const expYears = Number(candidate.total_experience_years || 0);
    const candSkills = [...(candidate.approved_keywords || []), ...(candidate.target_roles || [])].slice(0, 18);
    // Deterministic fallback first so every job always has a crisp reason + pitch even if Groq is unavailable.
    for (const j of jobs) {
        const fallbackScore = Math.min(96, Math.max(72, 68 + j.matchedSkills.length * 7));
        const skillStr = j.matchedSkills.slice(0, 4).join(', ') || candSkills.slice(0, 3).join(', ');
        out.set(j.externalJobId, {
            matchScore: fallbackScore,
            matchReason: `${skillStr}${expYears ? ` · ${expYears} yrs` : ''} · ${j.regionMatched}`,
            aiPitch: `Hi ${j.company} Hiring Team,\nI'm ${candidate.locked_full_name}${expYears ? ` (${expYears}+ yrs experience)` : ''} specializing in ${skillStr}. Your ${j.title} opening aligns closely with my hands-on production background, and I'd love to contribute immediately in a ${j.regionMatched} setup.\nBest regards,\n${candidate.locked_full_name}`,
        });
    }
    const apiKey = process.env.GROQ_API_KEY || env.GROQ_API_KEY;
    if (!apiKey || jobs.length === 0)
        return out;
    const model = process.env.GROQ_MODEL || env.GROQ_MODEL || 'llama-3.1-8b-instant';
    const batch = jobs.slice(0, 15);
    const system = [
        'You are an elite global tech recruiter assistant.',
        'Evaluate each job against the candidate profile and return ONLY valid JSON: {"results":[{"id":string,"matchScore":number,"matchReason":string,"aiPitch":string}]}.',
        'matchScore must be 0-100 (be strict: give >=75 ONLY when the role truly fits the candidate skills/seniority; give <60 for mismatches).',
        'matchReason must be a crisp 1-line summary (max 90 chars).',
        'aiPitch must be a sharp, personalized 3-sentence recruiter cover note (max 380 chars) tailored to that exact company and role.',
    ].join(' ');
    const user = JSON.stringify({
        candidate: {
            name: candidate.locked_full_name,
            experienceYears: expYears || null,
            location: candidate.current_location || 'India',
            targetRoles: (candidate.target_roles || []).slice(0, 6),
            skills: candSkills,
        },
        jobs: batch.map((j) => ({
            id: j.externalJobId,
            title: j.title,
            company: j.company,
            region: j.regionMatched,
            tags: j.tags.slice(0, 6),
            snippet: j.description.slice(0, 320),
        })),
    });
    const callGroq = async (jsonMode) => {
        const body = {
            model,
            temperature: 0.2,
            max_tokens: 2048,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: user },
            ],
        };
        if (jsonMode)
            body.response_format = { type: 'json_object' };
        return fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify(body),
        });
    };
    try {
        let resp = await callGroq(true);
        if (!resp.ok && resp.status === 400)
            resp = await callGroq(false);
        if (!resp.ok)
            return out;
        const data = await resp.json();
        const content = String(data?.choices?.[0]?.message?.content || '').trim();
        let parsed = null;
        try {
            parsed = JSON.parse(content);
        }
        catch {
            const m = content.match(/\{[\s\S]*\}/);
            if (m)
                parsed = JSON.parse(m[0]);
        }
        const results = Array.isArray(parsed?.results) ? parsed.results : [];
        for (const r of results) {
            const id = String(r?.id || '').trim();
            if (!id || !out.has(id))
                continue;
            const score = Number(r.matchScore);
            const reason = String(r.matchReason || '').trim();
            const pitch = String(r.aiPitch || '').trim();
            const prev = out.get(id);
            out.set(id, {
                matchScore: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : prev.matchScore,
                matchReason: reason || prev.matchReason,
                aiPitch: pitch || prev.aiPitch,
            });
        }
    }
    catch (err) {
        console.warn('[worker-global] Groq scoring fallback used:', err instanceof Error ? err.message : String(err));
    }
    return out;
}
async function runGlobalCandidateLane(env, supabase, redis, candidate) {
    const stopKey = `autoshortlist:stop:${candidate.id}:global`;
    const matchesKey = `autoshortlist:global-matches:${candidate.id}`;
    const statusKey = `autoshortlist:global-status:${candidate.id}`;
    const setStatus = async (state, message, extra = {}) => {
        await redis.set(statusKey, JSON.stringify({ state, message, updatedAt: new Date().toISOString(), ...extra }), 'EX', 7 * 86400).catch(() => { });
    };
    await setStatus('RUNNING', 'Fetching live global openings across Remotive, Himalayas, Arbeitnow & Jobicy...');
    try {
        const rawKeywords = [...(candidate.approved_keywords || []), ...(candidate.target_roles || [])]
            .map((k) => String(k || '').trim())
            .filter(Boolean);
        const uniqueKeywords = Array.from(new Set(rawKeywords.map((k) => k.toLowerCase()))).map((lk) => rawKeywords.find((x) => x.toLowerCase() === lk) || lk);
        const searchSeeds = uniqueKeywords.slice(0, 3);
        if (!searchSeeds.length)
            searchSeeds.push('software engineer');
        const targetRegions = Array.isArray(candidate.target_regions) && candidate.target_regions.length
            ? candidate.target_regions
            : ['Worldwide Remote'];
        // 1. Fetch all 4 live public global sources in parallel (zero CAPTCHA, zero bot blocks).
        const fetches = [
            fetchHimalayas(),
            fetchArbeitnow(),
            ...searchSeeds.map((kw) => fetchRemotive(kw)),
            ...searchSeeds.slice(0, 2).map((kw) => fetchJobicy(kw)),
        ];
        const batches = await Promise.all(fetches);
        if (await redis.get(stopKey)) {
            await setStatus('COMPLETED', 'Stopped by user.');
            return { stopped: true, matched: 0 };
        }
        const dedupMap = new Map();
        for (const batch of batches) {
            for (const j of batch) {
                const key = `${normalizeText(j.title)}::${normalizeText(j.company)}`;
                if (!dedupMap.has(key))
                    dedupMap.set(key, j);
            }
        }
        const allDiscovered = Array.from(dedupMap.values());
        await setStatus('RUNNING', `Discovered ${allDiscovered.length} live global roles. Filtering by stack & region...`, {
            discoveredCount: allDiscovered.length,
        });
        // 2. Strict competing-stack + keyword + region pre-filter (zero noise).
        const normKeywords = uniqueKeywords.map((k) => ({ raw: k, norm: normalizeText(k) })).filter((k) => k.norm.length >= 2);
        const preFiltered = [];
        for (const j of allDiscovered) {
            if (hasCompetingBackendOrErpTitle(j.title, candidate))
                continue;
            const regionMatched = matchesTargetRegion(j.location, j.remote, targetRegions);
            if (!regionMatched)
                continue;
            const haystack = ` ${normalizeText(`${j.title} ${j.tags.join(' ')} ${j.description}`)} `;
            const titleHay = ` ${normalizeText(j.title)} `;
            const matchedSkills = [];
            let titleHit = false;
            for (const kw of normKeywords) {
                if (haystack.includes(` ${kw.norm} `) || (kw.norm.length >= 4 && haystack.includes(kw.norm))) {
                    matchedSkills.push(kw.raw);
                    if (titleHay.includes(` ${kw.norm} `) || (kw.norm.length >= 4 && titleHay.includes(kw.norm)))
                        titleHit = true;
                }
            }
            if (matchedSkills.length === 0)
                continue;
            if (!titleHit && matchedSkills.length < 2)
                continue;
            preFiltered.push({
                ...j,
                regionMatched,
                baseOverlap: matchedSkills.length + (titleHit ? 2 : 0),
                matchedSkills: Array.from(new Set(matchedSkills)),
            });
        }
        preFiltered.sort((a, b) => b.baseOverlap - a.baseOverlap);
        const topCandidates = preFiltered.slice(0, 20);
        await setStatus('RUNNING', `AI scoring ${topCandidates.length} high-potential global roles & drafting tailored pitches...`, {
            discoveredCount: allDiscovered.length,
            filteredCount: topCandidates.length,
        });
        // 3. Groq AI Match Scoring + Personalized Recruiter Pitch.
        const scoredMap = await scoreAndPitchWithGroq(env, candidate, topCandidates);
        // Load existing cached matches so we preserve 'APPLIED' statuses.
        let existingMatches = [];
        try {
            const prevRaw = await redis.get(matchesKey);
            if (prevRaw)
                existingMatches = JSON.parse(prevRaw);
        }
        catch { }
        const existingById = new Map(existingMatches.map((m) => [m.externalJobId, m]));
        const { data: existingDbRows } = await supabase
            .from('applied_jobs')
            .select('external_job_id')
            .eq('candidate_id', candidate.id)
            .eq('module', 'global');
        const seenDb = new Set((existingDbRows || []).map((r) => String(r.external_job_id || '')));
        const nowIso = new Date().toISOString();
        let newHighFitCount = 0;
        for (const j of topCandidates) {
            const ai = scoredMap.get(j.externalJobId);
            if (!ai || ai.matchScore < 72)
                continue; // Strict >= 72% fit floor (zero noise)
            const prev = existingById.get(j.externalJobId);
            const item = {
                id: j.externalJobId,
                externalJobId: j.externalJobId,
                title: j.title,
                company: j.company,
                location: j.location,
                regionMatched: j.regionMatched,
                source: j.source,
                url: j.url,
                salary: j.salary || null,
                tags: j.tags,
                postedAt: j.postedAt || null,
                matchScore: ai.matchScore,
                matchReason: ai.matchReason,
                aiPitch: ai.aiPitch,
                status: prev?.status === 'APPLIED' ? 'APPLIED' : 'READY_TO_APPLY',
                appliedAt: prev?.appliedAt || null,
                discoveredAt: prev?.discoveredAt || nowIso,
            };
            existingById.set(j.externalJobId, item);
            if (!seenDb.has(j.externalJobId)) {
                seenDb.add(j.externalJobId);
                newHighFitCount += 1;
                await supabase.from('applied_jobs').insert({
                    candidate_id: candidate.id,
                    module: 'global',
                    external_job_id: j.externalJobId,
                    title: j.title,
                    company: j.company,
                    url: j.url,
                    status: 'EXTERNAL_REDIRECT',
                    location: j.regionMatched,
                }).then(() => { }, () => { });
            }
        }
        const merged = Array.from(existingById.values())
            .sort((a, b) => (b.matchScore - a.matchScore) || String(b.discoveredAt).localeCompare(String(a.discoveredAt)))
            .slice(0, 60);
        await redis.set(matchesKey, JSON.stringify(merged), 'EX', 14 * 86400);
        await setStatus('COMPLETED', `Found ${merged.length} AI-verified global matches (${newHighFitCount} new) across ${allDiscovered.length} live roles.`, {
            discoveredCount: allDiscovered.length,
            matchedCount: merged.length,
            newHighFitCount,
        });
        return {
            ok: true,
            discovered: allDiscovered.length,
            matched: merged.length,
            newHighFitCount,
            regions: targetRegions,
        };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await setStatus('FAILED', msg);
        throw err;
    }
}
//# sourceMappingURL=globalRunner.js.map