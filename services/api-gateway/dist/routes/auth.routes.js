"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAuthRoutes = createAuthRoutes;
const express_1 = require("express");
const shared_core_1 = require("@autoshortlist/shared-core");
const auth_1 = require("../middleware/auth");
function createAuthRoutes(env, supabase, requireAuth) {
    const router = (0, express_1.Router)();
    router.post('/login', async (req, res) => {
        const { email, password } = (req.body || {});
        if (!email || !password) {
            return res.status(400).json({ error: 'Email and password are required' });
        }
        const { data, error } = await supabase
            .from('platform_users')
            .select('*')
            .eq('email', email.trim().toLowerCase())
            .single();
        if (error || !data) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        const user = data;
        if (user.is_login_revoked || !user.is_active) {
            return res.status(403).json({ error: 'Access revoked or account inactive' });
        }
        const valid = await (0, shared_core_1.verifyPassword)(password, user.password_hash);
        if (!valid) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        const token = (0, auth_1.signSessionToken)({ uid: user.id, role: user.role }, env.SESSION_SECRET);
        res.setHeader('Set-Cookie', `${auth_1.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`);
        return res.json({
            ok: true,
            role: user.role,
            mustResetPassword: user.must_reset_password,
        });
    });
    router.post('/change-password', requireAuth, async (req, res) => {
        const user = req.user;
        if (user.is_login_revoked || !user.is_active) {
            return res.status(403).json({ error: 'Account revoked or inactive' });
        }
        const { newPassword } = (req.body || {});
        if (!newPassword || newPassword.length < 8) {
            return res.status(400).json({ error: 'New password must be at least 8 characters' });
        }
        const newHash = await (0, shared_core_1.hashPassword)(newPassword);
        const { error } = await supabase
            .from('platform_users')
            .update({ password_hash: newHash, must_reset_password: false })
            .eq('id', user.id);
        if (error)
            return res.status(500).json({ error: error.message });
        return res.json({ ok: true, role: user.role });
    });
    router.post('/logout', (_req, res) => {
        res.setHeader('Set-Cookie', `${auth_1.SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
        return res.json({ ok: true });
    });
    router.get('/me', requireAuth, (req, res) => {
        const user = req.user;
        return res.json({
            id: user.id,
            email: user.email,
            role: user.role,
            instituteId: user.institute_id,
            candidateId: user.candidate_id,
            mustResetPassword: user.must_reset_password,
        });
    });
    return router;
}
//# sourceMappingURL=auth.routes.js.map