"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.INVITE_LIST_PREFIX = exports.INVITE_KEY_PREFIX = void 0;
exports.createInviteRoutes = createInviteRoutes;
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const shared_core_1 = require("@autoshortlist/shared-core");
exports.INVITE_KEY_PREFIX = 'autoshortlist:invite:';
exports.INVITE_LIST_PREFIX = 'autoshortlist:institute_invites:';
function createInviteRoutes(env, supabase, redis, queues) {
    const router = (0, express_1.Router)();
    async function loadInvite(token) {
        const clean = String(token || '').trim();
        if (!/^[a-f0-9]{16,64}$/i.test(clean))
            return null;
        const raw = await redis.get(`${exports.INVITE_KEY_PREFIX}${clean}`);
        return raw ? JSON.parse(raw) : null;
    }
    async function saveInvite(invite) {
        const ttl = await redis.ttl(`${exports.INVITE_KEY_PREFIX}${invite.token}`);
        await redis.set(`${exports.INVITE_KEY_PREFIX}${invite.token}`, JSON.stringify(invite), 'EX', ttl > 60 ? ttl : 604800);
    }
    router.get('/:token', async (req, res) => {
        const invite = await loadInvite(req.params.token);
        if (!invite) {
            return res.status(404).json({ error: 'Invite link is invalid or has expired' });
        }
        let candidate = null;
        if (invite.candidateId) {
            const { data } = await supabase
                .from('candidates')
                .select('id, locked_full_name, email, phone, current_location, target_roles, approved_keywords, naukri_status, indeed_status')
                .eq('id', invite.candidateId)
                .single();
            candidate = data || null;
        }
        return res.json({
            instituteName: invite.instituteName,
            grantedModules: invite.grantedModules,
            label: invite.label,
            used: invite.used,
            candidateId: invite.candidateId,
            candidate,
        });
    });
    router.post('/:token/enroll', async (req, res) => {
        const invite = await loadInvite(req.params.token);
        if (!invite) {
            return res.status(404).json({ error: 'Invite link is invalid or has expired' });
        }
        if (invite.used && !invite.candidateId) {
            return res.status(410).json({ error: 'This invite link has already been used' });
        }
        const body = (req.body || {});
        const fullName = String(body.lockedFullName || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const phone = String(body.phone || '').trim();
        const currentLocation = String(body.currentLocation || 'Bengaluru').trim();
        const targetRoles = Array.isArray(body.targetRoles)
            ? body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
            : [];
        const approvedKeywords = Array.isArray(body.approvedKeywords)
            ? body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean)
            : [];
        if (fullName.length < 2 || !/^[a-zA-Z.\s'-]+$/.test(fullName)) {
            return res.status(400).json({ error: 'Full Name must be at least 2 letters' });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'A valid Email ID is required' });
        }
        if (!targetRoles.length) {
            return res.status(400).json({ error: 'At least one target job role is required' });
        }
        if (!approvedKeywords.length) {
            return res.status(400).json({ error: 'At least one skill/keyword is required' });
        }
        try {
            if (invite.candidateId) {
                const { data: updated, error } = await supabase
                    .from('candidates')
                    .update({
                    locked_full_name: fullName,
                    email,
                    phone: phone || null,
                    current_location: currentLocation,
                    target_roles: targetRoles,
                    approved_keywords: approvedKeywords,
                })
                    .eq('id', invite.candidateId)
                    .select('id, locked_full_name, email, phone, current_location, target_roles, approved_keywords, naukri_status, indeed_status')
                    .single();
                if (error)
                    return res.status(400).json({ error: error.message });
                invite.candidateName = fullName;
                await saveInvite(invite);
                return res.json({ ok: true, candidateId: updated.id, candidate: updated });
            }
            const institute = await (0, shared_core_1.assertInstituteCanCreateCandidate)(supabase, invite.instituteId);
            const portalMods = invite.grantedModules.filter((m) => m === 'naukri' || m === 'indeed');
            const { data: created, error } = await supabase
                .from('candidates')
                .insert({
                tenant_type: 'INSTITUTE',
                institute_id: invite.instituteId,
                locked_full_name: fullName,
                email,
                phone: phone || null,
                current_location: currentLocation,
                target_roles: targetRoles,
                approved_keywords: approvedKeywords,
                granted_modules: portalMods.length ? portalMods : ['naukri', 'indeed'],
                daily_apply_cap: 25,
                status: 'ACTIVE',
                naukri_status: 'NOT_CONNECTED',
                indeed_status: 'NOT_CONNECTED',
                auto_apply_paused: false,
            })
                .select('id, locked_full_name, email, phone, current_location, target_roles, approved_keywords, naukri_status, indeed_status')
                .single();
            if (error || !created) {
                return res.status(400).json({ error: error?.message || 'Failed to enroll candidate' });
            }
            await supabase
                .from('institutes')
                .update({ candidates_created_count: (institute.candidates_created_count || 0) + 1 })
                .eq('id', invite.instituteId);
            invite.candidateId = created.id;
            invite.candidateName = fullName;
            await saveInvite(invite);
            return res.status(201).json({ ok: true, candidateId: created.id, candidate: created });
        }
        catch (err) {
            return res.status(400).json({ error: err instanceof Error ? err.message : 'Enrollment failed' });
        }
    });
    router.post('/:token/portal/:module/start', async (req, res) => {
        const invite = await loadInvite(req.params.token);
        if (!invite)
            return res.status(404).json({ error: 'Invite link is invalid or has expired' });
        if (!invite.candidateId) {
            return res.status(400).json({ error: 'Please save your candidate details first' });
        }
        const mod = String(req.params.module || '').toLowerCase();
        if (mod !== 'naukri' && mod !== 'indeed') {
            return res.status(400).json({ error: 'module must be naukri or indeed' });
        }
        if (!invite.grantedModules.includes(mod)) {
            return res.status(403).json({ error: `${mod} is not enabled on this invite` });
        }
        const body = (req.body || {});
        const portalEmail = String(body.portalEmail || '').trim().toLowerCase();
        const portalPassword = String(body.portalPassword || '').trim();
        const mode = body.mode === 'CREATE_NEW_ACCOUNT' ? 'CREATE_NEW_ACCOUNT' : 'CONNECT_EXISTING_ACCOUNT';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(portalEmail)) {
            return res.status(400).json({ error: 'Valid portal email is required' });
        }
        if (mod === 'naukri' && portalPassword.length < 6) {
            return res.status(400).json({ error: 'Valid Naukri password (min 6 chars) is required' });
        }
        const encryptedPortalPassword = portalPassword
            ? await (0, shared_core_1.encryptVaultText)(supabase, portalPassword, env.DB_ENCRYPTION_SECRET)
            : null;
        const patch = {};
        if (body.phone?.trim())
            patch.phone = body.phone.trim();
        if (mod === 'naukri') {
            patch.naukri_email = portalEmail;
            if (encryptedPortalPassword)
                patch.encrypted_naukri_password = encryptedPortalPassword;
            patch.naukri_status = 'SETUP_IN_PROGRESS';
        }
        else {
            patch.indeed_email = portalEmail;
            if (encryptedPortalPassword)
                patch.encrypted_indeed_password = encryptedPortalPassword;
            patch.indeed_status = 'SETUP_IN_PROGRESS';
        }
        const { error: updErr } = await supabase
            .from('candidates')
            .update(patch)
            .eq('id', invite.candidateId);
        if (updErr)
            return res.status(500).json({ error: updErr.message });
        const sessionId = crypto_1.default.randomUUID();
        const sessionState = {
            sessionId,
            candidateId: invite.candidateId,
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
            candidateId: invite.candidateId,
            module: mod,
            mode,
            portalEmail,
            portalPassword,
        }, { removeOnComplete: { count: 20 }, removeOnFail: { count: 20 } });
        return res.json({ ok: true, sessionId });
    });
    router.get('/:token/portal/:sessionId/status', async (req, res) => {
        const invite = await loadInvite(req.params.token);
        if (!invite || !invite.candidateId) {
            return res.status(404).json({ error: 'Invite not found' });
        }
        const raw = await redis.get(`setup:session:${req.params.sessionId}`);
        if (!raw)
            return res.status(404).json({ error: 'Setup session not found or expired' });
        const session = JSON.parse(raw);
        if (session.candidateId !== invite.candidateId) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (session.status === 'ACTIVE' && !invite.used) {
            invite.used = true;
            await saveInvite(invite);
        }
        const { data: cand } = await supabase
            .from('candidates')
            .select('naukri_status, indeed_status')
            .eq('id', invite.candidateId)
            .single();
        return res.json({
            ...session,
            portalStatus: session.module === 'naukri' ? cand?.naukri_status : cand?.indeed_status,
        });
    });
    router.post('/:token/portal/:sessionId/submit', async (req, res) => {
        const invite = await loadInvite(req.params.token);
        if (!invite || !invite.candidateId) {
            return res.status(404).json({ error: 'Invite not found' });
        }
        const raw = await redis.get(`setup:session:${req.params.sessionId}`);
        if (!raw)
            return res.status(404).json({ error: 'Setup session not found or expired' });
        const session = JSON.parse(raw);
        if (session.candidateId !== invite.candidateId) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const value = String((req.body || {}).value || '').trim();
        if (!value)
            return res.status(400).json({ error: 'Response value is required' });
        session.prompt = null;
        session.status = 'SETUP_IN_PROGRESS';
        session.updatedAt = new Date().toISOString();
        await redis.set(`setup:session:${req.params.sessionId}`, JSON.stringify(session), 'EX', 900);
        await redis.publish(`setup:${req.params.sessionId}:answer`, JSON.stringify({ value }));
        console.log(`[invite-portal] otp submitted session=${req.params.sessionId} channel=setup:${req.params.sessionId}:answer len=${value.length}`);
        return res.json({ ok: true });
    });
    return router;
}
//# sourceMappingURL=invite.routes.js.map