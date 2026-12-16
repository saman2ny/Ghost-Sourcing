import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { AppEnv, CandidateRow, assertInstituteCanCreateCandidate, encryptVaultText } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

export interface SetupSessionState {
  sessionId: string;
  candidateId: string;
  module: 'naukri' | 'indeed';
  mode: 'CREATE_NEW_ACCOUNT' | 'CONNECT_EXISTING_ACCOUNT';
  status: string;
  prompt: {
    promptType: 'OTP' | 'CAPTCHA' | 'FIELD';
    label: string;
    options?: string[];
    expiresInSec: number;
    requestedAt: string;
  } | null;
  debugScreenshotPath?: string | null;
  error?: string | null;
  updatedAt: string;
}

export function createPortalSetupRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  redis: Redis,
  queues: { naukri: Queue; indeed: Queue }
): Router {
  const router = Router();

  router.post('/:module/start', async (req: AuthedRequest, res) => {
    const mod = String(req.params.module || '').toLowerCase();
    if (mod !== 'naukri' && mod !== 'indeed') {
      return res.status(400).json({ error: 'module must be naukri or indeed' });
    }

    const body = (req.body || {}) as {
      candidateId?: string;
      lockedFullName?: string;
      currentLocation?: string;
      targetRoles?: string[];
      approvedKeywords?: string[];
      targetRegions?: string[];
      mode?: 'CREATE_NEW_ACCOUNT' | 'CONNECT_EXISTING_ACCOUNT';
      portalEmail?: string;
      portalPassword?: string;
      phone?: string;
      workStatus?: 'FRESHER' | 'EXPERIENCED';
      totalExperienceYears?: number;
      currentCtc?: string;
      expectedCtc?: string;
      noticePeriod?: string;
      desiredJobType?: string[];
      desiredEmploymentType?: string[];
      preferredShift?: string;
      companyName?: string;
      designation?: string;
      degree?: string;
      university?: string;
      passingYear?: string;
      projectTitle?: string;
      projectClient?: string;
      projectStatus?: 'In progress' | 'Finished';
      projectFromYear?: string;
      projectFromMonth?: string;
      projectDetails?: string;
      profileSummary?: string;
      itSkillName?: string;
      itSkillExpYears?: string;
      gender?: string;
      dob?: string;
      languages?: string;
      currentIndustry?: string;
      department?: string;
      roleCategory?: string;
      preferredAnnualSalary?: string;
    };

    let candidateId =
      req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : body.candidateId;

    if (!candidateId && req.user?.role === 'INSTITUTE_ADMIN') {
      const instituteId = req.user.institute_id;
      if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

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
        const institute = await assertInstituteCanCreateCandidate(supabase, instituteId);
        const targetRoles = Array.isArray(body.targetRoles) && body.targetRoles.length
          ? body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
          : ['Software Engineer'];
        const approvedKeywords = Array.isArray(body.approvedKeywords) && body.approvedKeywords.length
          ? body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean)
          : ['JavaScript', 'SQL'];
        const targetRegions = Array.isArray(body.targetRegions) && body.targetRegions.length
          ? body.targetRegions.map((r) => String(r).trim()).filter(Boolean)
          : institute.granted_regions || ['India'];
        const grantedModules = (institute.granted_modules || []).includes(mod as 'naukri' | 'indeed')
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
      } catch (err) {
        return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    }

    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const mode =
      body.mode === 'CONNECT_EXISTING_ACCOUNT'
        ? 'CONNECT_EXISTING_ACCOUNT'
        : 'CREATE_NEW_ACCOUNT';

    const { data: candData, error: candErr } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', candidateId)
      .single();

    if (candErr || !candData) return res.status(404).json({ error: 'Candidate not found' });
    const cand = candData as CandidateRow;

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
        const instMods = (inst?.granted_modules || []) as string[];
        if (!instMods.includes(mod)) {
          return res.status(403).json({ error: `Module ${mod} is not granted for this institute` });
        }
        const nextMods = [...new Set([...(cand.granted_modules || []), mod])];
        await supabase.from('candidates').update({ granted_modules: nextMods }).eq('id', cand.id);
        cand.granted_modules = nextMods as CandidateRow['granted_modules'];
      } else {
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
      ? await encryptVaultText(supabase, portalPassword, env.DB_ENCRYPTION_SECRET)
      : null;

    const patch: Record<string, unknown> = {};
    if (body.phone?.trim()) patch.phone = body.phone.trim();
    if (body.workStatus === 'FRESHER' || body.workStatus === 'EXPERIENCED') {
      patch.work_status = body.workStatus;
    }
    if (body.totalExperienceYears !== undefined) {
      patch.total_experience_years = Number(body.totalExperienceYears) || 0;
    }
    if (body.currentCtc !== undefined) patch.current_ctc = body.currentCtc.trim() || null;
    if (body.expectedCtc !== undefined) patch.expected_ctc = body.expectedCtc.trim() || null;
    if (body.noticePeriod !== undefined) patch.notice_period = body.noticePeriod.trim() || null;

    if (mod === 'naukri') {
      patch.naukri_email = portalEmail;
      patch.encrypted_naukri_password = encryptedPortalPassword;
      patch.naukri_status = 'SETUP_IN_PROGRESS';
    } else {
      patch.indeed_email = portalEmail;
      patch.encrypted_indeed_password = encryptedPortalPassword;
      patch.indeed_status = 'SETUP_IN_PROGRESS';
    }

    const { error: updErr } = await supabase
      .from('candidates')
      .update(patch)
      .eq('id', candidateId);
    if (updErr) return res.status(500).json({ error: updErr.message });

    const sessionId = crypto.randomUUID();
    const sessionState: SetupSessionState = {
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
    await targetQueue.add(
      jobName,
      {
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
      },
      { priority: 1, removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } }
    );

    return res.status(202).json({ ok: true, sessionId, status: 'SETUP_IN_PROGRESS' });
  });

  router.get('/:sessionId/status', async (req: AuthedRequest, res) => {
    const raw = await redis.get(`setup:session:${req.params.sessionId}`);
    if (!raw) return res.status(404).json({ error: 'Setup session not found or expired' });
    const session = JSON.parse(raw) as SetupSessionState;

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

  router.get('/:sessionId/debug-screenshot', async (req: AuthedRequest, res) => {
    const raw = await redis.get(`setup:session:${req.params.sessionId}`);
    if (!raw) return res.status(404).json({ error: 'Setup session not found or expired' });
    const session = JSON.parse(raw) as SetupSessionState;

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

    const shotPath = session.debugScreenshotPath ? path.resolve(session.debugScreenshotPath) : '';
    if (!shotPath || !shotPath.startsWith('/tmp/') || !fs.existsSync(shotPath)) {
      return res.status(404).json({ error: 'No debug screenshot captured for this session' });
    }
    res.setHeader('Content-Type', 'image/png');
    return fs.createReadStream(shotPath).pipe(res);
  });

  router.post('/:sessionId/submit', async (req: AuthedRequest, res) => {
    const raw = await redis.get(`setup:session:${req.params.sessionId}`);
    if (!raw) return res.status(404).json({ error: 'Setup session not found or expired' });
    const session = JSON.parse(raw) as SetupSessionState;

    const value = String((req.body || {}).value || '').trim();
    if (!value) return res.status(400).json({ error: 'Response value is required' });

    session.prompt = null;
    session.status = 'SETUP_IN_PROGRESS';
    session.updatedAt = new Date().toISOString();
    await redis.set(`setup:session:${req.params.sessionId}`, JSON.stringify(session), 'EX', 900);
    await redis.publish(`setup:${req.params.sessionId}:answer`, JSON.stringify({ value }));
    console.log(`[portal-setup] otp submitted session=${req.params.sessionId} channel=setup:${req.params.sessionId}:answer len=${value.length}`);

    return res.json({ ok: true });
  });

  router.get('/naukri/profile/:candidateId', async (req: AuthedRequest, res) => {
    const candidateId =
      req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : req.params.candidateId;
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: cand, error } = await supabase
      .from('candidates')
      .select('id, institute_id, locked_full_name, email, phone, current_location, work_status, total_experience_years, current_ctc, expected_ctc, notice_period, target_roles, target_regions, approved_keywords, naukri_status, cv_rating_breakdown')
      .eq('id', candidateId)
      .single();

    if (error || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    return res.json({ candidate: cand, naukriProfile: (cand.cv_rating_breakdown as Record<string, unknown>)?.naukriProfile || null });
  });

  router.post('/naukri/profile/:candidateId/fetch', async (req: AuthedRequest, res) => {
    const candidateId =
      req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : req.params.candidateId;
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: cand, error } = await supabase
      .from('candidates')
      .select('id, institute_id, naukri_status')
      .eq('id', candidateId)
      .single();
    if (error || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (cand.naukri_status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Candidate is not connected to Naukri' });
    }

    const cacheKey = `autoshortlist:profile_fetch:${candidateId}`;
    await redis.set(cacheKey, JSON.stringify({ status: 'FETCHING' }), 'EX', 120).catch(() => {});
    await queues.naukri.add(
      'fetch-profile',
      { candidateId },
      { jobId: `fetch_profile_${candidateId}_${Date.now()}`, removeOnComplete: 50, removeOnFail: 50 }
    );

    // Wait up to 18s for worker-naukri to scrape /mnjuser/profile and return live data directly.
    const deadline = Date.now() + 18000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 700));
      const raw = await redis.get(cacheKey).catch(() => null);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as { status?: string; naukriProfile?: unknown; error?: string };
        if (parsed.status === 'DONE') {
          return res.json({ ok: true, naukriProfile: parsed.naukriProfile || null });
        }
        if (parsed.status === 'FAILED') {
          return res.status(502).json({ error: parsed.error || 'Failed to fetch Naukri profile' });
        }
      } catch { /* ignore */ }
    }
    return res.json({ ok: true, status: 'FETCHING', naukriProfile: null });
  });

  router.post('/naukri/profile-save', async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      candidateId?: string;
      naukriProfile?: {
        resumeHeadline?: string;
        profileSummary?: string;
        keySkills?: string[];
        employments?: Array<Record<string, unknown>>;
        educations?: Array<Record<string, unknown>>;
        itSkills?: Array<Record<string, unknown>>;
        projects?: Array<Record<string, unknown>>;
        careerProfile?: Record<string, unknown>;
        personalDetails?: Record<string, unknown>;
      };
    };

    const candidateId =
      req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : body.candidateId;
    if (!candidateId || !body.naukriProfile) {
      return res.status(400).json({ error: 'candidateId and naukriProfile are required' });
    }

    const { data: cand, error: fetchErr } = await supabase
      .from('candidates')
      .select('id, institute_id, naukri_status, cv_rating_breakdown, target_roles, target_regions, approved_keywords')
      .eq('id', candidateId)
      .single();

    if (fetchErr || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (cand.naukri_status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Complete Naukri Stage 1 registration & OTP verification before editing Stage 2 profile' });
    }

    const nextBreakdown = {
      ...((cand.cv_rating_breakdown as Record<string, unknown>) || {}),
      naukriProfile: body.naukriProfile,
    };

    const career = (body.naukriProfile.careerProfile || {}) as {
      preferredRoles?: string[];
      preferredLocations?: string[];
    };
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

    if (updErr) return res.status(500).json({ error: updErr.message });

    if (cand.naukri_status === 'ACTIVE') {
      await queues.naukri.add('profile-sync', { candidateId }, { removeOnComplete: { count: 20 } }).catch(() => {});
    }

    return res.json({ ok: true, naukriProfile: body.naukriProfile });
  });

  router.get('/indeed/profile/:candidateId', async (req: AuthedRequest, res) => {
    const candidateId =
      req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : req.params.candidateId;
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: cand, error } = await supabase
      .from('candidates')
      .select('id, institute_id, locked_full_name, email, phone, current_location, target_roles, target_regions, approved_keywords, indeed_status, base_cv_html, cv_rating_breakdown')
      .eq('id', candidateId)
      .single();

    if (error || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    return res.json({
      candidate: cand,
      indeedProfile: (cand.cv_rating_breakdown as Record<string, unknown>)?.indeedProfile || null,
    });
  });

  router.post('/indeed/profile-save', async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      candidateId?: string;
      indeedProfile?: {
        contact?: Record<string, unknown>;
        sourcingStatus?: 'OPT_IN' | 'OPT_OUT';
        preferences?: {
          jobTitles?: string[];
          minBasePay?: string;
          payPeriod?: string;
          commute?: string;
          remote?: string;
          jobTypes?: string[];
          workScheduleDays?: string;
          workScheduleShift?: string;
          relocation?: string;
          availableImmediately?: boolean;
        };
      };
    };

    const candidateId =
      req.user?.role === 'INDIVIDUAL_USER' ? req.user.candidate_id : body.candidateId;
    if (!candidateId || !body.indeedProfile) {
      return res.status(400).json({ error: 'candidateId and indeedProfile are required' });
    }

    const { data: cand, error: fetchErr } = await supabase
      .from('candidates')
      .select('id, institute_id, indeed_status, cv_rating_breakdown, target_roles')
      .eq('id', candidateId)
      .single();

    if (fetchErr || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (req.user?.role === 'INSTITUTE_ADMIN' && cand.institute_id !== req.user.institute_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (cand.indeed_status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Complete Indeed Stage 1 sign-in & verification before editing Stage 2 profile' });
    }

    const nextBreakdown = {
      ...((cand.cv_rating_breakdown as Record<string, unknown>) || {}),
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

    if (updErr) return res.status(500).json({ error: updErr.message });

    if (cand.indeed_status === 'ACTIVE') {
      await queues.indeed.add('profile-sync', { candidateId }, { removeOnComplete: { count: 20 } }).catch(() => {});
    }

    return res.json({ ok: true, indeedProfile: body.indeedProfile });
  });

  return router;
}
