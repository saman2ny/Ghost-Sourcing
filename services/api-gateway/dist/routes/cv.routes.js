"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCvRoutes = createCvRoutes;
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const shared_core_1 = require("@autoshortlist/shared-core");
const auth_1 = require("../middleware/auth");
const cvParser_service_1 = require("../services/cvParser.service");
const cvStudio_service_1 = require("../services/cvStudio.service");
const pdfRenderer_service_1 = require("../services/pdfRenderer.service");
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
});
function createCvRoutes(env, supabase, queues) {
    const router = (0, express_1.Router)();
    router.post('/score', upload.single('cvFile'), async (req, res) => {
        const candidateId = req.body?.candidateId || req.user?.candidate_id;
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const { data: candData, error: candErr } = await supabase
            .from('candidates')
            .select('*')
            .eq('id', candidateId)
            .single();
        if (candErr || !candData)
            return res.status(404).json({ error: 'Candidate not found' });
        const candidate = candData;
        if (candidate.name_mismatch_flag || candidate.auto_apply_paused) {
            return res.status(403).json({ error: 'CV edits are locked while paused or flagged for name mismatch' });
        }
        const bodyPatch = {};
        if (typeof req.body?.email === 'string' && req.body.email.trim()) {
            candidate.email = req.body.email.trim().toLowerCase();
            bodyPatch.email = candidate.email;
        }
        if (typeof req.body?.phone === 'string' && req.body.phone.trim()) {
            candidate.phone = req.body.phone.trim();
            bodyPatch.phone = candidate.phone;
        }
        if (typeof req.body?.currentLocation === 'string' && req.body.currentLocation.trim()) {
            candidate.current_location = req.body.currentLocation.trim();
            bodyPatch.current_location = candidate.current_location;
        }
        if (Array.isArray(req.body?.targetRoles) && req.body.targetRoles.length) {
            candidate.target_roles = req.body.targetRoles.map((r) => String(r).trim()).filter(Boolean);
            bodyPatch.target_roles = candidate.target_roles;
        }
        if (Array.isArray(req.body?.approvedKeywords) && req.body.approvedKeywords.length) {
            candidate.approved_keywords = req.body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean);
            bodyPatch.approved_keywords = candidate.approved_keywords;
        }
        if (Object.keys(bodyPatch).length > 0) {
            await supabase.from('candidates').update(bodyPatch).eq('id', candidate.id);
        }
        try {
            if (candidate.institute_id) {
                await (0, shared_core_1.assertInstituteHasTokens)(supabase, candidate.institute_id);
            }
            const rawText = req.file
                ? await (0, cvParser_service_1.extractCvText)(req.file.buffer, req.file.originalname, req.file.mimetype)
                : String(req.body?.cvText || '');
            if (!rawText)
                return res.status(400).json({ error: 'CV file or cvText is required' });
            if (candidate.tenant_type === 'INDIVIDUAL') {
                const match = (0, shared_core_1.verifyCandidateNameMatch)(rawText, candidate.locked_full_name);
                if (!match.matched) {
                    await supabase
                        .from('candidates')
                        .update({
                        name_mismatch_flag: true,
                        mismatch_detected_name: match.detectedHeaderLine,
                        auto_apply_paused: true,
                    })
                        .eq('id', candidate.id);
                    if (req.user?.role === 'INDIVIDUAL_USER') {
                        await supabase.from('platform_users').update({ is_login_revoked: true }).eq('id', req.user.id);
                        res.setHeader('Set-Cookie', `${auth_1.SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
                    }
                    return res.status(403).json({
                        error: 'Uploaded CV name does not match locked_full_name.',
                        detectedName: match.detectedHeaderLine,
                    });
                }
            }
            const audit = await (0, cvStudio_service_1.scoreExistingCv)(env, rawText, candidate.target_roles, candidate.approved_keywords);
            if (candidate.institute_id) {
                await supabase.rpc('increment_institute_tokens', {
                    p_institute_id: candidate.institute_id,
                    p_tokens: audit.tokensUsed,
                });
            }
            await supabase
                .from('candidates')
                .update({
                existing_cv_score: audit.score,
                cv_rating_breakdown: audit.breakdown,
            })
                .eq('id', candidate.id);
            return res.json({ existingCvScore: audit.score, breakdown: audit.breakdown });
        }
        catch (err) {
            return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    router.post('/recook', upload.single('cvFile'), async (req, res) => {
        let candidateId = req.body?.candidateId || req.user?.candidate_id;
        let sourceCvText = String(req.body?.sourceCvText || '').trim();
        if (!sourceCvText && req.file) {
            sourceCvText = await (0, cvParser_service_1.extractCvText)(req.file.buffer, req.file.originalname, req.file.mimetype);
        }
        if (!candidateId && req.body?.createCandidate && req.user?.role === 'INSTITUTE_ADMIN' && req.user.institute_id) {
            const instituteId = req.user.institute_id;
            const fullName = String(req.body?.lockedFullName || '').trim();
            const email = String(req.body?.email || '').trim().toLowerCase();
            if (fullName.length < 2 || !/^[a-zA-Z.\s'-]+$/.test(fullName)) {
                return res.status(400).json({ error: 'Candidate Full Name must be at least 2 letters' });
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ error: 'A valid Candidate Email is required' });
            }
            const targetRoles = Array.isArray(req.body?.targetRoles) ? req.body.targetRoles.map((r) => String(r).trim()).filter(Boolean) : [];
            const approvedKeywords = Array.isArray(req.body?.approvedKeywords) ? req.body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean) : [];
            if (!targetRoles.length || approvedKeywords.length < 2) {
                return res.status(400).json({ error: 'Target Job Roles and at least 2 Skills are required' });
            }
            try {
                const institute = await (0, shared_core_1.assertInstituteCanCreateCandidate)(supabase, instituteId);
                const loc = String(req.body?.currentLocation || '').trim() || institute.granted_regions?.[0] || 'India';
                const { data: created, error: createErr } = await supabase
                    .from('candidates')
                    .insert({
                    tenant_type: 'INSTITUTE',
                    institute_id: instituteId,
                    locked_full_name: fullName,
                    email,
                    phone: String(req.body?.phone || '').trim() || null,
                    current_location: loc,
                    granted_modules: institute.granted_modules || ['naukri'],
                    target_regions: [loc],
                    target_roles: targetRoles,
                    approved_keywords: approvedKeywords,
                    daily_apply_cap: institute.daily_apply_cap_per_candidate,
                    status: 'ACTIVE',
                })
                    .select('id')
                    .single();
                if (createErr || !created)
                    return res.status(400).json({ error: createErr?.message || 'Failed to create candidate' });
                await supabase.from('institutes').update({ candidates_created_count: institute.candidates_created_count + 1 }).eq('id', instituteId);
                candidateId = created.id;
            }
            catch (err) {
                return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
            }
        }
        if (!candidateId) {
            return res.status(400).json({ error: 'candidateId is required' });
        }
        const { data: candData, error: candErr } = await supabase
            .from('candidates')
            .select('*')
            .eq('id', candidateId)
            .single();
        if (candErr || !candData)
            return res.status(404).json({ error: 'Candidate not found' });
        const candidate = candData;
        if (candidate.name_mismatch_flag || candidate.auto_apply_paused) {
            return res.status(403).json({ error: 'CV edits are locked while paused or flagged for name mismatch' });
        }
        const bodyPatch = {};
        if (typeof req.body?.email === 'string' && req.body.email.trim()) {
            candidate.email = req.body.email.trim().toLowerCase();
            bodyPatch.email = candidate.email;
        }
        if (typeof req.body?.phone === 'string' && req.body.phone.trim()) {
            candidate.phone = req.body.phone.trim();
            bodyPatch.phone = candidate.phone;
        }
        if (typeof req.body?.currentLocation === 'string' && req.body.currentLocation.trim()) {
            candidate.current_location = req.body.currentLocation.trim();
            bodyPatch.current_location = candidate.current_location;
        }
        if (Array.isArray(req.body?.targetRoles) && req.body.targetRoles.length) {
            candidate.target_roles = req.body.targetRoles.map((r) => String(r).trim()).filter(Boolean);
            bodyPatch.target_roles = candidate.target_roles;
        }
        if (Array.isArray(req.body?.approvedKeywords) && req.body.approvedKeywords.length) {
            candidate.approved_keywords = req.body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean);
            bodyPatch.approved_keywords = candidate.approved_keywords;
        }
        if (Object.keys(bodyPatch).length > 0) {
            await supabase.from('candidates').update(bodyPatch).eq('id', candidate.id);
        }
        const effectiveSource = sourceCvText || [
            `Target Roles: ${(candidate.target_roles || []).join(', ')}`,
            `Approved Skills: ${(candidate.approved_keywords || []).join(', ')}`,
            `Location: ${candidate.current_location || 'India'}`,
        ].join('\n');
        try {
            if (candidate.institute_id) {
                await (0, shared_core_1.assertInstituteHasTokens)(supabase, candidate.institute_id);
            }
            const template = String(req.body?.template || 'modern-tech');
            const master = await (0, cvStudio_service_1.buildMasterCv)(env, candidate, effectiveSource);
            const masterHtml = (0, pdfRenderer_service_1.renderCvHtml)({
                fullName: candidate.locked_full_name,
                email: candidate.email || '',
                location: candidate.current_location || 'India',
                headline: master.headline,
                summary: master.summary,
                skills: master.orderedSkills,
                projects: master.projects,
                template,
            });
            const plainMasterText = [
                candidate.locked_full_name,
                master.headline,
                master.summary,
                `Skills: ${master.orderedSkills.join(', ')}`,
                ...master.projects.map((p) => `${p.title}\n${p.bullets.join('\n')}`),
            ].join('\n\n');
            // Score the generated Master CV with the exact same ATS auditor (no self-grading or hardcoded fallback)
            const masterAudit = await (0, cvStudio_service_1.scoreExistingCv)(env, plainMasterText, candidate.target_roles, candidate.approved_keywords);
            if (candidate.institute_id) {
                await supabase.rpc('increment_institute_tokens', {
                    p_institute_id: candidate.institute_id,
                    p_tokens: master.tokensUsed + masterAudit.tokensUsed,
                });
            }
            await supabase
                .from('candidates')
                .update({
                base_cv_html: masterHtml,
                master_cv_score: masterAudit.score,
            })
                .eq('id', candidate.id);
            if (queues) {
                if (candidate.naukri_status === 'ACTIVE') {
                    await queues.naukri.add('profile-sync', { candidateId: candidate.id }, { removeOnComplete: { count: 20 } }).catch(() => { });
                }
                if (candidate.indeed_status === 'ACTIVE') {
                    await queues.indeed.add('profile-sync', { candidateId: candidate.id }, { removeOnComplete: { count: 20 } }).catch(() => { });
                }
            }
            return res.json({ candidateId: candidate.id, masterCvScore: masterAudit.score, masterHtml, breakdown: masterAudit.breakdown });
        }
        catch (err) {
            return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    router.post('/apply-template', async (req, res) => {
        const candidateId = req.body?.candidateId || req.user?.candidate_id;
        const template = String(req.body?.template || 'modern-tech');
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const { data: candData, error: candErr } = await supabase
            .from('candidates')
            .select('id, institute_id, base_cv_html')
            .eq('id', candidateId)
            .single();
        if (candErr || !candData)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && candData.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (req.user?.role === 'INDIVIDUAL_USER' && candData.id !== req.user.candidate_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (!candData.base_cv_html) {
            return res.status(400).json({ error: 'Build Master CV first before switching templates' });
        }
        const updatedHtml = (0, pdfRenderer_service_1.swapCvTemplateStyle)(candData.base_cv_html, template);
        await supabase
            .from('candidates')
            .update({ base_cv_html: updatedHtml })
            .eq('id', candidateId);
        return res.json({ ok: true, masterHtml: updatedHtml, template });
    });
    router.post('/parse-naukri', upload.single('cvFile'), async (req, res) => {
        if (!req.file) {
            return res.status(400).json({ error: 'cvFile is required' });
        }
        if (req.file.size > 2 * 1024 * 1024) {
            return res.status(400).json({ error: 'Resume file exceeds 2 MB limit' });
        }
        if (req.user?.institute_id) {
            await (0, shared_core_1.assertInstituteHasTokens)(supabase, req.user.institute_id);
        }
        try {
            const rawText = await (0, cvParser_service_1.extractCvText)(req.file.buffer, req.file.originalname, req.file.mimetype);
            if (!rawText.trim()) {
                return res.status(400).json({ error: 'Could not extract readable text from resume' });
            }
            const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${env.GROQ_API_KEY}`,
                },
                body: JSON.stringify({
                    model: env.GROQ_MODEL,
                    temperature: 0.1,
                    response_format: { type: 'json_object' },
                    messages: [
                        {
                            role: 'system',
                            content: 'Extract ONLY facts explicitly present in the resume. Never invent or fabricate missing values (use "" or [] if absent). Return strict JSON: { "fullName": string, "email": string, "phone": string, "currentCity": string, "resumeHeadline": string, "profileSummary": string, "keySkills": string[], "employments": [{ "company": string, "designation": string, "isCurrent": boolean, "employmentType": "Full-time"|"Internship", "startYear": string, "startMonth": string, "jobProfile": string }], "educations": [{ "education": string, "university": string, "course": string, "specialization": string, "courseType": "Full time"|"Part time"|"Correspondence/Distance learning", "startYear": string, "endYear": string }], "projects": [{ "title": string, "client": string, "status": "In progress"|"Finished", "workedFromYear": string, "workedFromMonth": string, "details": string }], "itSkills": [{ "name": string, "version": string, "lastUsed": string, "expYears": string, "expMonths": string }] }',
                        },
                        { role: 'user', content: rawText.slice(0, 12000) },
                    ],
                }),
            });
            if (!groqRes.ok) {
                return res.status(502).json({ error: `Groq parse error (${groqRes.status})` });
            }
            const data = (await groqRes.json());
            const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
            const tokensUsed = data.usage?.total_tokens || 400;
            if (req.user?.institute_id) {
                await supabase.rpc('increment_institute_tokens', {
                    p_institute_id: req.user.institute_id,
                    p_tokens: tokensUsed,
                });
            }
            return res.json({ ok: true, fileName: req.file.originalname, parsed });
        }
        catch (err) {
            return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    router.post('/ai-suggest', async (req, res) => {
        const body = (req.body || {});
        if (req.user?.institute_id) {
            await (0, shared_core_1.assertInstituteHasTokens)(supabase, req.user.institute_id);
        }
        const role = body.role?.trim() || 'Software Developer';
        const skills = Array.isArray(body.skills) && body.skills.length ? body.skills.join(', ') : 'TypeScript, React, Node.js';
        const title = body.projectTitle?.trim() || `${role} Platform`;
        const client = body.projectClient?.trim() || body.companyName?.trim() || 'Enterprise Client';
        const exp = Number(body.experienceYears || 2);
        const city = body.city?.trim() || 'Bengaluru';
        const prompt = body.kind === 'project_details'
            ? `Write 3 concise, metric-driven bullet points (plain text, max 850 characters total) for a Naukri Project Details box.\nProject: ${title}\nClient: ${client}\nRole: ${role}\nExperience: ${exp} yrs\nSkills: ${skills}\nReturn ONLY the project description text.`
            : body.kind === 'resume_headline'
                ? `Write a single-line Naukri Resume Headline (120 to 230 characters, at least 5 words) for a ${role} with ${exp} years experience and skills: ${skills}. Return ONLY the headline text without quotes.`
                : `Write a crisp 4-sentence resume summary / Groq CV prompt (max 650 characters) for a ${role} in ${city} with ${exp} years experience and skills: ${skills}. Return ONLY the text.`;
        try {
            const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${env.GROQ_API_KEY}`,
                },
                body: JSON.stringify({
                    model: env.GROQ_MODEL,
                    temperature: 0.3,
                    messages: [{ role: 'user', content: prompt }],
                }),
            });
            if (!groqRes.ok) {
                return res.status(502).json({ error: `Groq error (${groqRes.status})` });
            }
            const data = (await groqRes.json());
            const text = (data.choices?.[0]?.message?.content || '').trim().slice(0, 950);
            const tokensUsed = data.usage?.total_tokens || 250;
            if (req.user?.institute_id) {
                await supabase.rpc('increment_institute_tokens', {
                    p_institute_id: req.user.institute_id,
                    p_tokens: tokensUsed,
                });
            }
            return res.json({ text });
        }
        catch (err) {
            return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    router.get('/download/:candidateId?', async (req, res) => {
        const candidateId = req.params.candidateId || req.user?.candidate_id;
        if (!candidateId)
            return res.status(400).json({ error: 'candidateId is required' });
        const { data: candData, error } = await supabase
            .from('candidates')
            .select('id, institute_id, locked_full_name, target_roles, base_cv_html')
            .eq('id', candidateId)
            .single();
        if (error || !candData)
            return res.status(404).json({ error: 'Candidate not found' });
        if (req.user?.role === 'INSTITUTE_ADMIN' && candData.institute_id !== req.user.institute_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (req.user?.role === 'INDIVIDUAL_USER' && candData.id !== req.user.candidate_id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (!candData.base_cv_html) {
            return res.status(400).json({ error: 'Master CV has not been generated yet' });
        }
        try {
            const pdfBuffer = await (0, pdfRenderer_service_1.renderHtmlToPdfBuffer)(candData.base_cv_html, `master_${candData.id}`);
            const cleanToken = (val) => val.trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
            const safeName = cleanToken(String(candData.locked_full_name || 'Candidate'));
            const primaryDomain = Array.isArray(candData.target_roles) && candData.target_roles[0]
                ? String(candData.target_roles[0])
                : 'Resume';
            const safeDomain = cleanToken(primaryDomain);
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${safeName}_${safeDomain}.pdf"`);
            return res.send(pdfBuffer);
        }
        catch (err) {
            return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
        }
    });
    return router;
}
//# sourceMappingURL=cv.routes.js.map