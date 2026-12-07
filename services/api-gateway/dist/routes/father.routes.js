"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createFatherRoutes = createFatherRoutes;
const express_1 = require("express");
const shared_core_1 = require("@autoshortlist/shared-core");
const RECHARGE_REQUESTS_KEY = 'autoshortlist:token_recharge_requests';
const SEAT_TOPUP_REQUESTS_KEY = 'autoshortlist:seat_topup_requests';
function createFatherRoutes(supabase, mailer, queues, redis) {
    const router = (0, express_1.Router)();
    const ALLOWED_STATUSES = new Set(['active', 'waiting', 'completed', 'failed', 'delayed']);
    router.post('/create-tenant', async (req, res) => {
        const body = (req.body || {});
        const tenantType = body.tenantType;
        const email = body.email?.trim().toLowerCase();
        const grantedModules = Array.isArray(body.grantedModules) && body.grantedModules.length
            ? body.grantedModules
            : ['naukri'];
        const grantedRegions = Array.isArray(body.grantedRegions) && body.grantedRegions.length
            ? body.grantedRegions
            : ['India'];
        if (!tenantType || !email) {
            return res.status(400).json({ error: 'tenantType and email are required' });
        }
        const tempPassword = (0, shared_core_1.generateTempPassword)(12);
        const passwordHash = await (0, shared_core_1.hashPassword)(tempPassword);
        try {
            if (tenantType === 'INSTITUTE') {
                const instituteName = body.name?.trim();
                if (!instituteName)
                    return res.status(400).json({ error: 'Institute name is required' });
                const { data: inst, error: instErr } = await supabase
                    .from('institutes')
                    .insert({
                    name: instituteName,
                    admin_email: email,
                    status: 'ACTIVE',
                    granted_modules: grantedModules,
                    granted_regions: grantedRegions,
                    max_candidates: Number(body.maxCandidates || 20),
                    token_limit: Number(body.tokenLimit || 1000000),
                })
                    .select('*')
                    .single();
                if (instErr || !inst)
                    throw new Error(instErr?.message || 'Failed to create institute');
                const { data: user, error: userErr } = await supabase
                    .from('platform_users')
                    .insert({
                    email,
                    password_hash: passwordHash,
                    role: 'INSTITUTE_ADMIN',
                    institute_id: inst.id,
                    must_reset_password: true,
                })
                    .select('id, email, role')
                    .single();
                if (userErr || !user)
                    throw new Error(userErr?.message || 'Failed to create institute admin');
                const mailRes = await mailer.sendWelcomeCredentials({
                    to: email,
                    fullName: instituteName,
                    tempPassword,
                    grantedModules,
                    grantedRegions,
                });
                return res.status(201).json({ institute: inst, user, emailSent: mailRes.sent, emailError: mailRes.error });
            }
            if (tenantType === 'INDIVIDUAL') {
                const lockedFullName = body.lockedFullName?.trim();
                if (!lockedFullName) {
                    return res.status(400).json({ error: 'lockedFullName is required for INDIVIDUAL' });
                }
                const { data: cand, error: candErr } = await supabase
                    .from('candidates')
                    .insert({
                    tenant_type: 'INDIVIDUAL',
                    institute_id: null,
                    locked_full_name: lockedFullName,
                    email,
                    granted_modules: grantedModules,
                    target_regions: grantedRegions,
                    status: 'ACTIVE',
                })
                    .select('*')
                    .single();
                if (candErr || !cand)
                    throw new Error(candErr?.message || 'Failed to create individual candidate');
                const { data: user, error: userErr } = await supabase
                    .from('platform_users')
                    .insert({
                    email,
                    password_hash: passwordHash,
                    role: 'INDIVIDUAL_USER',
                    candidate_id: cand.id,
                    must_reset_password: true,
                })
                    .select('id, email, role')
                    .single();
                if (userErr || !user)
                    throw new Error(userErr?.message || 'Failed to create individual user');
                const mailRes = await mailer.sendWelcomeCredentials({
                    to: email,
                    fullName: lockedFullName,
                    tempPassword,
                    grantedModules,
                    grantedRegions,
                });
                return res.status(201).json({ candidate: cand, user, emailSent: mailRes.sent, emailError: mailRes.error });
            }
            return res.status(400).json({ error: 'Invalid tenantType' });
        }
        catch (err) {
            return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    router.post('/resend-credentials/:userId', async (req, res) => {
        const { data: user, error } = await supabase
            .from('platform_users')
            .select('*')
            .eq('id', req.params.userId)
            .single();
        if (error || !user)
            return res.status(404).json({ error: 'User not found' });
        const tempPassword = (0, shared_core_1.generateTempPassword)(12);
        const passwordHash = await (0, shared_core_1.hashPassword)(tempPassword);
        await supabase
            .from('platform_users')
            .update({ password_hash: passwordHash, must_reset_password: true })
            .eq('id', user.id);
        const mailRes = await mailer.sendWelcomeCredentials({
            to: user.email,
            fullName: user.email,
            tempPassword,
            grantedModules: ['naukri'],
            grantedRegions: ['India'],
        });
        return res.json({ ok: true, emailSent: mailRes.sent, emailError: mailRes.error });
    });
    router.get('/overview', async (_req, res) => {
        const [institutesRes, individualsRes, mismatchRes, appsRes, dispatchCounts, naukriCounts, indeedCounts, globalCounts] = await Promise.all([
            supabase.from('institutes').select('*').order('created_at', { ascending: false }),
            supabase
                .from('candidates')
                .select('id, locked_full_name, email, granted_modules, target_regions, status, name_mismatch_flag, mismatch_detected_name, auto_apply_paused, created_at')
                .eq('tenant_type', 'INDIVIDUAL')
                .order('created_at', { ascending: false }),
            supabase
                .from('candidates')
                .select('id, tenant_type, locked_full_name, mismatch_detected_name, email, auto_apply_paused')
                .eq('name_mismatch_flag', true),
            supabase
                .from('applied_jobs')
                .select('*')
                .order('applied_at', { ascending: false })
                .limit(40),
            queues.dispatch.getJobCounts('active', 'waiting', 'completed', 'failed', 'delayed'),
            queues.naukri.getJobCounts('active', 'waiting', 'completed', 'failed', 'delayed'),
            queues.indeed.getJobCounts('active', 'waiting', 'completed', 'failed', 'delayed'),
            queues.global.getJobCounts('active', 'waiting', 'completed', 'failed', 'delayed'),
        ]);
        const [rawReqs, rawSeatReqs] = await Promise.all([
            redis.get(RECHARGE_REQUESTS_KEY),
            redis.get(SEAT_TOPUP_REQUESTS_KEY),
        ]);
        const rechargeRequests = (rawReqs ? JSON.parse(rawReqs) : [])
            .filter((r) => r.status === 'PENDING');
        const seatTopupRequests = (rawSeatReqs ? JSON.parse(rawSeatReqs) : [])
            .filter((r) => r.status === 'PENDING');
        return res.json({
            institutes: institutesRes.data || [],
            individuals: individualsRes.data || [],
            mismatchAlerts: mismatchRes.data || [],
            recentApplications: appsRes.data || [],
            rechargeRequests,
            seatTopupRequests,
            cronSchedule: '0 9 * * * (Asia/Kolkata)',
            queueStats: {
                dispatch: dispatchCounts,
                naukri: naukriCounts,
                indeed: indeedCounts,
                global: globalCounts,
            },
        });
    });
    router.get('/queues/:queueKey/:status', async (req, res) => {
        const queueKey = String(req.params.queueKey || 'all').toLowerCase();
        const status = String(req.params.status || '').toLowerCase();
        const tenantFilter = String(req.query.tenantType || 'ALL').toUpperCase();
        const search = String(req.query.search || '').trim().toLowerCase();
        const page = Math.max(1, Number(req.query.page || 1));
        const limit = Math.min(50, Math.max(5, Number(req.query.limit || 20)));
        if (!ALLOWED_STATUSES.has(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }
        const targetKeys = queueKey === 'all'
            ? ['dispatch', 'naukri', 'indeed', 'global']
            : [queueKey];
        const allJobs = [];
        const missingIds = new Set();
        for (const key of targetKeys) {
            const q = queues[key];
            if (!q)
                continue;
            const jobs = await q.getJobs([status], 0, 199, true);
            for (const j of jobs) {
                const data = (j.data || {});
                if (data.candidateId && (!data.tenantType || !data.candidateName)) {
                    missingIds.add(data.candidateId);
                }
                allJobs.push({
                    id: j.id,
                    queue: key,
                    name: j.name,
                    tenantType: data.tenantType || (data.candidateId ? 'UNKNOWN' : 'SYSTEM'),
                    instituteId: data.instituteId || null,
                    instituteName: data.instituteName || null,
                    candidateName: data.candidateName || null,
                    timestamp: j.timestamp,
                    failedReason: j.failedReason || null,
                    returnvalue: j.returnvalue || null,
                    data: j.data,
                });
            }
        }
        if (missingIds.size > 0) {
            const { data: cands } = await supabase
                .from('candidates')
                .select('id, tenant_type, locked_full_name, institute_id')
                .in('id', Array.from(missingIds));
            const candMap = new Map((cands || []).map((c) => [c.id, c]));
            for (const job of allJobs) {
                const cid = job.data?.candidateId;
                const c = cid ? candMap.get(cid) : undefined;
                if (c) {
                    job.tenantType = c.tenant_type;
                    job.candidateName = c.locked_full_name;
                    job.instituteId = c.institute_id;
                }
            }
        }
        const filtered = allJobs
            .filter((j) => tenantFilter === 'ALL' || j.tenantType === tenantFilter)
            .filter((j) => {
            if (!search)
                return true;
            return (String(j.id || '').toLowerCase().includes(search) ||
                String(j.queue || '').toLowerCase().includes(search) ||
                String(j.candidateName || '').toLowerCase().includes(search) ||
                String(j.instituteName || '').toLowerCase().includes(search));
        });
        const startIdx = (page - 1) * limit;
        return res.json({
            total: filtered.length,
            page,
            limit,
            jobs: filtered.slice(startIdx, startIdx + limit),
        });
    });
    router.post('/queues/:queueKey/jobs/:id/retry', async (req, res) => {
        const queue = queues[req.params.queueKey];
        if (!queue)
            return res.status(400).json({ error: 'Invalid queue' });
        const job = await queue.getJob(req.params.id);
        if (!job)
            return res.status(404).json({ error: 'Job not found' });
        await job.retry();
        return res.json({ ok: true });
    });
    router.patch('/institutes/:id', async (req, res) => {
        const allowed = ['status', 'granted_modules', 'granted_regions', 'max_candidates', 'token_limit', 'daily_apply_cap_per_candidate'];
        const patch = {};
        for (const key of allowed) {
            if (key in (req.body || {}))
                patch[key] = req.body[key];
        }
        const { data, error } = await supabase
            .from('institutes')
            .update(patch)
            .eq('id', req.params.id)
            .select('*')
            .single();
        if (error)
            return res.status(500).json({ error: error.message });
        if (patch.status === 'REVOKED' || patch.status === 'ACTIVE') {
            await supabase
                .from('platform_users')
                .update({ is_login_revoked: patch.status === 'REVOKED' })
                .eq('institute_id', req.params.id);
        }
        return res.json({ institute: data });
    });
    router.post('/institutes/:id/recharge-tokens', async (req, res) => {
        const addTokens = Number((req.body || {}).addTokens);
        if (!Number.isFinite(addTokens) || addTokens <= 0) {
            return res.status(400).json({ error: 'addTokens must be a positive number' });
        }
        const { data: inst, error: fetchErr } = await supabase
            .from('institutes')
            .select('id, token_limit')
            .eq('id', req.params.id)
            .single();
        if (fetchErr || !inst)
            return res.status(404).json({ error: 'Institute not found' });
        const newLimit = Number(inst.token_limit) + Math.floor(addTokens);
        const { data: updated, error: updErr } = await supabase
            .from('institutes')
            .update({ token_limit: newLimit })
            .eq('id', req.params.id)
            .select('*')
            .single();
        if (updErr)
            return res.status(500).json({ error: updErr.message });
        return res.json({ institute: updated });
    });
    router.post('/recharge-requests/:id/resolve', async (req, res) => {
        const action = String((req.body || {}).action || '').toUpperCase();
        if (action !== 'APPROVE' && action !== 'REJECT') {
            return res.status(400).json({ error: 'action must be APPROVE or REJECT' });
        }
        const raw = await redis.get(RECHARGE_REQUESTS_KEY);
        const list = raw ? JSON.parse(raw) : [];
        const reqItem = list.find((r) => r.id === req.params.id);
        if (!reqItem)
            return res.status(404).json({ error: 'Recharge request not found' });
        if (action === 'APPROVE' && reqItem.tenantType === 'INSTITUTE' && reqItem.instituteId) {
            const { data: inst } = await supabase
                .from('institutes')
                .select('token_limit')
                .eq('id', reqItem.instituteId)
                .single();
            if (inst) {
                await supabase
                    .from('institutes')
                    .update({ token_limit: Number(inst.token_limit) + Number(reqItem.requestedTokens) })
                    .eq('id', reqItem.instituteId);
            }
        }
        reqItem.status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        await redis.set(RECHARGE_REQUESTS_KEY, JSON.stringify(list));
        return res.json({ ok: true, request: reqItem });
    });
    router.post('/seat-topup-requests/:id/resolve', async (req, res) => {
        const action = String((req.body || {}).action || '').toUpperCase();
        if (action !== 'APPROVE' && action !== 'REJECT') {
            return res.status(400).json({ error: 'action must be APPROVE or REJECT' });
        }
        const raw = await redis.get(SEAT_TOPUP_REQUESTS_KEY);
        const list = raw ? JSON.parse(raw) : [];
        const reqItem = list.find((r) => r.id === req.params.id);
        if (!reqItem)
            return res.status(404).json({ error: 'Seat top-up request not found' });
        if (action === 'APPROVE' && reqItem.instituteId) {
            const { data: inst } = await supabase
                .from('institutes')
                .select('max_candidates')
                .eq('id', reqItem.instituteId)
                .single();
            if (inst) {
                await supabase
                    .from('institutes')
                    .update({ max_candidates: Number(inst.max_candidates) + Number(reqItem.requestedSeats) })
                    .eq('id', reqItem.instituteId);
            }
        }
        reqItem.status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
        await redis.set(SEAT_TOPUP_REQUESTS_KEY, JSON.stringify(list));
        return res.json({ ok: true, request: reqItem });
    });
    router.patch('/candidates/:id', async (req, res) => {
        const allowed = ['granted_modules', 'target_regions', 'auto_apply_paused', 'name_mismatch_flag', 'status'];
        const patch = {};
        for (const key of allowed) {
            if (key in (req.body || {}))
                patch[key] = req.body[key];
        }
        const { data, error } = await supabase
            .from('candidates')
            .update(patch)
            .eq('id', req.params.id)
            .select('*')
            .single();
        if (error)
            return res.status(500).json({ error: error.message });
        if (typeof req.body?.isLoginRevoked === 'boolean') {
            await supabase
                .from('platform_users')
                .update({ is_login_revoked: req.body.isLoginRevoked })
                .eq('candidate_id', req.params.id);
        }
        return res.json({ candidate: data });
    });
    router.post('/dispatch', async (_req, res) => {
        const job = await queues.dispatch.add('manual-dispatch', { triggeredAt: new Date().toISOString() });
        return res.json({ ok: true, dispatchJobId: job.id });
    });
    return router;
}
//# sourceMappingURL=father.routes.js.map