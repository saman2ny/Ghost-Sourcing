"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createIndividualRoutes = createIndividualRoutes;
const express_1 = require("express");
const shared_core_1 = require("@autoshortlist/shared-core");
const auth_1 = require("../middleware/auth");
function createIndividualRoutes(supabase) {
    const router = (0, express_1.Router)();
    router.get('/overview', async (req, res) => {
        const candidateId = req.user?.candidate_id;
        if (!candidateId)
            return res.status(400).json({ error: 'No candidate linked to user' });
        const [candRes, appsRes] = await Promise.all([
            supabase.from('candidates').select('*').eq('id', candidateId).single(),
            supabase
                .from('applied_jobs')
                .select('*')
                .eq('candidate_id', candidateId)
                .order('applied_at', { ascending: false })
                .limit(50),
        ]);
        return res.json({
            candidate: candRes.data,
            applications: appsRes.data || [],
        });
    });
    router.patch('/profile', async (req, res) => {
        const candidateId = req.user?.candidate_id;
        if (!candidateId)
            return res.status(400).json({ error: 'No candidate linked to user' });
        const { data: existing, error: fetchErr } = await supabase
            .from('candidates')
            .select('*')
            .eq('id', candidateId)
            .single();
        if (fetchErr || !existing)
            return res.status(404).json({ error: 'Candidate not found' });
        if (existing.name_mismatch_flag || existing.auto_apply_paused) {
            return res.status(403).json({ error: 'Profile and CV edits are locked while paused or flagged for name mismatch' });
        }
        const body = (req.body || {});
        if (body.cvTextForVerification) {
            const match = (0, shared_core_1.verifyCandidateNameMatch)(body.cvTextForVerification, existing.locked_full_name);
            if (!match.matched) {
                await supabase
                    .from('candidates')
                    .update({
                    name_mismatch_flag: true,
                    mismatch_detected_name: match.detectedHeaderLine,
                    auto_apply_paused: true,
                })
                    .eq('id', candidateId);
                await supabase
                    .from('platform_users')
                    .update({ is_login_revoked: true })
                    .eq('id', req.user.id);
                res.setHeader('Set-Cookie', `${auth_1.SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
                return res.status(403).json({
                    error: 'CV name mismatch detected against locked_full_name. Session invalidated and Father Dashboard alerted.',
                    detectedName: match.detectedHeaderLine,
                });
            }
        }
        const { data: updated, error: updErr } = await supabase
            .from('candidates')
            .update({
            current_location: body.currentLocation ?? existing.current_location,
            target_roles: Array.isArray(body.targetRoles) ? body.targetRoles : existing.target_roles,
            approved_keywords: Array.isArray(body.approvedKeywords) ? body.approvedKeywords : existing.approved_keywords,
            target_regions: Array.isArray(body.targetRegions) ? body.targetRegions : existing.target_regions,
        })
            .eq('id', candidateId)
            .select('*')
            .single();
        if (updErr)
            return res.status(400).json({ error: updErr.message });
        return res.json({ candidate: updated });
    });
    return router;
}
//# sourceMappingURL=individual.routes.js.map