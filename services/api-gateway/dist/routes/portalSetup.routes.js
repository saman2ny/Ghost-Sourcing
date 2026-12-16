"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPortalSetupRoutes = createPortalSetupRoutes;
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const shared_core_1 = require("@autoshortlist/shared-core");
function createPortalSetupRoutes(env, supabase, redis, queues) {
    const router = (0, express_1.Router)();
    router.post('/:module/start', async (req, res) => {
        const mod = String(req.params.module || '').toLowerCase();
        if (mod !== 'naukri' && mod !== 'indeed') {
            return res.status(400).json({ error: 'module must be naukri or indeed' });
        }
        const body = (req.body || {});
        let candidateId = req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : body.candidateId;
        if (!candidateId && req.user?.role === 'INSTITUTE_ADMIN') {
            const instituteId = req.user.institute_id;
            if (!instituteId)
                return res.status(400).json({ error: 'No institute linked to user' });
            const portalEmail = (body.portalEmail || '').trim().toLowerCase();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(portalEmail)) {
                return res.status(400).json({ error: 'A valid Email ID is required' });
            }
            const derivedName = portalEmail.split('@')[0].replace(/[^a-zA-Z.\s'-]/g, ' ').trim();
            const fullName = body.lockedFullName?.trim() || (mod === 'indeed' ? (derivedName.length >= 2 ? derivedName : 'Indeed Candidate') : '');
            if (fullName.length < 2 || !/^[a-zA-Z.\s'-]+$/.test(fullName)) {
                return res.status(400).json({ error: 'Student Full Name must be at least 2 letters' });
            }
            try {
                const institute = await (0, shared_core_1.assertInstituteCanCreateCandidate)(supabase, instituteId);
                const targetRoles = Array.isArray(body.targetRoles) && body.targetRoles.length
                    ? body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
                    : ['Software Engineer'];
                const approvedKeywords = Array.isArray(body.approvedKeywords) && body.approvedKeywords.length
                    ? body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean)
                    : ['JavaScript', 'SQL'];
                const targetRegions = Array.isArray(body.targetRegions) && body.targetRegions.length
                    ? body.targetRegions.map((r) => String(r).trim()).filter(Boolean)
                    : institute.granted_regions || ['India'];
                const grantedModules = (institute.granted_modules || []).includes(mod)
                    ? institute.granted_modules
                    : [...(institute.granted_modules || []), mod];
                const { data: created, error: createErr } = await supabase
                    .from('candidates')
                    .insert({
                    tenant_type: 'INSTITUTE',
                    institute_id: instituteId,
                    locked_full_name: fullName,
                    email: portalEmail,
                    phone: body.phone?.trim() || null,
                    current_location: body.currentLocation?.trim() || targetRegions[0] || 'India',
                    work_status: body.workStatus === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED',
                    total_experience_years: Number(body.totalExperienceYears) || 0,
                    current_ctc: body.currentCtc?.trim() || null,
                    expected_ctc: body.expectedCtc?.trim() || null,
                    notice_period: body.noticePeriod?.trim() || null,
                    granted_modules: grantedModules,
                    target_regions: targetRegions,
                    target_roles: targetRoles,
                    approved_keywords: approvedKeywords,
                    daily_apply_cap: institute.daily_apply_cap_per_candidate,
                    status: 'ACTIVE',
                })
                    .select('id')
                    .single();
                if (createErr || !created) {
                    return res.status(400).json({ error: createErr?.message || 'Failed to enroll student' });
                }
                await supabase
                    .from('institutes')
                    .update({ candidates_created_count: institute.candidates_created_count + 1 })
                    .eq('id', instituteId);
                candidateId = created.id;
            }
            catch (err) {
                return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
            }
        }
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const mode = body.mode === 'CONNECT_EXISTING_ACCOUNT'
            ? 'CONNECT_EXISTING_ACCOUNT'
            : 'CREATE_NEW_ACCOUNT';
        const { data: candData, error: candErr } = await supabase
            .from('candidates')
            .select('*')
            .eq('id', candidateId)
            .single();
        if (candErr || !candData)
            return res.status(404).json({ error: 'Candidate not found' });
        const cand = candData;
        if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (req.user?.role === 'INDIVIDUAL_USER' && cand.id !== req.user.candidate_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (!(cand.granted_modules || []).includes(mod)) {
            if (req.user?.role === 'INSTITUTE_ADMIN' && req.user.institute_id) {
                const { data: inst } = await supabase
                    .from('institutes')
                    .select('granted_modules')
                    .eq('id', req.user.institute_id)
                    .single();
                const instMods = (inst?.granted_modules || []);
                if (!instMods.includes(mod)) {
                    return res.status(403).json({ error: `Module ${mod} is not granted for this institute` });
                }
                const nextMods = [...new Set([...(cand.granted_modules || []), mod])];
                await supabase.from('candidates').update({ granted_modules: nextMods }).eq('id', cand.id);
                cand.granted_modules = nextMods;
            }
            else {
                return res.status(403).json({ error: `Module ${mod} is not granted for this candidate` });
            }
        }
        const portalEmail = (body.portalEmail || cand.email || '').trim().toLowerCase();
        const portalPassword = String(body.portalPassword || '').trim();
        if (!portalEmail) {
            return res.status(400).json({ error: 'Valid portal email is required' });
        }
        if (mod === 'naukri' && (!portalPassword || portalPassword.length < 6)) {
            return res.status(400).json({ error: 'Valid Naukri password (min 6 chars) is required' });
        }
        const encryptedPortalPassword = portalPassword
            ? await (0, shared_core_1.encryptVaultText)(supabase, portalPassword, env.DB_ENCRYPTION_SECRET)
            : null;
        const patch = {};
        if (body.phone?.trim())
            patch.phone = body.phone.trim();
        if (body.workStatus === 'FRESHER' || body.workStatus === 'EXPERIENCED') {
            patch.work_status = body.workStatus;
        }
        if (body.totalExperienceYears !== undefined) {
            patch.total_experience_years = Number(body.totalExperienceYears) || 0;
        }
        if (body.currentCtc !== undefined)
            patch.current_ctc = body.currentCtc.trim() || null;
        if (body.expectedCtc !== undefined)
            patch.expected_ctc = body.expectedCtc.trim() || null;
        if (body.noticePeriod !== undefined)
            patch.notice_period = body.noticePeriod.trim() || null;
        if (mod === 'naukri') {
            patch.naukri_email = portalEmail;
            patch.encrypted_naukri_password = encryptedPortalPassword;
            patch.naukri_status = 'SETUP_IN_PROGRESS';
        }
        else {
            patch.indeed_email = portalEmail;
            patch.encrypted_indeed_password = encryptedPortalPassword;
            patch.indeed_status = 'SETUP_IN_PROGRESS';
        }
        const { error: updErr } = await supabase
            .from('candidates')
            .update(patch)
            .eq('id', candidateId);
        if (updErr)
            return res.status(500).json({ error: updErr.message });
        const sessionId = crypto_1.default.randomUUID();
        const sessionState = {
            sessionId,
            candidateId,
            module: mod,
            mode,
            status: 'SETUP_IN_PROGRESS',
            prompt: null,
            error: null,
            updatedAt: new Date().toISOString(),
        };
        await redis.set(`setup:session:${sessionId}`, JSON.stringify(sessionState), 'EX', 900);
        const targetQueue = mod === 'naukri' ? queues.naukri : queues.indeed;
        const jobName = mod === 'naukri' ? 'setup-naukri' : 'setup-indeed';
        await targetQueue.add(jobName, {
            sessionId,
            candidateId,
            module: mod,
            mode,
            portalEmail,
            portalPassword,
            desiredJobType: body.desiredJobType || ['Permanent'],
            desiredEmploymentType: body.desiredEmploymentType || ['Full time'],
            preferredShift: body.preferredShift || 'Day',
            companyName: body.companyName?.trim() || '',
            designation: body.designation?.trim() || '',
            degree: body.degree?.trim() || 'B.Tech/B.E.',
            university: body.university?.trim() || '',
            passingYear: body.passingYear?.trim() || '2022',
            projectTitle: body.projectTitle?.trim() || '',
            projectClient: body.projectClient?.trim() || '',
            projectStatus: body.projectStatus || 'Finished',
            projectFromYear: body.projectFromYear || '2024',
            projectFromMonth: body.projectFromMonth || 'Jan',
            projectDetails: body.projectDetails?.trim() || '',
            profileSummary: body.profileSummary?.trim() || '',
            itSkillName: body.itSkillName?.trim() || '',
            itSkillExpYears: body.itSkillExpYears?.trim() || '',
            gender: body.gender?.trim() || '',
            dob: body.dob?.trim() || '',
            languages: body.languages?.trim() || '',
            currentIndustry: body.currentIndustry?.trim() || 'IT Services & Consulting',
            department: body.department?.trim() || 'Engineering - Software & QA',
            roleCategory: body.roleCategory?.trim() || 'Software Development',
            preferredAnnualSalary: body.preferredAnnualSalary?.trim() || '',
        }, { priority: 1, removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } });
        return res.status(202).json({ ok: true, sessionId, status: 'SETUP_IN_PROGRESS' });
    });
    router.get('/:sessionId/status', async (req, res) => {
        const raw = await redis.get(`setup:session:${req.params.sessionId}`);
        if (!raw)
            return res.status(404).json({ error: 'Setup session not found or expired' });
        const session = JSON.parse(raw);
        const { data: cand } = await supabase
            .from('candidates')
            .select('id, institute_id, naukri_status, indeed_status')
            .eq('id', session.candidateId)
            .single();
        if (cand) {
            if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            if (req.user?.role === 'INDIVIDUAL_USER' && cand.id !== req.user.candidate_id) {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }
        return res.json({
            ...session,
            portalStatus: session.module === 'naukri' ? cand?.naukri_status : cand?.indeed_status,
        });
    });
    router.get('/:sessionId/debug-screenshot', async (req, res) => {
        const raw = await redis.get(`setup:session:${req.params.sessionId}`);
        if (!raw)
            return res.status(404).json({ error: 'Setup session not found or expired' });
        const session = JSON.parse(raw);
        const { data: cand } = await supabase
            .from('candidates')
            .select('id, institute_id')
            .eq('id', session.candidateId)
            .single();
        if (cand && req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (cand && req.user?.role === 'INDIVIDUAL_USER' && cand.id !== req.user.candidate_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const shotPath = session.debugScreenshotPath ? path_1.default.resolve(session.debugScreenshotPath) : '';
        if (!shotPath || !shotPath.startsWith('/tmp/') || !fs_1.default.existsSync(shotPath)) {
            return res.status(404).json({ error: 'No debug screenshot captured for this session' });
        }
        res.setHeader('Content-Type', 'image/png');
        return fs_1.default.createReadStream(shotPath).pipe(res);
    });
    router.post('/:sessionId/submit', async (req, res) => {
        const raw = await redis.get(`setup:session:${req.params.sessionId}`);
        if (!raw)
            return res.status(404).json({ error: 'Setup session not found or expired' });
        const session = JSON.parse(raw);
        const value = String((req.body || {}).value || '').trim();
        if (!value)
            return res.status(400).json({ error: 'Response value is required' });
        session.prompt = null;
        session.status = 'SETUP_IN_PROGRESS';
        session.updatedAt = new Date().toISOString();
        await redis.set(`setup:session:${req.params.sessionId}`, JSON.stringify(session), 'EX', 900);
        await redis.publish(`setup:${req.params.sessionId}:answer`, JSON.stringify({ value }));
        console.log(`[portal-setup] otp submitted session=${req.params.sessionId} channel=setup:${req.params.sessionId}:answer len=${value.length}`);
        return res.json({ ok: true });
    });
    router.get('/naukri/profile/:candidateId', async (req, res) => {
        const candidateId = req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : req.params.candidateId;
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const { data: cand, error } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name, email, phone, current_location, work_status, total_experience_years, current_ctc, expected_ctc, notice_period, target_roles, target_regions, approved_keywords, naukri_status, cv_rating_breakdown')
            .eq('id', candidateId)
            .single();
        if (error || !cand)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        return res.json({ candidate: cand, naukriProfile: cand.cv_rating_breakdown?.naukriProfile || null });
    });
    router.post('/naukri/profile/:candidateId/fetch', async (req, res) => {
        const candidateId = req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : req.params.candidateId;
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const { data: cand, error } = await supabase
            .from('candidates')
            .select('id, institute_id, naukri_status')
            .eq('id', candidateId)
            .single();
        if (error || !cand)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (cand.naukri_status !== 'ACTIVE') {
            return res.status(400).json({ error: 'Candidate is not connected to Naukri' });
        }
        const cacheKey = `autoshortlist:profile_fetch:${candidateId}`;
        await redis.set(cacheKey, JSON.stringify({ status: 'FETCHING' }), 'EX', 120).catch(() => { });
        await queues.naukri.add('fetch-profile', { candidateId }, { jobId: `fetch_profile_${candidateId}_${Date.now()}`, removeOnComplete: 50, removeOnFail: 50 });
        // Wait up to 18s for worker-naukri to scrape /mnjuser/profile and return live data directly.
        const deadline = Date.now() + 18000;
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 700));
            const raw = await redis.get(cacheKey).catch(() => null);
            if (!raw)
                continue;
            try {
                const parsed = JSON.parse(raw);
                if (parsed.status === 'DONE') {
                    return res.json({ ok: true, naukriProfile: parsed.naukriProfile || null });
                }
                if (parsed.status === 'FAILED') {
                    return res.status(502).json({ error: parsed.error || 'Failed to fetch Naukri profile' });
                }
            }
            catch { /* ignore */ }
        }
        return res.json({ ok: true, status: 'FETCHING', naukriProfile: null });
    });
    router.post('/naukri/profile-save', async (req, res) => {
        const body = (req.body || {});
        const candidateId = req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : body.candidateId;
        if (!candidateId || !body.naukriProfile) {
            return res.status(400).json({ error: 'candidateId and naukriProfile are required' });
        }
        const { data: cand, error: fetchErr } = await supabase
            .from('candidates')
            .select('id, institute_id, naukri_status, cv_rating_breakdown, target_roles, target_regions, approved_keywords')
            .eq('id', candidateId)
            .single();
        if (fetchErr || !cand)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (cand.naukri_status !== 'ACTIVE') {
            return res.status(400).json({ error: 'Complete Naukri Stage 1 registration & OTP verification before editing Stage 2 profile' });
        }
        const nextBreakdown = {
            ...(cand.cv_rating_breakdown || {}),
            naukriProfile: body.naukriProfile,
        };
        const career = (body.naukriProfile.careerProfile || {});
        const nextSkills = Array.isArray(body.naukriProfile.keySkills) && body.naukriProfile.keySkills.length
            ? body.naukriProfile.keySkills
            : cand.approved_keywords;
        const nextRoles = Array.isArray(career.preferredRoles) && career.preferredRoles.length
            ? career.preferredRoles.slice(0, 3)
            : cand.target_roles;
        const nextRegions = Array.isArray(career.preferredLocations) && career.preferredLocations.length
            ? career.preferredLocations.slice(0, 10)
            : cand.target_regions;
        const { error: updErr } = await supabase
            .from('candidates')
            .update({
            cv_rating_breakdown: nextBreakdown,
            approved_keywords: nextSkills,
            target_roles: nextRoles,
            target_regions: nextRegions,
        })
            .eq('id', candidateId);
        if (updErr)
            return res.status(500).json({ error: updErr.message });
        if (cand.naukri_status === 'ACTIVE') {
            await queues.naukri.add('profile-sync', { candidateId }, { removeOnComplete: { count: 20 } }).catch(() => { });
        }
        return res.json({ ok: true, naukriProfile: body.naukriProfile });
    });
    router.get('/indeed/profile/:candidateId', async (req, res) => {
        const candidateId = req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : req.params.candidateId;
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const { data: cand, error } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name, email, phone, current_location, target_roles, target_regions, approved_keywords, indeed_status, base_cv_html, cv_rating_breakdown')
            .eq('id', candidateId)
            .single();
        if (error || !cand)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        return res.json({
            candidate: cand,
            indeedProfile: cand.cv_rating_breakdown?.indeedProfile || null,
        });
    });
    router.post('/indeed/profile-save', async (req, res) => {
        const body = (req.body || {});
        const candidateId = req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : body.candidateId;
        if (!candidateId || !body.indeedProfile) {
            return res.status(400).json({ error: 'candidateId and indeedProfile are required' });
        }
        const { data: cand, error: fetchErr } = await supabase
            .from('candidates')
            .select('id, institute_id, indeed_status, cv_rating_breakdown, target_roles')
            .eq('id', candidateId)
            .single();
        if (fetchErr || !cand)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (cand.indeed_status !== 'ACTIVE') {
            return res.status(400).json({ error: 'Complete Indeed Stage 1 sign-in & verification before editing Stage 2 profile' });
        }
        const nextBreakdown = {
            ...(cand.cv_rating_breakdown || {}),
            indeedProfile: body.indeedProfile,
        };
        const nextRoles = Array.isArray(body.indeedProfile.preferences?.jobTitles) && body.indeedProfile.preferences.jobTitles.length
            ? body.indeedProfile.preferences.jobTitles.slice(0, 10)
            : cand.target_roles;
        const { error: updErr } = await supabase
            .from('candidates')
            .update({
            cv_rating_breakdown: nextBreakdown,
            target_roles: nextRoles,
        })
            .eq('id', candidateId);
        if (updErr)
            return res.status(500).json({ error: updErr.message });
        if (cand.indeed_status === 'ACTIVE') {
            await queues.indeed.add('profile-sync', { candidateId }, { removeOnComplete: { count: 20 } }).catch(() => { });
        }
        return res.json({ ok: true, indeedProfile: body.indeedProfile });
    });
    return router;
}
//# sourceMappingURL=portalSetup.routes.js.map