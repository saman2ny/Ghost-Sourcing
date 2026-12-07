"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createInstituteRoutes = createInstituteRoutes;
const express_1 = require("express");
const shared_core_1 = require("@autoshortlist/shared-core");
function createInstituteRoutes(env, supabase, naukriQueue) {
    const router = (0, express_1.Router)();
    router.get('/overview', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const [instRes, studentsRes] = await Promise.all([
            supabase.from('institutes').select('*').eq('id', instituteId).single(),
            supabase
                .from('candidates')
                .select('id, locked_full_name, email, current_location, granted_modules, target_roles, approved_keywords, existing_cv_score, master_cv_score, base_cv_html, status, auto_apply_paused, created_at')
                .eq('institute_id', instituteId)
                .order('created_at', { ascending: false }),
        ]);
        const students = (studentsRes.data || []);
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
        }
        const enrichedStudents = students.map((s) => ({
            ...s,
            stats: statsByStudent.get(s.id) || { dispatched: 0, applied: 0, external: 0, failed: 0, lastRunAt: null },
        }));
        return res.json({
            institute: instRes.data,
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
    router.post('/students/:id/seed-session', async (req, res) => {
        const instituteId = req.user?.institute_id;
        if (!instituteId)
            return res.status(400).json({ error: 'No institute linked to user' });
        const job = await naukriQueue.add('session-seed', { candidateId: req.params.id, instituteId });
        return res.json({ ok: true, jobId: job.id });
    });
    return router;
}
//# sourceMappingURL=institute.routes.js.map