/**
 * ============================================================================
 * Self-Serve Employer Portal, Direct Jobs, Reverse-Recruiting Interviews &
 * Institute Verified Shortlist Share Links (`employer.routes.ts`)
 * ============================================================================
 * Designed to eliminate traditional enterprise ATS friction (no 6-month sales
 * cycles, no opaque pricing, no IT/HRIS setup, instant verified talent access).
 * ============================================================================
 */

import crypto from 'node:crypto';
import { Router, Response } from 'express';
import { AppEnv, SupabaseClient, hashPassword } from '@autoshortlist/shared-core';
import { AuthedRequest, SESSION_COOKIE_NAME, signSessionToken } from '../middleware/auth';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'sharklasers.com',
  'trashmail.com',
  'throwawaymail.com',
  'fakeinbox.com',
]);

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'protonmail.com',
  'proton.me',
  'rediffmail.com',
]);

function extractDomain(email: string): string {
  const parts = email.trim().toLowerCase().split('@');
  return parts.length === 2 ? parts[1] : '';
}

function issueAuthCookies(res: Response, env: AppEnv, user: {
  id: string;
  email: string;
  role: 'EMPLOYER_USER';
  employer_id: string;
}) {
  const token = signSessionToken({ uid: user.id, role: user.role }, env.SESSION_SECRET);
  const jwtSecret = process.env.JWT_SECRET || 'change-me-in-production';
  const b64u = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const jwtHeader = b64u({ alg: 'HS256', typ: 'JWT' });
  const jwtPayload = b64u({
    id: user.id,
    email: user.email,
    role: user.role,
    institute_id: null,
    candidate_id: null,
    employer_id: user.employer_id,
    must_change_password: false,
    exp: Math.floor(Date.now() / 1000) + 7 * 86400,
  });
  const jwtSig = crypto
    .createHmac('sha256', jwtSecret)
    .update(`${jwtHeader}.${jwtPayload}`)
    .digest('base64url');
  const rustJwt = `${jwtHeader}.${jwtPayload}.${jwtSig}`;

  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`,
    `as_token=${rustJwt}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`,
  ]);
}

export function createEmployerRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  // --------------------------------------------------------------------------
  // 1. PUBLIC: Live Work-Email Validation (Before Employer Signup)
  // --------------------------------------------------------------------------
  router.get('/check-email', async (req, res) => {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return res.json({ ok: true, valid: false, reason: 'Enter a valid work email address.' });
    }
    const domain = extractDomain(email);
    if (DISPOSABLE_DOMAINS.has(domain)) {
      return res.json({
        ok: true,
        valid: false,
        disposable: true,
        reason: 'Disposable email domains are blocked. Use a valid company or recruiter email.',
      });
    }

    const { data: existingUser } = await supabase
      .from('platform_users')
      .select('id')
      .eq('email', email)
      .limit(1);
    if (existingUser && existingUser.length > 0) {
      return res.json({
        ok: true,
        valid: false,
        exists: true,
        reason: 'An account with this email already exists. Please sign in instead.',
      });
    }

    const isCorporate = !FREE_WEBMAIL_DOMAINS.has(domain);
    return res.json({
      ok: true,
      valid: true,
      exists: false,
      domain,
      trustTier: isCorporate ? 'CORPORATE' : 'PERSONAL_REVIEW',
      message: isCorporate
        ? `Corporate domain (${domain}) — instant Verified Employer badge.`
        : 'Free webmail detected — instant access enabled with Pending Verification badge until Super Admin verifies.',
    });
  });

  // --------------------------------------------------------------------------
  // 2. PUBLIC: Self-Serve 60-Second Employer Signup (Zero IT Setup)
  // --------------------------------------------------------------------------
  router.post('/signup', async (req, res) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const companyName = String(b.companyName || '').trim();
    const contactName = String(b.contactName || '').trim();
    const workEmail = String(b.workEmail || '').trim().toLowerCase();
    const password = String(b.password || '').trim();
    const companyWebsite = String(b.companyWebsite || '').trim() || null;
    const contactPhone = String(b.contactPhone || '').trim() || null;
    const companySize = String(b.companySize || '11-50').trim();
    const industry = String(b.industry || 'Technology & SaaS').trim();
    const city = String(b.city || 'Bengaluru').trim();
    const country = String(b.country || 'India').trim();
    const gstOrCin = String(b.gstOrCin || '').trim() || null;

    if (companyName.length < 2) return res.status(400).json({ error: 'Company name must be at least 2 characters.' });
    if (contactName.length < 2) return res.status(400).json({ error: 'Contact full name must be at least 2 characters.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(workEmail)) {
      return res.status(400).json({ error: 'Enter a valid work email address.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    const domain = extractDomain(workEmail);
    if (DISPOSABLE_DOMAINS.has(domain)) {
      return res.status(400).json({ error: 'Disposable email addresses are not allowed for employer accounts.' });
    }

    const { data: existingUser } = await supabase
      .from('platform_users')
      .select('id')
      .eq('email', workEmail)
      .limit(1);
    if (existingUser && existingUser.length > 0) {
      return res.status(409).json({ error: 'This email is already registered in JobScout. Please sign in.' });
    }

    const isCorporate = !FREE_WEBMAIL_DOMAINS.has(domain);
    const domainTrustTier = isCorporate ? 'CORPORATE' : 'PERSONAL_REVIEW';
    const verificationStatus = isCorporate ? 'VERIFIED' : 'PENDING_VERIFICATION';

    const { data: emp, error: empErr } = await supabase
      .from('employers')
      .insert({
        company_name: companyName,
        work_email: workEmail,
        company_domain: domain,
        company_website: companyWebsite,
        contact_name: contactName,
        contact_phone: contactPhone,
        company_size: companySize,
        industry,
        city,
        country,
        gst_or_cin: gstOrCin,
        verification_status: verificationStatus,
        domain_trust_tier: domainTrustTier,
        plan_tier: 'FREE_SELF_SERVE',
      })
      .select('*')
      .single();

    if (empErr || !emp) {
      return res.status(400).json({ error: empErr?.message || 'Failed to register employer.' });
    }

    const passwordHash = await hashPassword(password);
    const { data: createdUser, error: userErr } = await supabase
      .from('platform_users')
      .insert({
        email: workEmail,
        password_hash: passwordHash,
        role: 'EMPLOYER_USER',
        employer_id: emp.id,
        must_reset_password: false,
        is_active: true,
      })
      .select('id, email, role, employer_id')
      .single();

    if (userErr || !createdUser) {
      await supabase.from('employers').delete().eq('id', emp.id);
      return res.status(500).json({ error: userErr?.message || 'Failed to create employer login.' });
    }

    issueAuthCookies(res, env, {
      id: createdUser.id,
      email: createdUser.email,
      role: 'EMPLOYER_USER',
      employer_id: emp.id,
    });

    return res.status(201).json({
      ok: true,
      role: 'EMPLOYER_USER',
      employer: emp,
    });
  });

  // --------------------------------------------------------------------------
  // 3. AUTHENTICATED ROUTES BELOW (Zero-Trust: Shortlists require login!)
  // --------------------------------------------------------------------------
  router.use(requireAuth);

  // Authenticated Institute Verified Shortlist Viewer (Employer / Institute / Super Admin only)
  router.get('/shortlists/public/:token', async (req: AuthedRequest, res) => {
    if (!['EMPLOYER_USER', 'INSTITUTE_ADMIN', 'FATHER_ADMIN'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Employer, Institute, or Super Admin login required to view verified shortlists.' });
    }
    const token = String(req.params.token || '').trim();
    if (!token) return res.status(400).json({ error: 'Invalid shortlist token' });

    const { data: sl, error } = await supabase
      .from('institute_shortlists')
      .select('*')
      .eq('share_token', token)
      .eq('is_active', true)
      .single();

    if (error || !sl) {
      return res.status(404).json({ error: 'Shortlist link not found or expired.' });
    }

    // Increment views count asynchronously
    await supabase
      .from('institute_shortlists')
      .update({ views_count: Number(sl.views_count || 0) + 1 })
      .eq('id', sl.id);

    const { data: inst } = await supabase
      .from('institutes')
      .select('id, name, granted_regions')
      .eq('id', sl.institute_id)
      .single();

    const candIds: string[] = Array.isArray(sl.candidate_ids) ? sl.candidate_ids : [];
    let candidates: Record<string, unknown>[] = [];
    if (candIds.length > 0) {
      const { data: rows } = await supabase
        .from('candidates')
        .select('id, locked_full_name, current_location, work_status, total_experience_years, notice_period, target_roles, approved_keywords, master_cv_score, existing_cv_score, l1_screening_status, l1_screening_domain, l1_screening_score')
        .in('id', candIds);
      candidates = (rows || []) as Record<string, unknown>[];
    } else {
      const { data: rows } = await supabase
        .from('candidates')
        .select('id, locked_full_name, current_location, work_status, total_experience_years, notice_period, target_roles, approved_keywords, master_cv_score, existing_cv_score, l1_screening_status, l1_screening_domain, l1_screening_score')
        .eq('institute_id', sl.institute_id)
        .limit(30);
      candidates = (rows || []) as Record<string, unknown>[];
    }

    return res.json({
      ok: true,
      shortlist: {
        id: sl.id,
        title: sl.title,
        roleFocus: sl.role_focus,
        viewsCount: Number(sl.views_count || 0) + 1,
        createdAt: sl.created_at,
        instituteName: inst?.name || 'JobScout Partner Institute',
      },
      candidates: candidates.map((c) => ({
        id: c.id,
        fullName: c.locked_full_name,
        location: c.current_location || 'India',
        workStatus: c.work_status || 'FRESHER',
        experienceYears: Number(c.total_experience_years || 0),
        noticePeriod: c.notice_period || 'Immediate',
        targetRoles: Array.isArray(c.target_roles) ? c.target_roles : [],
        skills: Array.isArray(c.approved_keywords) ? c.approved_keywords : [],
        atsScore: Number(c.master_cv_score || c.existing_cv_score || 0),
        l1Status: String(c.l1_screening_status || 'NOT_TAKEN'),
        l1Domain: c.l1_screening_domain ? String(c.l1_screening_domain) : null,
        l1Score: c.l1_screening_score != null ? Number(c.l1_screening_score) : null,
      })),
    });
  });

  async function resolveEmployerId(req: AuthedRequest): Promise<string | null> {
    if (req.user?.role === 'EMPLOYER_USER') {
      return req.user.employer_id || null;
    }
    if (req.user?.role === 'FATHER_ADMIN') {
      const requested = String(req.query.employerId || req.body?.employerId || '').trim();
      if (requested) return requested;
      const { data } = await supabase.from('employers').select('id').order('created_at', { ascending: false }).limit(1);
      return data && data[0] ? data[0].id : null;
    }
    return null;
  }

  // Employer Profile + Dashboard Stats
  router.get('/me', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });

    const [empRes, jobsRes, intRes, candRes] = await Promise.all([
      supabase.from('employers').select('*').eq('id', employerId).single(),
      supabase.from('employer_jobs').select('id, status').eq('employer_id', employerId),
      supabase.from('employer_interview_requests').select('id, status').eq('employer_id', employerId),
      supabase.from('candidates').select('id').eq('status', 'ACTIVE'),
    ]);

    if (empRes.error || !empRes.data) {
      return res.status(404).json({ error: 'Employer profile not found.' });
    }

    const jobs = (jobsRes.data || []) as Array<{ status: string }>;
    const interviews = (intRes.data || []) as Array<{ status: string }>;
    return res.json({
      ok: true,
      employer: empRes.data,
      stats: {
        openJobs: jobs.filter((j) => j.status === 'OPEN').length,
        totalJobs: jobs.length,
        interviewsRequested: interviews.length,
        interviewsAccepted: interviews.filter((i) => i.status === 'ACCEPTED' || i.status === 'SCHEDULED').length,
        hiredCount: interviews.filter((i) => i.status === 'HIRED').length,
        verifiedTalentCount: (candRes.data || []).length,
      },
    });
  });

  // Verified Talent Pool (Reverse Recruiting across Institutes + Direct B2C)
  router.get('/talent', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });

    const q = String(req.query.q || '').trim().toLowerCase();
    const city = String(req.query.city || '').trim().toLowerCase();
    const expBand = String(req.query.expBand || '').trim();
    const l1Only = String(req.query.l1Only || '').trim() === 'true';

    const [candRes, instRes, reqRes] = await Promise.all([
      supabase
        .from('candidates')
        .select('id, tenant_type, institute_id, locked_full_name, current_location, work_status, total_experience_years, notice_period, target_roles, approved_keywords, master_cv_score, existing_cv_score, l1_screening_status, l1_screening_domain, l1_screening_score, created_at')
        .eq('status', 'ACTIVE')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase.from('institutes').select('id, name'),
      supabase.from('employer_interview_requests').select('candidate_id, status').eq('employer_id', employerId),
    ]);

    const instMap = new Map<string, string>();
    for (const i of (instRes.data || []) as Array<{ id: string; name: string }>) {
      instMap.set(i.id, i.name);
    }
    const reqMap = new Map<string, string>();
    for (const r of (reqRes.data || []) as Array<{ candidate_id: string; status: string }>) {
      reqMap.set(r.candidate_id, r.status);
    }

    const list = ((candRes.data || []) as Array<Record<string, unknown>>)
      .map((c) => {
        const exp = Number(c.total_experience_years || 0);
        const roles = Array.isArray(c.target_roles) ? (c.target_roles as string[]) : [];
        const skills = Array.isArray(c.approved_keywords) ? (c.approved_keywords as string[]) : [];
        const atsScore = Number(c.master_cv_score || c.existing_cv_score || 0);
        const instId = c.institute_id ? String(c.institute_id) : null;
        return {
          id: String(c.id),
          fullName: String(c.locked_full_name || 'Candidate'),
          location: String(c.current_location || 'India'),
          workStatus: String(c.work_status || (exp > 0 ? 'EXPERIENCED' : 'FRESHER')),
          experienceYears: exp,
          noticePeriod: String(c.notice_period || 'Immediate'),
          targetRoles: roles,
          skills,
          atsScore,
          l1Status: String(c.l1_screening_status || 'NOT_TAKEN'),
          l1Domain: c.l1_screening_domain ? String(c.l1_screening_domain) : null,
          l1Score: c.l1_screening_score != null ? Number(c.l1_screening_score) : null,
          sourceLabel: instId ? instMap.get(instId) || 'Partner Institute' : 'Direct B2C',
          tenantType: String(c.tenant_type || 'INDIVIDUAL'),
          interviewStatus: reqMap.get(String(c.id)) || null,
        };
      })
      .filter((c) => {
        if (l1Only && c.l1Status !== 'PASSED') return false;
        if (q) {
          const hay = `${c.fullName} ${c.targetRoles.join(' ')} ${c.skills.join(' ')} ${c.sourceLabel}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (city && !c.location.toLowerCase().includes(city)) return false;
        if (expBand === '0-1' && c.experienceYears > 1) return false;
        if (expBand === '1-3' && (c.experienceYears < 1 || c.experienceYears > 3)) return false;
        if (expBand === '3-5' && (c.experienceYears < 3 || c.experienceYears > 5)) return false;
        if (expBand === '5+' && c.experienceYears < 5) return false;
        return true;
      });

    return res.json({ ok: true, candidates: list, total: list.length });
  });

  // Direct Jobs / Hiring Drives (Self-Serve 2-Minute Posting)
  router.get('/jobs', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });
    const { data, error } = await supabase
      .from('employer_jobs')
      .select('*')
      .eq('employer_id', employerId)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, jobs: data || [] });
  });

  router.post('/jobs', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });

    const b = (req.body || {}) as Record<string, unknown>;
    const title = String(b.title || '').trim();
    const skillsRaw = Array.isArray(b.skills)
      ? (b.skills as unknown[]).map((s) => String(s).trim()).filter(Boolean)
      : String(b.skills || '')
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    const experienceBand = String(b.experienceBand || '0-1').trim();
    const location = String(b.location || 'Remote / India').trim();
    const workMode = String(b.workMode || 'Hybrid').trim();
    const ctcRange = String(b.ctcRange || '').trim() || null;
    const openings = Math.max(1, Math.min(500, Number(b.openings) || 1));
    const description = String(b.description || '').trim() || null;

    if (title.length < 2) return res.status(400).json({ error: 'Job title is required.' });
    if (skillsRaw.length < 1) return res.status(400).json({ error: 'Enter at least 1 required skill.' });

    const { data, error } = await supabase
      .from('employer_jobs')
      .insert({
        employer_id: employerId,
        title,
        skills: skillsRaw,
        experience_band: experienceBand,
        location,
        work_mode: workMode,
        ctc_range: ctcRange,
        openings,
        description,
        status: 'OPEN',
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ ok: true, job: data });
  });

  router.patch('/jobs/:id', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });
    const status = String(req.body?.status || '').toUpperCase();
    if (!['OPEN', 'PAUSED', 'CLOSED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const { data, error } = await supabase
      .from('employer_jobs')
      .update({ status })
      .eq('id', req.params.id)
      .eq('employer_id', employerId)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, job: data });
  });

  // Employer Interview Requests (1-Click Request Interview + Pipeline Tracking)
  router.get('/interviews', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });

    const { data: rows, error } = await supabase
      .from('employer_interview_requests')
      .select('*')
      .eq('employer_id', employerId)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });

    const candIds = [...new Set((rows || []).map((r: { candidate_id: string }) => r.candidate_id))];
    const candMap = new Map<string, { locked_full_name: string; current_location: string; email: string }>();
    if (candIds.length > 0) {
      const { data: cands } = await supabase
        .from('candidates')
        .select('id, locked_full_name, current_location, email')
        .in('id', candIds);
      for (const c of (cands || []) as Array<{ id: string; locked_full_name: string; current_location: string; email: string }>) {
        candMap.set(c.id, c);
      }
    }

    return res.json({
      ok: true,
      interviews: (rows || []).map((r: Record<string, unknown>) => {
        const c = candMap.get(String(r.candidate_id));
        return {
          ...r,
          candidateName: c?.locked_full_name || 'Candidate',
          candidateLocation: c?.current_location || 'India',
          candidateEmail: r.status === 'ACCEPTED' || r.status === 'SCHEDULED' || r.status === 'HIRED' ? c?.email || null : null,
        };
      }),
    });
  });

  router.post('/interviews', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });

    const b = (req.body || {}) as Record<string, unknown>;
    const candidateId = String(b.candidateId || '').trim();
    const roleTitle = String(b.roleTitle || '').trim();
    const ctcOffered = String(b.ctcOffered || '').trim() || null;
    const interviewMode = String(b.interviewMode || 'Video Call').trim();
    const proposedSlot = String(b.proposedSlot || '').trim() || null;
    const message = String(b.message || '').trim() || null;
    const jobId = String(b.jobId || '').trim() || null;

    if (!candidateId || roleTitle.length < 2) {
      return res.status(400).json({ error: 'Candidate and role title are required.' });
    }

    const { data, error } = await supabase
      .from('employer_interview_requests')
      .insert({
        employer_id: employerId,
        candidate_id: candidateId,
        job_id: jobId,
        role_title: roleTitle,
        ctc_offered: ctcOffered,
        interview_mode: interviewMode,
        proposed_slot: proposedSlot,
        message,
        status: 'REQUESTED',
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ ok: true, interview: data });
  });

  router.patch('/interviews/:id', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });
    const status = String(req.body?.status || '').toUpperCase();
    if (!['REQUESTED', 'ACCEPTED', 'SCHEDULED', 'HIRED', 'DECLINED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const { data, error } = await supabase
      .from('employer_interview_requests')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .eq('employer_id', employerId)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, interview: data });
  });

  // --------------------------------------------------------------------------
  // 5. INSTITUTE: Create & List Verified Shortlist Share Links
  // --------------------------------------------------------------------------
  router.get('/shortlists', async (req: AuthedRequest, res) => {
    if (!['INSTITUTE_ADMIN', 'FATHER_ADMIN'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Institute or Super Admin access required.' });
    }
    let q = supabase.from('institute_shortlists').select('*').order('created_at', { ascending: false });
    if (req.user?.role === 'INSTITUTE_ADMIN' && req.user.institute_id) {
      q = q.eq('institute_id', req.user.institute_id);
    }
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, shortlists: data || [] });
  });

  router.post('/shortlists', async (req: AuthedRequest, res) => {
    if (!['INSTITUTE_ADMIN', 'FATHER_ADMIN'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Institute or Super Admin access required.' });
    }
    const instituteId =
      req.user?.role === 'INSTITUTE_ADMIN' ? req.user.institute_id : String(req.body?.instituteId || '').trim();
    if (!instituteId) return res.status(400).json({ error: 'instituteId is required.' });

    const title = String(req.body?.title || 'Verified Job-Ready Talent Shortlist').trim();
    const roleFocus = String(req.body?.roleFocus || '').trim() || null;
    const candidateIds = Array.isArray(req.body?.candidateIds)
      ? (req.body.candidateIds as unknown[]).map((id) => String(id).trim()).filter(Boolean)
      : [];
    const shareToken = crypto.randomBytes(9).toString('base64url');

    const { data, error } = await supabase
      .from('institute_shortlists')
      .insert({
        institute_id: instituteId,
        share_token: shareToken,
        title,
        role_focus: roleFocus,
        candidate_ids: candidateIds,
        is_active: true,
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({
      ok: true,
      shortlist: data,
      sharePath: `/shortlist/${shareToken}`,
    });
  });

  // --------------------------------------------------------------------------
  // 6. SUPER ADMIN: Manage, Verify, Suspend & Create Employers
  // --------------------------------------------------------------------------
  router.get('/admin/list', async (req: AuthedRequest, res) => {
    if (!['FATHER_ADMIN', 'OPS_SUPPORT'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Super Admin access required.' });
    }
    const [empRes, jobsRes, intRes] = await Promise.all([
      supabase.from('employers').select('*').order('created_at', { ascending: false }),
      supabase.from('employer_jobs').select('employer_id, status'),
      supabase.from('employer_interview_requests').select('employer_id, status'),
    ]);
    if (empRes.error) return res.status(500).json({ error: empRes.error.message });

    const jobs = (jobsRes.data || []) as Array<{ employer_id: string; status: string }>;
    const interviews = (intRes.data || []) as Array<{ employer_id: string; status: string }>;

    const employers = ((empRes.data || []) as Array<Record<string, unknown>>).map((e) => {
      const id = String(e.id);
      return {
        ...e,
        openJobsCount: jobs.filter((j) => j.employer_id === id && j.status === 'OPEN').length,
        interviewsCount: interviews.filter((i) => i.employer_id === id).length,
        hiredCount: interviews.filter((i) => i.employer_id === id && i.status === 'HIRED').length,
      };
    });

    return res.json({ ok: true, employers });
  });

  router.patch('/admin/:id/status', async (req: AuthedRequest, res) => {
    if (!['FATHER_ADMIN', 'OPS_SUPPORT'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Super Admin access required.' });
    }
    const status = String(req.body?.verificationStatus || '').toUpperCase();
    if (!['VERIFIED', 'PENDING_VERIFICATION', 'SUSPENDED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid verificationStatus' });
    }
    const { data, error } = await supabase
      .from('employers')
      .update({ verification_status: status, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    // Sync platform_users is_active when suspended/re-verified
    await supabase
      .from('platform_users')
      .update({ is_active: status !== 'SUSPENDED' })
      .eq('employer_id', req.params.id);

    return res.json({ ok: true, employer: data });
  });

  router.post('/admin/create', async (req: AuthedRequest, res) => {
    if (req.user?.role !== 'FATHER_ADMIN') {
      return res.status(403).json({ error: 'Super Admin access required.' });
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const companyName = String(b.companyName || '').trim();
    const contactName = String(b.contactName || '').trim();
    const workEmail = String(b.workEmail || '').trim().toLowerCase();
    const password = String(b.password || '').trim() || `Emp#${crypto.randomBytes(4).toString('hex')}9`;
    const city = String(b.city || 'Bengaluru').trim();
    const industry = String(b.industry || 'Technology & SaaS').trim();
    const companySize = String(b.companySize || '51-200').trim();

    if (companyName.length < 2 || contactName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(workEmail)) {
      return res.status(400).json({ error: 'Valid company name, contact name, and work email are required.' });
    }

    const { data: dup } = await supabase.from('platform_users').select('id').eq('email', workEmail).limit(1);
    if (dup && dup.length > 0) {
      return res.status(409).json({ error: 'Email already exists in JobScout.' });
    }

    const domain = extractDomain(workEmail);
    const { data: emp, error: empErr } = await supabase
      .from('employers')
      .insert({
        company_name: companyName,
        work_email: workEmail,
        company_domain: domain,
        contact_name: contactName,
        city,
        industry,
        company_size: companySize,
        verification_status: 'VERIFIED',
        domain_trust_tier: FREE_WEBMAIL_DOMAINS.has(domain) ? 'PERSONAL_REVIEW' : 'CORPORATE',
        plan_tier: 'FREE_SELF_SERVE',
      })
      .select('*')
      .single();

    if (empErr || !emp) return res.status(400).json({ error: empErr?.message || 'Failed to create employer' });

    const passwordHash = await hashPassword(password);
    const { error: uErr } = await supabase.from('platform_users').insert({
      email: workEmail,
      password_hash: passwordHash,
      role: 'EMPLOYER_USER',
      employer_id: emp.id,
      must_reset_password: false,
      is_active: true,
    });
    if (uErr) {
      await supabase.from('employers').delete().eq('id', emp.id);
      return res.status(500).json({ error: uErr.message });
    }

    return res.status(201).json({
      ok: true,
      employer: emp,
      credentials: { email: workEmail, password },
    });
  });

  return router;
}
