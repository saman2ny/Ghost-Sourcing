"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createInstituteRoutes = createInstituteRoutes;
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const bullmq_1 = require("bullmq");
const shared_core_1 = require("@autoshortlist/shared-core");
const invite_routes_1 = require("./invite.routes");
const RECHARGE_REQUESTS_KEY = 'autoshortlist:token_recharge_requests';
const SEAT_TOPUP_REQUESTS_KEY = 'autoshortlist:seat_topup_requests';
function createInstituteRoutes(env, supabase, queues, redis) {
    const router = (0, express_1.Router)();
    // Convenience alias for verification/scripts.
    router.get('/candidates', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data, error } = await supabase
            .from('candidates')
            .select('id, locked_full_name, email, current_location, granted_modules, target_roles, approved_keywords, naukri_status, indeed_status, status, created_at')
            .eq('institute_id', instituteId)
            .order('created_at', { ascending: false });
        if (error)
            return res.status(500).json({ error: error.message });
        return res.json({ candidates: data || [] });
    });
    router.get('/overview', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const [instRes, studentsPrimary] = await Promise.all([
            supabase.from('institutes').select('*').eq('id', instituteId).single(),
            supabase
                .from('candidates')
                .select('id, locked_full_name, email, phone, current_location, work_status, total_experience_years, current_ctc, expected_ctc, notice_period, granted_modules, target_roles, target_regions, approved_keywords, existing_cv_score, master_cv_score, base_cv_html, status, naukri_status, indeed_status, global_status, auto_apply_paused, created_at')
                .eq('institute_id', instituteId)
                .order('created_at', { ascending: false }),
        ]);
        let studentsData = studentsPrimary.data;
        if (studentsPrimary.error) {
            const fallback = await supabase
                .from('candidates')
                .select('id, locked_full_name, email, phone, current_location, granted_modules, target_roles, approved_keywords, existing_cv_score, master_cv_score, base_cv_html, status, auto_apply_paused, created_at')
                .eq('institute_id', instituteId)
                .order('created_at', { ascending: false });
            studentsData = fallback.data;
        }
        const students = (studentsData || []);
        const studentIds = students.map((s) => s.id);
        const nameMap = new Map(students.map((s) => [s.id, s.locked_full_name]));
        let applications = [];
        if (studentIds.length > 0) {
            const { data: appsData } = await supabase
                .from('applied_jobs')
                .select('id, candidate_id, module, title, company, url, status, fit_score, applied_at')
                .in('candidate_id', studentIds)
                .order('applied_at', { ascending: false })
                .limit(200);
            applications = (appsData || []).map((a) => ({
                ...a,
                candidate_name: nameMap.get(a.candidate_id) || 'Student',
            }));
        }
        const statsByStudent = new Map();
        const portalStats = new Map();
        for (const app of applications) {
            const curr = statsByStudent.get(app.candidate_id) || { dispatched: 0, applied: 0, external: 0, failed: 0, lastRunAt: null };
            curr.dispatched += 1;
            if (app.status === 'APPLIED')
                curr.applied += 1;
            else if (app.status === 'EXTERNAL_REDIRECT')
                curr.external += 1;
            else if (app.status === 'FAILED')
                curr.failed += 1;
            if (!curr.lastRunAt)
                curr.lastRunAt = app.applied_at;
            statsByStudent.set(app.candidate_id, curr);
            const modKey = `${app.candidate_id}:${app.module}`;
            const pCurr = portalStats.get(modKey) || { applied: 0, external: 0, failed: 0, lastRunAt: null };
            if (app.status === 'APPLIED')
                pCurr.applied += 1;
            else if (app.status === 'EXTERNAL_REDIRECT')
                pCurr.external += 1;
            else if (app.status === 'FAILED')
                pCurr.failed += 1;
            if (!pCurr.lastRunAt)
                pCurr.lastRunAt = app.applied_at;
            portalStats.set(modKey, pCurr);
        }
        const studentIdSet = new Set(studentIds);
        const liveQueueState = new Map();
        const statePriority = { RUNNING: 4, QUEUED: 3, COMPLETED: 2, FAILED: 2, IDLE: 0 };
        async function inspectQueue(mod, q) {
            const [activeJobs, waitingJobs, failedJobs, completedJobs] = await Promise.all([
                q.getJobs(['active'], 0, 10).catch(() => []),
                q.getJobs(['waiting', 'delayed'], 0, 15).catch(() => []),
                q.getJobs(['failed'], 0, 10).catch(() => []),
                q.getJobs(['completed'], 0, 10).catch(() => []),
            ]);
            const buckets = [
                ['RUNNING', activeJobs],
                ['QUEUED', waitingJobs],
                ['FAILED', failedJobs],
                ['COMPLETED', completedJobs],
            ];
            for (const [mapped, jobs] of buckets) {
                for (const j of jobs) {
                    if (!j || j.name !== 'apply-run')
                        continue;
                    const cid = String(j.data?.candidateId || '');
                    if (!studentIdSet.has(cid))
                        continue;
                    const key = `${cid}:${mod}`;
                    const prev = liveQueueState.get(key);
                    const ts = j.finishedOn || j.processedOn || j.timestamp || 0;
                    const rv = (j.returnvalue || {});
                    const isLive = mapped === 'RUNNING' || mapped === 'QUEUED';
                    const prevIsLive = prev?.state === 'RUNNING' || prev?.state === 'QUEUED';
                    const isNewer = !prev
                        || (isLive && !prevIsLive)
                        || (isLive === prevIsLive && (ts > (prev.updatedAt || 0) || (ts === (prev.updatedAt || 0) && (statePriority[mapped] || 0) > (statePriority[prev.state] || 0))));
                    if (isNewer) {
                        liveQueueState.set(key, {
                            state: mapped,
                            jobId: String(j.id || ''),
                            failReason: j.failedReason || (rv.halted ? `Halted: ${rv.halted}` : undefined),
                            updatedAt: ts,
                            scouted: typeof rv.scouted === 'number' ? rv.scouted : null,
                            finishedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
                        });
                    }
                }
            }
        }
        if (studentIds.length > 0) {
            await Promise.all([inspectQueue('naukri', queues.naukri), inspectQueue('indeed', queues.indeed)]);
        }
        const latestNaukriLogByCandidate = new Map();
        if (studentIds.length > 0) {
            const { data: latestLogs } = await supabase
                .from('candidate_run_logs')
                .select('candidate_id, scout_stats, created_at')
                .eq('module', 'naukri')
                .in('candidate_id', studentIds)
                .order('created_at', { ascending: false })
                .limit(500);
            for (const row of (latestLogs || [])) {
                if (!row?.candidate_id)
                    continue;
                const scout = (row.scout_stats && typeof row.scout_stats === 'object') ? row.scout_stats : {};
                const locationTotalRaw = scout.locationTotal;
                const nativeReadyRaw = scout.nativeReady;
                const totalJobsAvailableRaw = scout.totalJobsAvailable;
                const totalScannedSoFarRaw = scout.totalScannedSoFar;
                const nextPageRaw = scout.nextPage;
                const activeQueryKeyRaw = scout.activeQueryKey;
                const queryCursorsRaw = scout.query_cursors;
                const locationTotal = typeof locationTotalRaw === 'number' && Number.isFinite(locationTotalRaw) && locationTotalRaw > 0 ? locationTotalRaw : null;
                const nativeReady = typeof nativeReadyRaw === 'number' && Number.isFinite(nativeReadyRaw) ? nativeReadyRaw : null;
                const totalJobsAvailable = typeof totalJobsAvailableRaw === 'number' && Number.isFinite(totalJobsAvailableRaw) && totalJobsAvailableRaw > 0 ? totalJobsAvailableRaw : (locationTotal ?? null);
                const totalScannedSoFar = typeof totalScannedSoFarRaw === 'number' && Number.isFinite(totalScannedSoFarRaw) && totalScannedSoFarRaw > 0 ? totalScannedSoFarRaw : null;
                const nextPage = typeof nextPageRaw === 'number' && Number.isFinite(nextPageRaw) && nextPageRaw > 0 ? nextPageRaw : null;
                const activeQueryKey = typeof activeQueryKeyRaw === 'string' && activeQueryKeyRaw.trim() ? activeQueryKeyRaw.trim() : null;
                const queryCursors = (queryCursorsRaw && typeof queryCursorsRaw === 'object' && !Array.isArray(queryCursorsRaw))
                    ? queryCursorsRaw
                    : null;
                const prev = latestNaukriLogByCandidate.get(row.candidate_id);
                if (!prev) {
                    latestNaukriLogByCandidate.set(row.candidate_id, { locationTotal, nativeReady, totalJobsAvailable, totalScannedSoFar, nextPage, activeQueryKey, queryCursors });
                }
                else {
                    latestNaukriLogByCandidate.set(row.candidate_id, {
                        locationTotal: prev.locationTotal ?? locationTotal,
                        nativeReady: prev.nativeReady ?? nativeReady,
                        totalJobsAvailable: prev.totalJobsAvailable ?? totalJobsAvailable,
                        totalScannedSoFar: prev.totalScannedSoFar ?? totalScannedSoFar,
                        nextPage: prev.nextPage ?? nextPage,
                        activeQueryKey: prev.activeQueryKey ?? activeQueryKey,
                        queryCursors: prev.queryCursors ?? queryCursors,
                    });
                }
            }
        }
        const scoutCountsByCandidate = new Map();
        const naukriFlagByCandidate = new Map();
        const naukriReauthedAtByCandidate = new Map();
        const globalStatusByCandidate = new Map();
        const globalSummaryByCandidate = new Map();
        if (studentIds.length > 0) {
            await Promise.all(studentIds.map(async (sid) => {
                const [raw, flagRaw, reauthRaw, gStatRaw, gMatchRaw] = await Promise.all([
                    redis.get(`autoshortlist:scout_counts:${sid}`).catch(() => null),
                    redis.get(`autoshortlist:naukri-flag:${sid}`).catch(() => null),
                    redis.get(`autoshortlist:naukri-reauthed-at:${sid}`).catch(() => null),
                    redis.get(`autoshortlist:global-status:${sid}`).catch(() => null),
                    redis.get(`autoshortlist:global-matches:${sid}`).catch(() => null),
                ]);
                if (raw) {
                    try {
                        scoutCountsByCandidate.set(sid, JSON.parse(raw));
                    }
                    catch { }
                }
                if (flagRaw) {
                    try {
                        const parsed = JSON.parse(flagRaw);
                        const resumeAtMs = typeof parsed?.resumeAtMs === 'number'
                            ? parsed.resumeAtMs
                            : (parsed?.code === 'DAILY_LIMIT' && parsed?.detectedAt ? new Date(parsed.detectedAt).getTime() + 2 * 60 * 60 * 1000 : 0);
                        const expired = parsed?.code === 'DAILY_LIMIT' && resumeAtMs > 0 && Date.now() > resumeAtMs + 2 * 60 * 1000;
                        if (expired) {
                            redis.del(`autoshortlist:naukri-flag:${sid}`).catch(() => { });
                        }
                        else {
                            naukriFlagByCandidate.set(sid, parsed);
                        }
                    }
                    catch { }
                }
                if (reauthRaw) {
                    const ts = Number(reauthRaw);
                    if (Number.isFinite(ts) && ts > 0)
                        naukriReauthedAtByCandidate.set(sid, ts);
                }
                if (gStatRaw) {
                    try {
                        globalStatusByCandidate.set(sid, JSON.parse(gStatRaw));
                    }
                    catch { }
                }
                if (gMatchRaw) {
                    try {
                        const list = JSON.parse(gMatchRaw);
                        if (Array.isArray(list)) {
                            const applied = list.filter((x) => x?.status === 'APPLIED').length;
                            const topScore = list.reduce((mx, x) => Math.max(mx, Number(x?.matchScore || 0)), 0);
                            globalSummaryByCandidate.set(sid, { total: list.length, applied, topScore });
                        }
                    }
                    catch { }
                }
            }));
        }
        const buildPortalRun = (cid, mod) => {
            const qInfo = liveQueueState.get(`${cid}:${mod}`);
            const pStats = portalStats.get(`${cid}:${mod}`) || { applied: 0, external: 0, failed: 0, lastRunAt: null };
            const latestLog = mod === 'naukri' ? latestNaukriLogByCandidate.get(cid) : undefined;
            const nFlag = mod === 'naukri' ? naukriFlagByCandidate.get(cid) : null;
            const reauthedAt = mod === 'naukri' ? (naukriReauthedAtByCandidate.get(cid) || 0) : 0;
            const minScanned = (pStats.applied || 0) + (pStats.external || 0);
            const effectiveScanned = latestLog?.totalScannedSoFar != null
                ? Math.max(latestLog.totalScannedSoFar, minScanned)
                : minScanned;
            const effectiveState = (mod === 'naukri' && nFlag?.code === 'DAILY_LIMIT' && qInfo?.state !== 'RUNNING')
                ? 'QUOTA_PAUSED'
                : (qInfo?.state || 'IDLE');
            const finishedMs = qInfo?.finishedAt ? new Date(qInfo.finishedAt).getTime() : 0;
            const isStaleAuthFail = mod === 'naukri'
                && reauthedAt > 0
                && (!finishedMs || reauthedAt >= finishedMs)
                && nFlag?.code !== 'SESSION_EXPIRED'
                && /MISSING_CREDENTIALS|VERIFICATION_REQUIRED|OTP_REQUIRED|SESSION_EXPIRED|NOT_LOGGED_IN/i.test(String(qInfo?.failReason || ''));
            return {
                state: effectiveState,
                jobId: qInfo?.jobId || null,
                failReason: isStaleAuthFail ? null : (qInfo?.failReason || null),
                scouted: qInfo?.scouted ?? null,
                finishedAt: qInfo?.finishedAt || null,
                ...pStats,
                lastRunAt: pStats.lastRunAt || qInfo?.finishedAt || null,
                ...(mod === 'naukri' ? {
                    locationTotal: latestLog?.locationTotal ?? null,
                    nativeReady: latestLog?.nativeReady ?? null,
                    totalJobsAvailable: latestLog?.totalJobsAvailable ?? null,
                    totalScannedSoFar: effectiveScanned,
                    nextPage: latestLog?.nextPage ?? null,
                    activeQueryKey: latestLog?.activeQueryKey ?? null,
                    queryCursors: latestLog?.queryCursors ?? null,
                } : {}),
            };
        };
        const enrichedStudents = students.map((s) => ({
            ...s,
            stats: statsByStudent.get(s.id) || { dispatched: 0, applied: 0, external: 0, failed: 0, lastRunAt: null },
            portalRuns: {
                naukri: buildPortalRun(s.id, 'naukri'),
                indeed: buildPortalRun(s.id, 'indeed'),
            },
            scoutCounts: scoutCountsByCandidate.get(s.id) || null,
            naukriFlag: naukriFlagByCandidate.get(s.id) || null,
            globalStatus: globalStatusByCandidate.get(s.id) || null,
            globalSummary: globalSummaryByCandidate.get(s.id) || { total: 0, applied: 0, topScore: 0 },
        }));
        const instituteData = instRes.data
            ? {
                ...instRes.data,
                candidates_created_count: students.length,
            }
            : instRes.data;
        if (instRes.data && Number(instRes.data.candidates_created_count) !== students.length) {
            supabase
                .from('institutes')
                .update({ candidates_created_count: students.length })
                .eq('id', instituteId)
                .then(() => { });
        }
        return res.json({
            institute: instituteData,
            students: enrichedStudents,
            applications,
        });
    });
    router.post('/students', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        try {
            const institute = await (0, shared_core_1.assertInstituteCanCreateCandidate)(supabase, instituteId);
            const body = (req.body || {});
            const fullName = body.lockedFullName?.trim() || '';
            if (fullName.length < 2 || !/^[a-zA-Z.\s'-]+$/.test(fullName)) {
                return res.status(400).json({ error: 'Student Full Name must be at least 2 letters (no numbers/symbols)' });
            }
            const email = body.email?.trim().toLowerCase() || '';
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ error: 'A valid Student Email is required' });
            }
            const { data: dupStudent } = await supabase
                .from('candidates')
                .select('id')
                .eq('institute_id', instituteId)
                .eq('email', email)
                .limit(1);
            if (dupStudent && dupStudent.length > 0) {
                return res.status(409).json({ error: `A student with email ${email} is already enrolled` });
            }
            const targetRoles = Array.isArray(body.targetRoles)
                ? body.targetRoles.map((r) => String(r).trim()).filter((r) => r.length >= 2)
                : [];
            if (!targetRoles.length) {
                return res.status(400).json({ error: 'At least one Target Job Role is required' });
            }
            const approvedKeywords = Array.isArray(body.approvedKeywords)
                ? body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean)
                : [];
            if (approvedKeywords.length < 2) {
                return res.status(400).json({ error: 'At least two Verified Skills / Keywords are required' });
            }
            const targetRegions = Array.isArray(body.targetRegions)
                ? body.targetRegions.map((r) => String(r).trim()).filter(Boolean)
                : [];
            if (!targetRegions.length) {
                return res.status(400).json({ error: 'Select at least one City / Target Region' });
            }
            const allowedSet = new Set(institute.granted_modules || []);
            const requestedMods = Array.isArray(body.grantedModules)
                ? body.grantedModules.filter((m) => allowedSet.has(m))
                : [];
            if (!requestedMods.length) {
                return res.status(400).json({ error: 'Select at least one granted Job Portal' });
            }
            if (requestedMods.includes('naukri') && (!body.naukriPassword || body.naukriPassword.length < 6)) {
                return res.status(400).json({ error: 'Naukri Password (min 6 characters) is required when NaukriGhost is selected' });
            }
            if (requestedMods.includes('indeed') && (!body.indeedPassword || body.indeedPassword.length < 6)) {
                return res.status(400).json({ error: 'Indeed Password (min 6 characters) is required when IndeedGhost is selected' });
            }
            const vaultPayload = {};
            if (body.naukriPassword)
                vaultPayload.naukri = body.naukriPassword;
            if (body.indeedPassword)
                vaultPayload.indeed = body.indeedPassword;
            const encryptedPassword = Object.keys(vaultPayload).length
                ? await (0, shared_core_1.encryptVaultText)(supabase, JSON.stringify(vaultPayload), env.DB_ENCRYPTION_SECRET)
                : null;
            const { data: student, error } = await supabase
                .from('candidates')
                .insert({
                tenant_type: 'INSTITUTE',
                institute_id: instituteId,
                locked_full_name: fullName,
                email,
                phone: body.phone || null,
                current_location: body.currentLocation || targetRegions[0],
                work_status: body.workStatus === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED',
                total_experience_years: Number(body.totalExperienceYears) || 0,
                current_ctc: body.currentCtc?.trim() || null,
                expected_ctc: body.expectedCtc?.trim() || null,
                notice_period: body.noticePeriod?.trim() || null,
                granted_modules: requestedMods,
                target_regions: targetRegions,
                target_roles: targetRoles,
                approved_keywords: approvedKeywords,
                daily_apply_cap: institute.daily_apply_cap_per_candidate,
                encrypted_password: encryptedPassword,
                status: 'ACTIVE',
            })
                .select('*')
                .single();
            if (error || !student)
                throw new Error(error?.message || 'Failed to create student');
            // Increment permanent candidate slot counter
            await supabase
                .from('institutes')
                .update({ candidates_created_count: institute.candidates_created_count + 1 })
                .eq('id', instituteId);
            return res.status(201).json({ student });
        }
        catch (err) {
            return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    router.patch('/students/:id', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data: existing, error: fetchErr } = await supabase
            .from('candidates')
            .select('id, institute_id, email, phone, current_location, target_roles, approved_keywords')
            .eq('id', req.params.id)
            .single();
        if (fetchErr || !existing)
            return res.status(404).json({ error: 'Candidate not found' });
        if (existing.institute_id !== instituteId)
            return res.status(403).json({ error: 'Forbidden' });
        const body = (req.body || {});
        const patch = {};
        if (typeof body.email === 'string' && body.email.trim())
            patch.email = body.email.trim().toLowerCase();
        if (typeof body.phone === 'string')
            patch.phone = body.phone.trim() || null;
        if (typeof body.currentLocation === 'string' && body.currentLocation.trim())
            patch.current_location = body.currentLocation.trim();
        if (Array.isArray(body.targetRoles) && body.targetRoles.length) {
            patch.target_roles = body.targetRoles.map((r) => String(r).trim()).filter(Boolean);
        }
        if (Array.isArray(body.approvedKeywords) && body.approvedKeywords.length) {
            patch.approved_keywords = body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean);
        }
        const { data: student, error: updErr } = await supabase
            .from('candidates')
            .update(patch)
            .eq('id', req.params.id)
            .select('*')
            .single();
        if (updErr)
            return res.status(400).json({ error: updErr.message });
        return res.json({ ok: true, student });
    });
    router.get('/students/:id/scout-counts', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data: candidate } = await supabase
            .from('candidates')
            .select('id, institute_id')
            .eq('id', req.params.id)
            .single();
        if (!candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        const raw = await redis.get(`autoshortlist:scout_counts:${candidate.id}`);
        return res.json({ scoutCounts: raw ? JSON.parse(raw) : null });
    });
    router.post('/students/:id/scout-counts', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data: candidate, error: candErr } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name, current_location, target_roles, approved_keywords')
            .eq('id', req.params.id)
            .single();
        if (candErr || !candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        const seenKw = new Set();
        const keywords = [];
        for (const raw of [...(candidate.target_roles || []), ...(candidate.approved_keywords || [])]) {
            const clean = String(raw || '').trim();
            const low = clean.toLowerCase();
            if (!clean || seenKw.has(low))
                continue;
            seenKw.add(low);
            keywords.push(clean);
            if (keywords.length >= 20)
                break;
        }
        if (!keywords.length) {
            return res.status(400).json({ error: 'Add at least one target role or keyword before scouting counts' });
        }
        const initial = {
            status: 'RUNNING',
            location: candidate.current_location || 'India',
            totalKeywords: keywords.length,
            completedKeywords: 0,
            totalAcrossKeywords: 0,
            counts: [],
            updatedAt: new Date().toISOString(),
        };
        await redis.set(`autoshortlist:scout_counts:${candidate.id}`, JSON.stringify(initial), 'EX', 86400);
        const job = await queues.naukri.add('scout-counts', {
            candidateId: candidate.id,
            keywords,
            location: candidate.current_location || 'India',
        }, {
            jobId: `scout_counts_${candidate.id}_${Date.now()}`,
            priority: 1,
            removeOnComplete: { count: 50 },
            removeOnFail: { count: 50 },
        });
        return res.status(202).json({ ok: true, jobId: job.id, scoutCounts: initial });
    });
    router.get('/invites', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const tokens = await redis.lrange(`${invite_routes_1.INVITE_LIST_PREFIX}${instituteId}`, 0, 29);
        const invites = [];
        for (const token of tokens) {
            const raw = await redis.get(`${invite_routes_1.INVITE_KEY_PREFIX}${token}`);
            if (raw)
                invites.push(JSON.parse(raw));
        }
        return res.json({ invites });
    });
    router.post('/invites', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        try {
            const institute = await (0, shared_core_1.assertInstituteCanCreateCandidate)(supabase, instituteId);
            const instMods = (institute.granted_modules || []).filter((m) => m === 'naukri' || m === 'indeed');
            const body = (req.body || {});
            const requested = Array.isArray(body.grantedModules)
                ? body.grantedModules.filter((m) => instMods.includes(m))
                : instMods;
            const grantedModules = requested.length ? requested : instMods.length ? instMods : ['naukri', 'indeed'];
            const token = crypto_1.default.randomBytes(18).toString('hex');
            const invite = {
                token,
                instituteId,
                instituteName: institute.name,
                grantedModules,
                label: String(body.label || '').trim(),
                createdBy: req.user?.email || 'institute-admin',
                createdAt: new Date().toISOString(),
                used: false,
                candidateId: null,
            };
            await redis.set(`${invite_routes_1.INVITE_KEY_PREFIX}${token}`, JSON.stringify(invite), 'EX', 604800);
            await redis.lpush(`${invite_routes_1.INVITE_LIST_PREFIX}${instituteId}`, token);
            await redis.ltrim(`${invite_routes_1.INVITE_LIST_PREFIX}${instituteId}`, 0, 29);
            return res.status(201).json({ ok: true, invite, invitePath: `/invite/${token}` });
        }
        catch (err) {
            return res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot create invite' });
        }
    });
    router.post('/students/:id/auto-apply', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const mod = String((req.body || {}).module || req.query.module || '').toLowerCase();
        if (mod !== 'naukri' && mod !== 'indeed') {
            return res.status(400).json({ error: 'module must be naukri or indeed' });
        }
        const [{ data: inst }, { data: candidate, error: candErr }] = await Promise.all([
            supabase.from('institutes').select('id, name, status, tokens_used, token_limit, granted_modules').eq('id', instituteId).single(),
            supabase
                .from('candidates')
                .select('id, institute_id, locked_full_name, granted_modules, naukri_status, indeed_status, auto_apply_paused')
                .eq('id', req.params.id)
                .single(),
        ]);
        if (candErr || !candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        if (!inst || inst.status !== 'ACTIVE') {
            return res.status(403).json({ error: 'Institute account is not active' });
        }
        if (Number(inst.tokens_used) >= Number(inst.token_limit)) {
            return res.status(402).json({ error: 'Institute AI token limit reached. Request a recharge.' });
        }
        if (candidate.auto_apply_paused) {
            return res.status(400).json({ error: 'Auto-apply is paused for this candidate' });
        }
        const candHasMod = (candidate.granted_modules || []).includes(mod);
        const instHasMod = (inst.granted_modules || []).includes(mod);
        if (!candHasMod && !instHasMod) {
            return res.status(403).json({ error: `${mod} module is not granted for this candidate` });
        }
        const portalStatus = mod === 'naukri' ? candidate.naukri_status : candidate.indeed_status;
        if (portalStatus !== 'ACTIVE') {
            return res.status(400).json({
                error: `${mod === 'naukri' ? 'Naukri' : 'Indeed'} is ${portalStatus || 'NOT_CONNECTED'}. Complete Setup ${mod === 'naukri' ? 'Naukri' : 'Indeed'} first.`,
            });
        }
        if (mod === 'naukri') {
            const flagRaw = await redis.get(`autoshortlist:naukri-flag:${candidate.id}`).catch(() => null);
            if (flagRaw) {
                try {
                    const parsed = JSON.parse(flagRaw);
                    const resumeAtMs = typeof parsed?.resumeAtMs === 'number'
                        ? parsed.resumeAtMs
                        : (parsed?.code === 'DAILY_LIMIT' && parsed?.detectedAt ? new Date(parsed.detectedAt).getTime() + 2 * 60 * 60 * 1000 : 0);
                    const expired = parsed?.code === 'DAILY_LIMIT' && resumeAtMs > 0 && Date.now() > resumeAtMs + 2 * 60 * 1000;
                    if (expired) {
                        await redis.del(`autoshortlist:naukri-flag:${candidate.id}`).catch(() => { });
                    }
                    else if (parsed && parsed.code === 'DAILY_LIMIT') {
                        return res.status(429).json({
                            error: `Naukri daily quota reached.${parsed.resumeAtIst ? ` Auto-resumes at ${parsed.resumeAtIst} from the next job.` : ''}`,
                        });
                    }
                }
                catch { }
            }
        }
        const targetQueue = mod === 'naukri' ? queues.naukri : queues.indeed;
        await redis.del(`autoshortlist:stop:${candidate.id}:${mod}`).catch(() => { });
        const runRef = `manual_${candidate.id}_${mod}_${Date.now()}`;
        await upsertRunLog(candidate.id, mod, runRef, {
            status: 'QUEUED',
            started_at: new Date().toISOString(),
            current_step: 'Queued by institute dashboard.',
            error_message: null,
            error_stack: null,
            scout_stats: {},
            steps: [{ at: new Date().toISOString(), status: 'QUEUED', step: 'Queued by institute dashboard.' }],
            meta: { source: 'institute_dashboard', candidateName: candidate.locked_full_name },
        });
        const job = await targetQueue.add('apply-run', {
            candidateId: candidate.id,
            candidateName: candidate.locked_full_name,
            tenantType: 'INSTITUTE',
            instituteId,
            instituteName: inst.name,
            module: mod,
            runRef,
        }, {
            jobId: runRef,
            removeOnComplete: { count: 200 },
            removeOnFail: { count: 200 },
        });
        return res.json({ ok: true, jobId: job.id, runRef, module: mod, state: 'QUEUED' });
    });
    // MOAT Global Search Module Endpoints
    router.post('/students/:id/global-search/start', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        if (!queues.global)
            return res.status(503).json({ error: 'Global search worker queue is unavailable' });
        const { data: candidate, error: candErr } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name')
            .eq('id', req.params.id)
            .single();
        if (candErr || !candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        await redis.del(`autoshortlist:stop:${candidate.id}:global`).catch(() => { });
        await redis.set(`autoshortlist:global-status:${candidate.id}`, JSON.stringify({ state: 'RUNNING', message: 'Queued for live multi-source AI global discovery...', updatedAt: new Date().toISOString() }), 'EX', 7 * 86400).catch(() => { });
        const job = await queues.global.add('global-search', { candidateId: candidate.id, candidateName: candidate.locked_full_name, instituteId }, { removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } });
        return res.json({ ok: true, jobId: job.id, state: 'RUNNING' });
    });
    router.post('/students/:id/global-search/stop', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data: candidate } = await supabase
            .from('candidates')
            .select('id, institute_id')
            .eq('id', req.params.id)
            .single();
        if (!candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        await redis.set(`autoshortlist:stop:${candidate.id}:global`, '1', 'EX', 3600).catch(() => { });
        await redis.set(`autoshortlist:global-status:${candidate.id}`, JSON.stringify({ state: 'COMPLETED', message: 'Stopped by user.', updatedAt: new Date().toISOString() }), 'EX', 7 * 86400).catch(() => { });
        return res.json({ ok: true, stopped: true });
    });
    router.get('/students/:id/global-matches', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data: candidate } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name, target_regions, approved_keywords')
            .eq('id', req.params.id)
            .single();
        if (!candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        const [mRaw, sRaw] = await Promise.all([
            redis.get(`autoshortlist:global-matches:${candidate.id}`).catch(() => null),
            redis.get(`autoshortlist:global-status:${candidate.id}`).catch(() => null),
        ]);
        let matches = [];
        let status = null;
        try {
            if (mRaw)
                matches = JSON.parse(mRaw);
        }
        catch { }
        try {
            if (sRaw)
                status = JSON.parse(sRaw);
        }
        catch { }
        return res.json({ candidate, matches, status });
    });
    router.post('/students/:id/global-matches/:jobId/mark-applied', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const { data: candidate } = await supabase
            .from('candidates')
            .select('id, institute_id')
            .eq('id', req.params.id)
            .single();
        if (!candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        const jobId = decodeURIComponent(String(req.params.jobId || ''));
        const mKey = `autoshortlist:global-matches:${candidate.id}`;
        const mRaw = await redis.get(mKey).catch(() => null);
        let updated = false;
        if (mRaw) {
            try {
                const list = JSON.parse(mRaw);
                if (Array.isArray(list)) {
                    for (const item of list) {
                        if (item && (item.id === jobId || item.externalJobId === jobId)) {
                            item.status = 'APPLIED';
                            item.appliedAt = new Date().toISOString();
                            updated = true;
                        }
                    }
                    if (updated)
                        await redis.set(mKey, JSON.stringify(list), 'EX', 14 * 86400);
                }
            }
            catch { }
        }
        await supabase
            .from('applied_jobs')
            .update({ status: 'APPLIED', applied_at: new Date().toISOString() })
            .eq('candidate_id', candidate.id)
            .eq('module', 'global')
            .eq('external_job_id', jobId)
            .then(() => { }, () => { });
        return res.json({ ok: true, updated });
    });
    router.post('/students/:id/auto-apply/stop', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const mod = String((req.body || {}).module || req.query.module || 'naukri').toLowerCase();
        if (mod !== 'naukri' && mod !== 'indeed') {
            return res.status(400).json({ error: 'module must be naukri or indeed' });
        }
        const { data: candidate, error: candErr } = await supabase
            .from('candidates')
            .select('id, institute_id')
            .eq('id', req.params.id)
            .single();
        if (candErr || !candidate || candidate.institute_id !== instituteId) {
            return res.status(404).json({ error: 'Candidate not found in your institute' });
        }
        await redis.set(`autoshortlist:stop:${candidate.id}:${mod}`, '1', 'EX', 86400).catch(() => { });
        const targetQueue = mod === 'naukri' ? queues.naukri : queues.indeed;
        let removedQueued = 0;
        try {
            const pending = await targetQueue.getJobs(['waiting', 'delayed'], 0, 50);
            for (const j of pending) {
                if (!j || j.name !== 'apply-run')
                    continue;
                if (String(j.data?.candidateId || '') === candidate.id) {
                    await j.remove().catch(() => { });
                    removedQueued += 1;
                }
            }
        }
        catch { /* ignore */ }
        return res.json({ ok: true, stopped: true, module: mod, removedQueued });
    });
    router.post('/students/:id/seed-session', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const job = await queues.naukri.add('session-seed', { candidateId: req.params.id, instituteId });
        return res.json({ ok: true, jobId: job.id });
    });
    router.post('/request-recharge', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const requestedTokens = Number((req.body || {}).requestedTokens || 500000);
        if (!Number.isFinite(requestedTokens) || requestedTokens <= 0) {
            return res.status(400).json({ error: 'requestedTokens must be a positive number' });
        }
        const { data: inst } = await supabase.from('institutes').select('name').eq('id', instituteId).single();
        const raw = await redis.get(RECHARGE_REQUESTS_KEY);
        const list = raw ? JSON.parse(raw) : [];
        const entry = {
            id: crypto_1.default.randomUUID(),
            tenantType: 'INSTITUTE',
            instituteId,
            tenantName: inst?.name || 'Institute',
            requesterEmail: req.user?.email || '',
            requestedTokens: Math.floor(requestedTokens),
            note: String((req.body || {}).note || '').trim(),
            status: 'PENDING',
            createdAt: new Date().toISOString(),
        };
        list.unshift(entry);
        await redis.set(RECHARGE_REQUESTS_KEY, JSON.stringify(list.slice(0, 100)));
        return res.status(201).json({ ok: true, request: entry });
    });
    router.post('/request-seat-topup', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const requestedSeats = Number((req.body || {}).requestedSeats || 25);
        if (!Number.isFinite(requestedSeats) || requestedSeats <= 0 || requestedSeats > 500) {
            return res.status(400).json({ error: 'requestedSeats must be between 1 and 500' });
        }
        const { data: inst } = await supabase
            .from('institutes')
            .select('name, max_candidates')
            .eq('id', instituteId)
            .single();
        const raw = await redis.get(SEAT_TOPUP_REQUESTS_KEY);
        const list = raw ? JSON.parse(raw) : [];
        const entry = {
            id: crypto_1.default.randomUUID(),
            instituteId,
            tenantName: inst?.name || 'Institute',
            requesterEmail: req.user?.email || '',
            currentMaxCandidates: inst?.max_candidates ?? 0,
            requestedSeats: Math.floor(requestedSeats),
            note: String((req.body || {}).note || '').trim(),
            status: 'PENDING',
            createdAt: new Date().toISOString(),
        };
        list.unshift(entry);
        await redis.set(SEAT_TOPUP_REQUESTS_KEY, JSON.stringify(list.slice(0, 100)));
        return res.status(201).json({ ok: true, request: entry });
    });
    async function loadRunSnapshot(jobId, candidateId, module) {
        const q = module === 'naukri' ? queues.naukri : queues.indeed;
        const job = await bullmq_1.Job.fromId(q, jobId);
        if (!job) {
            return {
                status: 'NOT_FOUND',
                processed: 0,
                total: 0,
                currentStep: 'Run not found (it may have expired).',
                recentJobs: [],
            };
        }
        const jobCandidateId = String(job.data?.candidateId || '');
        if (jobCandidateId && jobCandidateId !== candidateId) {
            return { status: 'FORBIDDEN', processed: 0, total: 0, currentStep: 'Forbidden', recentJobs: [] };
        }
        const state = await job.getState();
        const progress = (job.progress && typeof job.progress === 'object' ? job.progress : {});
        const recentJobs = Array.isArray(progress.recentJobs) ? progress.recentJobs : [];
        const status = state === 'active' ? 'RUNNING' : state === 'waiting' || state === 'delayed' ? 'QUEUED' : state === 'completed' ? 'COMPLETED' : state === 'failed' ? 'FAILED' : String(state).toUpperCase();
        const currentStep = typeof progress.currentStep === 'string'
            ? progress.currentStep
            : status === 'QUEUED'
                ? 'Queued...'
                : status === 'COMPLETED'
                    ? 'Completed.'
                    : status === 'FAILED'
                        ? (job.failedReason || 'Failed.')
                        : 'Running...';
        return {
            status,
            processed: Number(progress.processed || 0),
            total: Number(progress.total || 0),
            currentStep,
            recentJobs: recentJobs.slice(0, 5),
            jobId: String(job.id || jobId),
            finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
            failReason: job.failedReason || null,
        };
    }
    async function upsertRunLog(candidateId, module, runRef, patch) {
        const row = {
            candidate_id: candidateId,
            module,
            run_ref: runRef,
            ...patch,
        };
        const { error } = await supabase
            .from('candidate_run_logs')
            .upsert(row, { onConflict: 'candidate_id,module,run_ref' });
        if (error) {
            // Table may not exist yet in older envs; don't break run endpoints.
            console.warn('[run-logs] upsert failed:', error.message);
        }
    }
    async function persistRunSnapshot(candidateId, module, runRef) {
        const snap = await loadRunSnapshot(runRef, candidateId, module);
        if (snap.status === 'FORBIDDEN')
            return snap;
        const patch = {
            status: snap.status,
            current_step: snap.currentStep,
            error_message: snap.failReason || null,
            updated_at: new Date().toISOString(),
        };
        if (snap.status === 'COMPLETED' || snap.status === 'FAILED')
            patch.finished_at = snap.finishedAt || new Date().toISOString();
        // Merge step snapshot into steps/meta via lightweight fetch+update pattern.
        const { data: existing } = await supabase
            .from('candidate_run_logs')
            .select('steps,started_at')
            .eq('candidate_id', candidateId)
            .eq('module', module)
            .eq('run_ref', runRef)
            .maybeSingle();
        const steps = Array.isArray(existing?.steps) ? existing.steps : [];
        const last = steps[steps.length - 1];
        const stepEntry = { at: new Date().toISOString(), status: snap.status, step: snap.currentStep, processed: snap.processed, total: snap.total };
        if (!last || last.status !== snap.status || last.step !== snap.currentStep || last.processed !== snap.processed || last.total !== snap.total) {
            steps.push(stepEntry);
            if (steps.length > 200)
                steps.splice(0, steps.length - 200);
        }
        patch.steps = steps;
        if (!existing?.started_at)
            patch.started_at = new Date().toISOString();
        patch.meta = { lastSnapshot: snap };
        await upsertRunLog(candidateId, module, runRef, patch);
        return snap;
    }
    async function assertCandidateOwned(instituteId, candidateId) {
        const { data } = await supabase.from('candidates').select('id').eq('id', candidateId).eq('institute_id', instituteId).single();
        return Boolean(data?.id);
    }
    router.get('/runs/:ref/status', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const candidateId = String(req.query.candidateId || '');
        const module = String(req.query.module || 'naukri');
        const ref = String(req.params.ref || '');
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        if (!['naukri', 'indeed'].includes(module))
            return res.status(400).json({ error: 'Invalid module' });
        if (!(await assertCandidateOwned(instituteId, candidateId)))
            return res.status(404).json({ error: 'Candidate not found' });
        const snap = await persistRunSnapshot(candidateId, module, ref);
        if (snap.status === 'FORBIDDEN')
            return res.status(403).json({ error: 'Forbidden' });
        return res.json(snap);
    });
    router.get('/runs/:ref/stream', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const candidateId = String(req.query.candidateId || '');
        const module = String(req.query.module || 'naukri');
        const ref = String(req.params.ref || '');
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        if (!['naukri', 'indeed'].includes(module))
            return res.status(400).json({ error: 'Invalid module' });
        if (!(await assertCandidateOwned(instituteId, candidateId)))
            return res.status(404).json({ error: 'Candidate not found' });
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
        let closed = false;
        req.on('close', () => { closed = true; });
        const send = async () => {
            if (closed)
                return;
            const snap = await persistRunSnapshot(candidateId, module, ref);
            if (snap.status === 'FORBIDDEN') {
                res.write(`event: error\ndata: ${JSON.stringify({ error: 'Forbidden' })}\n\n`);
                res.end();
                closed = true;
                return;
            }
            res.write(`data: ${JSON.stringify(snap)}\n\n`);
            if (['COMPLETED', 'FAILED', 'NOT_FOUND'].includes(snap.status)) {
                res.end();
                closed = true;
            }
        };
        await send();
        const timer = setInterval(async () => {
            if (closed) {
                clearInterval(timer);
                return;
            }
            try {
                await send();
            }
            catch { /* ignore */ }
            if (closed)
                clearInterval(timer);
        }, 2000);
    });
    function normalizeRoleInput(raw) {
        return String(raw || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((s) => s.replace(/\s+/g, ' '));
    }
    function normalizeKeyword(k) {
        return String(k || '').trim().replace(/\s+/g, ' ');
    }
    function dedupeCaseInsensitive(items, cap = 25) {
        const out = [];
        const seen = new Set();
        for (const item of items) {
            const v = normalizeKeyword(item);
            if (!v)
                continue;
            const key = v.toLowerCase();
            if (seen.has(key))
                continue;
            seen.add(key);
            out.push(v);
            if (out.length >= cap)
                break;
        }
        return out;
    }
    function stripHtmlToTextLite(html) {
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
    function isNavbarBoilerplate(text) {
        const t = String(text || '');
        if (t.length < 250)
            return true;
        return /Jobs\s*\d*\s*Companies\s*Services|Search jobs here|Resume score checker|Naukri 360/i.test(t);
    }
    function roleRequestsStack(roleInput, patterns) {
        const hay = roleInput.toLowerCase();
        return patterns.some((p) => p.test(hay));
    }
    function filterCompetingKeywords(roleInput, keywords) {
        const allowsReactNative = roleRequestsStack(roleInput, [/\breact\s*native\b/, /\brn\b/]);
        const allowsAngular = roleRequestsStack(roleInput, [/\bangular\b/]);
        const allowsVue = roleRequestsStack(roleInput, [/\bvue\b/]);
        const allowsJava = roleRequestsStack(roleInput, [/\bjava\b/, /\bspring\b/]);
        const allowsPython = roleRequestsStack(roleInput, [/\bpython\b/, /\bdjango\b/, /\bflask\b/]);
        const allowsPhp = roleRequestsStack(roleInput, [/\bphp\b/, /\blaravel\b/]);
        const allowsDotnet = roleRequestsStack(roleInput, [/\b\.net\b/, /\bdotnet\b/, /\bc#\b/, /\basp\.net\b/]);
        const allowsNode = roleRequestsStack(roleInput, [/\bnode\b/, /\bnode\.js\b/, /\bmern\b/, /\bfull\s*stack\b/, /\bfullstack\b/, /\bbackend\b/]);
        const allowsMobileNative = roleRequestsStack(roleInput, [/\bandroid\b/, /\bios\b/, /\bflutter\b/, /\bmobile\b/, /\breact\s*native\b/]);
        const allowsBlockchain = roleRequestsStack(roleInput, [/\bblockchain\b/, /\bweb3\b/]);
        const blocked = [
            { re: /\breact\s*native\b/i, allowed: allowsReactNative },
            { re: /\bangular(?:js)?\b/i, allowed: allowsAngular },
            { re: /\bvue(?:\.js|js)?\b/i, allowed: allowsVue },
            { re: /\bjava\b|\bspring\b|\bspring\s*boot\b/i, allowed: allowsJava },
            { re: /\bpython\b|\bdjango\b|\bflask\b/i, allowed: allowsPython },
            { re: /\bphp\b|\blaravel\b/i, allowed: allowsPhp },
            { re: /\b\.net\b|\bdotnet\b|\bc#\b|\basp\.net\b/i, allowed: allowsDotnet },
            { re: /\bnode\.?js\b|\bexpress\.?js\b/i, allowed: allowsNode },
            { re: /\bflutter\b|\bandroid\b|\bios\b|\bswift\b|\bkotlin\b/i, allowed: allowsMobileNative },
            { re: /\bsolidity\b|\bweb3\b|\bblockchain\b/i, allowed: allowsBlockchain },
        ];
        return keywords.filter((kw) => {
            const k = String(kw || '').trim();
            if (!k)
                return false;
            for (const rule of blocked) {
                if (!rule.allowed && rule.re.test(k))
                    return false;
            }
            return true;
        });
    }
    function expandTargetRoles(roleInput, roles) {
        const normalized = roles.length ? roles : normalizeRoleInput(roleInput);
        if (normalized.length !== 1)
            return dedupeCaseInsensitive(normalized, 10);
        const r = normalized[0];
        const low = r.toLowerCase();
        const out = [r];
        if (/\breact\b/.test(low) && !/native/.test(low)) {
            out.push('React.js Developer', 'Frontend Developer', 'ReactJS Developer');
        }
        else if (/\bangular\b/.test(low)) {
            out.push('AngularJS Developer', 'Frontend Developer');
        }
        else if (/\bvue\b/.test(low)) {
            out.push('Vue.js Developer', 'Frontend Developer');
        }
        else if (/\bfrontend\b/.test(low) || /\bfront end\b/.test(low)) {
            out.push('UI Developer', 'Web Developer');
        }
        else if (/\bfull\s*stack\b/.test(low) || /\bfullstack\b/.test(low)) {
            out.push('Software Developer', 'Web Developer');
        }
        // Keep original first; dedupe
        return dedupeCaseInsensitive(out, 8);
    }
    async function generateKeywordsWithGroq(roleInput, cvContext) {
        const apiKey = process.env.GROQ_API_KEY || env.GROQ_API_KEY;
        if (!apiKey)
            throw new Error('GROQ_API_KEY is not configured');
        const model = process.env.GROQ_MODEL || env.GROQ_MODEL || 'llama-3.1-8b-instant';
        const requestedRoles = normalizeRoleInput(roleInput);
        const roleLine = requestedRoles.join(', ');
        const system = [
            'You generate Naukri job-search keywords for a candidate.',
            'Return ONLY a valid JSON object matching {"target_roles": string[], "approved_keywords": string[]}. No markdown, no explanation.',
            'approved_keywords must be 12-22 crisp, Naukri-relevant technical skills/tools/frameworks/libraries covering ALL roles and technologies explicitly listed in roleInput.',
            'HARD GUARDRAIL: NEVER invent unrelated backend/mobile stacks that are NOT mentioned in roleInput, but ALWAYS include skills for every stack/framework the user explicitly typed in roleInput.',
            'Do not include generic soft skills, locations, years, or company names.',
            'Prefer concrete keywords (e.g. React.js, Angular, RxJS, JavaScript, TypeScript, HTML5, CSS3, Redux, REST APIs, Git, Jest).',
        ].join(' ');
        const user = [
            `roleInput: ${roleLine}`,
            cvContext ? `candidateCvContext (optional, use only if relevant to requested role): ${cvContext.slice(0, 1800)}` : 'candidateCvContext: (none)',
            'Output valid JSON: {"target_roles":["..."],"approved_keywords":["..."]}',
        ].join('\n');
        const callGroq = async (useJsonMode) => {
            const payload = {
                model,
                temperature: 0.2,
                max_tokens: 1024,
                messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: user },
                ],
            };
            if (useJsonMode)
                payload.response_format = { type: 'json_object' };
            return fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify(payload),
            });
        };
        let resp = await callGroq(true);
        if (!resp.ok && resp.status === 400) {
            const errBody = await resp.text().catch(() => '');
            if (/json_validate_failed|failed_generation/i.test(errBody)) {
                resp = await callGroq(false);
            }
            else {
                throw new Error(`Groq request failed (400): ${errBody.slice(0, 300)}`);
            }
        }
        if (!resp.ok) {
            const body = await resp.text().catch(() => '');
            throw new Error(`Groq request failed (${resp.status}): ${body.slice(0, 300)}`);
        }
        const data = await resp.json();
        const content = String(data?.choices?.[0]?.message?.content || '').trim();
        let parsed = {};
        try {
            parsed = JSON.parse(content);
        }
        catch {
            const m = content.match(/\{[\s\S]*\}/);
            parsed = m ? JSON.parse(m[0]) : {};
        }
        const targetRolesRaw = Array.isArray(parsed?.target_roles) ? parsed.target_roles : requestedRoles;
        const keywordsRaw = Array.isArray(parsed?.approved_keywords) ? parsed.approved_keywords : [];
        const target_roles = expandTargetRoles(roleInput, targetRolesRaw.map((x) => normalizeKeyword(String(x))).filter(Boolean));
        const approved_keywords = dedupeCaseInsensitive(filterCompetingKeywords(roleInput, keywordsRaw.map((x) => normalizeKeyword(String(x))).filter(Boolean)), 25);
        // Safety floor: if model returns too little, add deterministic role-based seeds.
        if (approved_keywords.length < 8) {
            const seed = deterministicKeywordsForRole(roleInput);
            for (const k of seed) {
                if (approved_keywords.length >= 25)
                    break;
                if (!approved_keywords.some((x) => x.toLowerCase() === k.toLowerCase()))
                    approved_keywords.push(k);
            }
        }
        return { target_roles, approved_keywords: dedupeCaseInsensitive(filterCompetingKeywords(roleInput, approved_keywords), 25) };
    }
    function deterministicKeywordsForRole(roleInput) {
        const low = roleInput.toLowerCase();
        const out = [];
        const add = (...items) => { for (const i of items)
            out.push(i); };
        if (/\breact\b/.test(low) && !/native/.test(low)) {
            add('React.js', 'ReactJS', 'JavaScript', 'TypeScript', 'HTML5', 'CSS3', 'Redux', 'Redux Toolkit', 'Next.js', 'REST APIs', 'Hooks', 'Context API', 'Responsive Design', 'Git', 'Webpack', 'Jest');
            if (/\bfull\s*stack\b|\bmern\b|\bnode\b|\bbackend\b/.test(low))
                add('Node.js', 'Express.js', 'MongoDB');
        }
        else if (/\bangular\b/.test(low)) {
            add('Angular', 'TypeScript', 'RxJS', 'NgRx', 'Angular CLI', 'HTML5', 'CSS3', 'SCSS', 'REST APIs', 'JavaScript', 'Angular Material', 'Git', 'Unit Testing');
        }
        else if (/\bvue\b/.test(low)) {
            add('Vue.js', 'Vue 3', 'JavaScript', 'TypeScript', 'Vuex', 'Pinia', 'HTML5', 'CSS3', 'REST APIs', 'Vite', 'Git');
        }
        else if (/\bpython\b/.test(low)) {
            add('Python', 'Django', 'Flask', 'REST APIs', 'SQL', 'PostgreSQL', 'Git', 'Docker');
        }
        else if (/\bjava\b/.test(low)) {
            add('Java', 'Spring Boot', 'Spring', 'REST APIs', 'SQL', 'Hibernate', 'Microservices', 'Git');
        }
        else {
            // generic fallback: include tokens from role
            for (const part of roleInput.split(/[,/]/).map((s) => s.trim()).filter(Boolean))
                add(part);
            add('JavaScript', 'REST APIs', 'Git', 'SQL', 'Problem Solving');
        }
        return dedupeCaseInsensitive(filterCompetingKeywords(roleInput, out), 25);
    }
    router.post('/candidates/:id/ai-keywords', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const candidateId = String(req.params.id || '');
        const body = (req.body || {});
        const roleInput = String(body.roleInput || '').trim();
        if (!roleInput)
            return res.status(400).json({ error: 'roleInput is required' });
        const { data: candidate, error: cErr } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name, email, target_roles, approved_keywords, total_experience_years, base_cv_html')
            .eq('id', candidateId)
            .single();
        if (cErr || !candidate)
            return res.status(404).json({ error: 'Candidate not found' });
        if (candidate.institute_id !== instituteId)
            return res.status(403).json({ error: 'Forbidden' });
        try {
            let cvContext = '';
            if (body.includeCvContext === true) {
                const clean = stripHtmlToTextLite(String(candidate.base_cv_html || ''));
                if (clean && !isNavbarBoilerplate(clean))
                    cvContext = clean;
            }
            const generated = await generateKeywordsWithGroq(roleInput, cvContext);
            const replaceExisting = body.replaceExisting !== false; // default true
            const existingKeywords = Array.isArray(candidate.approved_keywords) ? candidate.approved_keywords : [];
            const mergedKeywords = replaceExisting
                ? generated.approved_keywords
                : dedupeCaseInsensitive([...existingKeywords, ...generated.approved_keywords], 25);
            const normalizedTargetRoles = generated.target_roles.length ? generated.target_roles : expandTargetRoles(roleInput, normalizeRoleInput(roleInput));
            const patch = {
                approved_keywords: mergedKeywords,
                target_roles: normalizedTargetRoles,
            };
            const { data: updated, error: uErr } = await supabase
                .from('candidates')
                .update(patch)
                .eq('id', candidateId)
                .select('id, locked_full_name, email, target_roles, approved_keywords')
                .single();
            if (uErr)
                throw new Error(uErr.message);
            return res.json({
                ok: true,
                candidateId,
                target_roles: updated?.target_roles || normalizedTargetRoles,
                approved_keywords: updated?.approved_keywords || mergedKeywords,
            });
        }
        catch (err) {
            return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate keywords' });
        }
    });
    router.patch('/candidates/:id/keywords', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const candidateId = String(req.params.id || '');
        const body = (req.body || {});
        const { data: candidate, error: cErr } = await supabase
            .from('candidates')
            .select('id, institute_id, target_roles, approved_keywords')
            .eq('id', candidateId)
            .single();
        if (cErr || !candidate)
            return res.status(404).json({ error: 'Candidate not found' });
        if (candidate.institute_id !== instituteId)
            return res.status(403).json({ error: 'Forbidden' });
        const patch = {};
        if (Array.isArray(body.target_roles)) {
            patch.target_roles = dedupeCaseInsensitive(body.target_roles.map((r) => normalizeKeyword(String(r))).filter(Boolean), 12);
        }
        if (Array.isArray(body.approved_keywords)) {
            // Manual edits: save exactly what admin kept (deduped/capped) to Supabase.
            patch.approved_keywords = dedupeCaseInsensitive(body.approved_keywords.map((k) => normalizeKeyword(String(k))).filter(Boolean), 25);
        }
        if (!Object.keys(patch).length)
            return res.status(400).json({ error: 'No keyword fields provided' });
        const { data: updated, error: uErr } = await supabase
            .from('candidates')
            .update(patch)
            .eq('id', candidateId)
            .select('id, locked_full_name, email, target_roles, approved_keywords')
            .single();
        if (uErr)
            return res.status(400).json({ error: uErr.message });
        return res.json({
            ok: true,
            candidateId,
            target_roles: updated?.target_roles || [],
            approved_keywords: updated?.approved_keywords || [],
        });
    });
    router.get('/candidates/:id/applied-jobs', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const candidateId = String(req.params.id || '');
        if (!(await assertCandidateOwned(instituteId, candidateId)))
            return res.status(404).json({ error: 'Candidate not found' });
        const page = Math.max(1, Number(req.query.page || 1) || 1);
        const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25) || 25));
        const from = (page - 1) * pageSize;
        const to = from + pageSize - 1;
        const { data, error, count } = await supabase
            .from('applied_jobs')
            .select('id,candidate_id,module,title,company,url,status,fit_score,applied_at,run_ref,location,ats_platform,confirmation_ref,pipeline_stage', { count: 'exact' })
            .eq('candidate_id', candidateId)
            .order('applied_at', { ascending: false })
            .range(from, to);
        if (error)
            return res.status(500).json({ error: error.message });
        return res.json({
            items: data || [],
            page,
            pageSize,
            total: count || 0,
            totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)),
        });
    });
    router.get('/applied-jobs/:id/artifacts', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const jobId = String(req.params.id || '').trim();
        if (!jobId)
            return res.status(400).json({ error: 'jobId required' });
        const { data: job, error: jErr } = await supabase
            .from('applied_jobs')
            .select('id,candidate_id,module,title,company,url,status,fit_score,applied_at,run_ref,location,ats_platform,confirmation_ref,pipeline_stage')
            .eq('id', jobId)
            .single();
        if (jErr || !job)
            return res.status(404).json({ error: 'Application not found' });
        if (!(await assertCandidateOwned(instituteId, String(job.candidate_id || '')))) {
            return res.status(404).json({ error: 'Application not found' });
        }
        const { data: artifact } = await supabase
            .from('application_artifacts')
            .select('*')
            .eq('applied_job_id', jobId)
            .maybeSingle();
        const sign = async (filePath) => {
            const p = String(filePath || '').trim();
            if (!p)
                return null;
            const { data, error } = await supabase.storage.from('application-artifacts').createSignedUrl(p, 60 * 30);
            if (error || !data?.signedUrl)
                return null;
            return data.signedUrl;
        };
        const cvStoragePath = artifact?.tailored_cv_storage_path || artifact?.tailored_cv_path || null;
        const screenshotStoragePath = artifact?.screenshot_storage_path || artifact?.pre_submit_screenshot_path || null;
        const signedUrls = {
            tailoredCvUrl: await sign(cvStoragePath),
            preSubmitScreenshotUrl: await sign(artifact?.pre_submit_screenshot_path || screenshotStoragePath),
            screenshotUrl: await sign(screenshotStoragePath),
            confirmationScreenshotUrl: await sign(artifact?.confirmation_screenshot_path),
        };
        return res.json({
            job,
            artifact: artifact || null,
            cvStoragePath,
            screenshotStoragePath,
            signedUrls,
        });
    });
    router.patch('/applications/:jobId/stage', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const jobId = String(req.params.jobId || '').trim();
        const body = (req.body || {});
        if (!jobId)
            return res.status(400).json({ error: 'jobId required' });
        const allowed = new Set(['APPLIED', 'NEEDS_LOGIN', 'RECRUITER_SCREEN', 'INTERVIEW', 'OFFER', 'REJECTED']);
        let nextStage = String(body.pipeline_stage || '').trim().toUpperCase();
        if (body.markSubmitted === true)
            nextStage = 'APPLIED';
        if (!allowed.has(nextStage))
            return res.status(400).json({ error: 'Invalid pipeline_stage' });
        const { data: job, error: jErr } = await supabase
            .from('applied_jobs')
            .select('id,candidate_id,status')
            .eq('id', jobId)
            .single();
        if (jErr || !job)
            return res.status(404).json({ error: 'Application not found' });
        if (!(await assertCandidateOwned(instituteId, String(job.candidate_id || '')))) {
            return res.status(404).json({ error: 'Application not found' });
        }
        const patch = { pipeline_stage: nextStage, updated_at: new Date().toISOString() };
        if (body.markSubmitted === true || nextStage === 'APPLIED')
            patch.status = 'APPLIED';
        const { data: updated, error: uErr } = await supabase
            .from('applied_jobs')
            .update(patch)
            .eq('id', jobId)
            .select('id,candidate_id,status,pipeline_stage,updated_at')
            .single();
        if (uErr)
            return res.status(400).json({ error: uErr.message });
        // Keep artifact status in sync when manually marked submitted.
        if (patch.status === 'APPLIED') {
            await supabase.from('application_artifacts').update({ status: 'APPLIED', updated_at: new Date().toISOString() }).eq('applied_job_id', jobId);
        }
        else {
            await supabase.from('application_artifacts').update({ updated_at: new Date().toISOString() }).eq('applied_job_id', jobId);
        }
        return res.json({ ok: true, job: updated });
    });
    router.get('/candidates/:id/run-logs', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const candidateId = String(req.params.id || '');
        if (!(await assertCandidateOwned(instituteId, candidateId)))
            return res.status(404).json({ error: 'Candidate not found' });
        const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30) || 30));
        const { data, error } = await supabase
            .from('candidate_run_logs')
            .select('id,candidate_id,module,run_ref,status,started_at,finished_at,current_step,error_message,error_stack,scout_stats,steps,meta,created_at,updated_at')
            .eq('candidate_id', candidateId)
            .order('created_at', { ascending: false })
            .limit(limit);
        // Backward-compatible fallback: synthesize run history from applied_jobs + queue snapshots when table is missing.
        if (error) {
            const msg = error.message || '';
            const missing = /relation .*candidate_run_logs.* does not exist|Could not find the table/i.test(msg);
            if (!missing)
                return res.status(500).json({ error: msg });
            const { data: jobs } = await supabase
                .from('applied_jobs')
                .select('run_ref,module,status,applied_at,fit_score,title,company')
                .eq('candidate_id', candidateId)
                .order('applied_at', { ascending: false })
                .limit(500);
            const byRef = new Map();
            for (const j of (jobs || [])) {
                const ref = String(j.run_ref || '').trim();
                if (!ref)
                    continue;
                const key = `${j.module}:${ref}`;
                const cur = byRef.get(key) || { candidate_id: candidateId, module: j.module, run_ref: ref, status: 'UNKNOWN', started_at: j.applied_at, finished_at: j.applied_at, current_step: null, error_message: null, error_stack: null, scout_stats: {}, steps: [], meta: { synthesized: true, counts: { APPLIED: 0, EXTERNAL_REDIRECT: 0, FAILED: 0 } } };
                cur.meta.counts[j.status] = (cur.meta.counts[j.status] || 0) + 1;
                if (!cur.started_at || new Date(j.applied_at) < new Date(cur.started_at))
                    cur.started_at = j.applied_at;
                if (!cur.finished_at || new Date(j.applied_at) > new Date(cur.finished_at))
                    cur.finished_at = j.applied_at;
                byRef.set(key, cur);
            }
            return res.json({ items: Array.from(byRef.values()).slice(0, limit), synthesized: true });
        }
        // Best-effort enrich running rows with live snapshot
        const items = await Promise.all((data || []).map(async (row) => {
            if (row.status === 'RUNNING' || row.status === 'QUEUED') {
                try {
                    const snap = await persistRunSnapshot(candidateId, row.module, row.run_ref);
                    return { ...row, status: snap.status || row.status, current_step: snap.currentStep || row.current_step, error_message: snap.failReason || row.error_message };
                }
                catch { }
            }
            return row;
        }));
        return res.json({ items });
    });
    return router;
}
//# sourceMappingURL=institute.routes.js.map