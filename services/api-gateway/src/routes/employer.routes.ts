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
import { AuthedRequest, SESSION_COOKIE_NAME, parseCookies, signSessionToken, verifySessionToken } from '../middleware/auth';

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

function toCompanySlug(name: string): string {
  return (name || 'company')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'company';
}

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
  // 2. PUBLIC SIGNUP DISABLED — B2B Employers are provisioned by Super Admin
  //    after Demo / Enquiry (matching enterprise ATS governance).
  // --------------------------------------------------------------------------
  router.post('/signup', (_req, res) => {
    return res.status(403).json({
      error: 'Employer accounts are provisioned by JobScout after verification. Please book a demo at /enquiry.',
    });
  });

  // --------------------------------------------------------------------------
  // 2B. BRANDED COMPANY CAREERS PORTAL (`GET /api/employer/careers/:slug`)
  //     Adapts per-employer governance:
  //     - PUBLIC_BROWSE_LOGIN_APPLY (default): Visitors browse open jobs freely;
  //       clicking Apply & Start L1 requires login (`POST /careers/:slug/apply`).
  //     - LOGIN_REQUIRED: Strict companies require login even to view roles.
  //     - Enforces `allowed_embed_origins` CSP `frame-ancestors` + embed key.
  // --------------------------------------------------------------------------
  router.get('/careers/:slug', async (req: AuthedRequest, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!/^[a-z0-9-]{2,80}$/.test(slug)) {
      return res.status(400).json({ error: 'Invalid company careers URL.' });
    }
    const q = String(req.query.q || '').trim().toLowerCase();
    const location = String(req.query.location || '').trim().toLowerCase();
    const expBand = String(req.query.expBand || '').trim();
    const providedKey = String(req.headers['x-embed-key'] || req.query.key || '').trim();

    const cookies = parseCookies(req.headers.cookie);
    const session = verifySessionToken(cookies[SESSION_COOKIE_NAME], env.SESSION_SECRET);

    const { data: allEmps, error: empErr } = await supabase
      .from('employers')
      .select('id, company_name, company_domain, company_website, city, country, industry, company_size, verification_status, careers_access_mode, allowed_embed_origins, embed_api_key, sso_mode')
      .neq('verification_status', 'SUSPENDED');
    if (empErr) return res.status(500).json({ error: empErr.message });

    const emp = ((allEmps || []) as Array<Record<string, unknown>>).find(
      (e) => toCompanySlug(String(e.company_name || '')) === slug || String(e.id) === slug
    );
    if (!emp) return res.status(404).json({ error: 'Company careers portal not found.' });

    const allowedOrigins = Array.isArray(emp.allowed_embed_origins)
      ? (emp.allowed_embed_origins as string[]).map((o) => String(o).trim().replace(/\/+$/, '')).filter(Boolean)
      : [];

    if (allowedOrigins.length > 0) {
      res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${allowedOrigins.join(' ')}`);
      const reqOrigin = String(req.headers.origin || '').trim().replace(/\/+$/, '');
      const isLocal = !reqOrigin || reqOrigin.startsWith('http://localhost:') || reqOrigin.startsWith('http://127.0.0.1:');
      const keyValid = Boolean(providedKey && emp.embed_api_key && providedKey === String(emp.embed_api_key));
      if (!isLocal && !allowedOrigins.includes(reqOrigin) && !keyValid) {
        return res.status(403).json({ error: 'Origin not whitelisted for this employer careers embed.' });
      }
    }

    const accessMode = String(emp.careers_access_mode || 'PUBLIC_BROWSE_LOGIN_APPLY');
    const ssoMode = String(emp.sso_mode || 'OPTIONAL');

    if (accessMode === 'LOGIN_REQUIRED' && !session) {
      return res.status(401).json({
        error: `${emp.company_name} requires sign-in to view open roles.`,
        loginRequired: true,
        company: {
          slug: toCompanySlug(String(emp.company_name || '')),
          name: emp.company_name,
          domain: emp.company_domain,
          ssoMode,
        },
      });
    }

    const { data: rawJobs, error: jErr } = await supabase
      .from('employer_jobs')
      .select('id, title, skills, experience_band, location, work_mode, ctc_range, openings, description, created_at')
      .eq('employer_id', String(emp.id))
      .eq('status', 'OPEN')
      .order('created_at', { ascending: false });
    if (jErr) return res.status(500).json({ error: jErr.message });

    const jobs = ((rawJobs || []) as Array<Record<string, unknown>>).filter((j) => {
      const skills = Array.isArray(j.skills) ? (j.skills as string[]) : [];
      if (q) {
        const hay = `${j.title || ''} ${skills.join(' ')} ${j.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (location && !String(j.location || '').toLowerCase().includes(location)) return false;
      if (expBand && String(j.experience_band || '') !== expBand) return false;
      return true;
    });

    return res.json({
      ok: true,
      authenticated: Boolean(session),
      accessMode,
      ssoMode,
      company: {
        id: emp.id,
        slug: toCompanySlug(String(emp.company_name || '')),
        name: emp.company_name,
        domain: emp.company_domain,
        website: emp.company_website,
        city: emp.city,
        country: emp.country,
        industry: emp.industry,
        companySize: emp.company_size,
        verificationStatus: emp.verification_status,
      },
      total: jobs.length,
      jobs,
    });
  });

  // --------------------------------------------------------------------------
  // 3. AUTHENTICATED ROUTES BELOW (Zero-Trust: Shortlists & Apply require login!)
  // --------------------------------------------------------------------------
  router.use(requireAuth);

  // Authenticated Institute Verified Shortlist Viewer (Employer / Institute / Super Admin only)
  router.get('/shortlists/public/:token', async (req: AuthedRequest, res) => {
    if (!['EMPLOYER_USER', 'INSTITUTE_ADMIN', 'FATHER_ADMIN'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Employer, Institute, or Super Admin login required to view verified shortlists.' });
    }
    const token = String(req.params.token || '').trim();
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(token)) {
      return res.status(400).json({ error: 'Invalid or tampered shortlist token.' });
    }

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

  // Update Employer Careers Embed, Access Mode & SSO Governance Settings
  router.patch('/embed-settings', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) return res.status(403).json({ error: 'Employer access required.' });

    const b = (req.body || {}) as Record<string, unknown>;
    const updates: Record<string, unknown> = {};

    if (b.careersAccessMode === 'PUBLIC_BROWSE_LOGIN_APPLY' || b.careersAccessMode === 'LOGIN_REQUIRED') {
      updates.careers_access_mode = b.careersAccessMode;
    }
    if (b.ssoMode === 'OPTIONAL' || b.ssoMode === 'CORPORATE_SSO_ONLY') {
      updates.sso_mode = b.ssoMode;
    }
    if (Array.isArray(b.allowedEmbedOrigins)) {
      updates.allowed_embed_origins = (b.allowedEmbedOrigins as unknown[])
        .map((o) => String(o || '').trim().replace(/\/+$/, ''))
        .filter((o) => /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(o))
        .slice(0, 10);
    }
    if (b.rotateKey === true) {
      updates.embed_api_key = `js_pub_${crypto.randomBytes(12).toString('hex')}`;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid embed settings provided.' });
    }

    const { data, error } = await supabase
      .from('employers')
      .update(updates)
      .eq('id', employerId)
      .select('id, company_name, careers_access_mode, allowed_embed_origins, embed_api_key, sso_mode')
      .single();

    if (error || !data) return res.status(500).json({ error: error?.message || 'Failed to update embed settings.' });
    return res.json({ ok: true, employer: data });
  });

  // Real Candidate Apply on Branded Company Careers Page -> Creates Pipeline Entry + Auto-Assigns L1 Assessment
  router.post('/careers/:slug/apply', async (req: AuthedRequest, res) => {
    const jobId = String(req.body?.jobId || '').trim();
    const candidateId = req.user?.candidate_id || String(req.body?.candidateId || '').trim();
    if (!jobId) return res.status(400).json({ error: 'jobId is required.' });
    if (!candidateId) {
      return res.status(400).json({ error: 'Sign in with a Candidate account to apply directly for this role.' });
    }

    const { data: job, error: jErr } = await supabase
      .from('employer_jobs')
      .select('id, employer_id, title, skills, ctc_range, status')
      .eq('id', jobId)
      .single();
    if (jErr || !job || job.status !== 'OPEN') {
      return res.status(404).json({ error: 'This job is no longer open.' });
    }

    const { data: emp } = await supabase
      .from('employers')
      .select('id, company_name')
      .eq('id', job.employer_id)
      .single();

    // Prevent duplicate applications for same (employer, candidate, job)
    const { data: existing } = await supabase
      .from('employer_interview_requests')
      .select('id, status')
      .eq('employer_id', job.employer_id)
      .eq('candidate_id', candidateId)
      .eq('job_id', job.id)
      .limit(1);
    if (existing && existing.length > 0) {
      return res.status(409).json({ error: `You already applied for ${job.title} (Status: ${existing[0].status}).` });
    }

    const { data: cand } = await supabase
      .from('candidates')
      .select('id, locked_full_name, email')
      .eq('id', candidateId)
      .single();

    // Infer L1 domain from job title/skills
    const hay = `${job.title} ${(Array.isArray(job.skills) ? job.skills.join(' ') : '')}`.toLowerCase();
    const domainKey = hay.includes('devops') || hay.includes('kubernetes') || hay.includes('docker') || hay.includes('cloud')
      ? 'devops'
      : hay.includes('react') || hay.includes('frontend') || hay.includes('angular')
        ? 'frontend_react'
        : hay.includes('data') || hay.includes('ml') || hay.includes('ai')
          ? 'data_ai_ml'
          : hay.includes('qa') || hay.includes('test') || hay.includes('playwright')
            ? 'qa_automation'
            : hay.includes('forward') || hay.includes('fde')
              ? 'forward_deployed'
              : 'backend_java_node';

    const domainLabels: Record<string, string> = {
      devops: 'DevOps, Cloud & SRE',
      frontend_react: 'Frontend (React & TypeScript)',
      backend_java_node: 'Backend (Java, Node.js & Databases)',
      data_ai_ml: 'Data, AI & ML Engineering',
      forward_deployed: 'Forward Deployed Engineer (FDE)',
      qa_automation: 'QA & Test Automation',
    };

    // 1. Record application in employer pipeline
    const { data: appRow, error: aErr } = await supabase
      .from('employer_interview_requests')
      .insert({
        employer_id: job.employer_id,
        candidate_id: candidateId,
        job_id: job.id,
        role_title: job.title,
        ctc_offered: job.ctc_range || null,
        interview_mode: 'L1 Technical Screening',
        message: 'Applied directly via Branded Company Careers Portal.',
        status: 'REQUESTED',
      })
      .select('*')
      .single();
    if (aErr) return res.status(500).json({ error: aErr.message });

    // 2. Auto-assign company-specific L1 Assessment invite linked to this candidate & job
    const shareToken = crypto.randomBytes(9).toString('base64url');
    await supabase.from('employer_l1_invites').insert({
      employer_id: job.employer_id,
      job_id: job.id,
      share_token: shareToken,
      company_name: emp?.company_name || 'Hiring Partner',
      role_title: job.title,
      domain_key: domainKey,
      domain_label: domainLabels[domainKey],
      candidate_id: candidateId,
      applicant_name: cand?.locked_full_name || null,
      applicant_email: cand?.email || req.user?.email || null,
      status: 'INVITED',
    });

    return res.status(201).json({
      ok: true,
      application: appRow,
      assessPath: `/assess/${shareToken}`,
    });
  });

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
      employer: {
        ...empRes.data,
        careers_slug: toCompanySlug(String(empRes.data.company_name || '')),
      },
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

  // --------------------------------------------------------------------------
  // 10. EMPLOYER AI COPILOT (`POST /api/employer/ai-assist`)
  //     Powers AI buttons across Talent Pool, Direct Jobs, Interview Pipeline,
  //     L1 Assessments, and Request Interview modal.
  // --------------------------------------------------------------------------
  router.post('/ai-assist', async (req: AuthedRequest, res) => {
    const employerId = await resolveEmployerId(req);
    if (!employerId) {
      return res.status(403).json({ error: 'Employer access required.' });
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const action = String(b.action || '').trim();

    const detectDomain = (text: string): { key: string; label: string; skills: string[]; questions: string[]; summary: string } => {
      const hay = text.toLowerCase();
      if (/(devops|sre|cloud|infra|kubernetes|k8s|docker|terraform|jenkins|ci\/cd|aws|azure|gcp|linux)/.test(hay)) {
        return {
          key: 'devops',
          label: 'DevOps, Cloud & SRE',
          skills: ['Docker', 'Kubernetes', 'AWS', 'Terraform', 'Jenkins', 'Linux', 'CI/CD', 'Prometheus'],
          questions: [
            'Walk through debugging a Kubernetes pod stuck in CrashLoopBackOff with Exit Code 137 in production.',
            'How do you handle Terraform state locking and safe rollbacks during a failed multi-region deploy?',
            'Explain how you investigate a server reporting 100% disk usage when du shows 40% used.',
          ],
          summary: 'Own CI/CD pipelines, container orchestration, infrastructure-as-code, observability, and zero-downtime cloud deployments.',
        };
      }
      if (/(react|frontend|front-end|angular|vue|next|typescript|ui|css|javascript)/.test(hay)) {
        return {
          key: 'frontend_react',
          label: 'Frontend (React & TypeScript)',
          skills: ['React', 'TypeScript', 'Next.js', 'HTML5/CSS3', 'REST APIs', 'State Management', 'Playwright', 'Web Performance'],
          questions: [
            'How do you prevent race conditions when rapid search typing triggers overlapping API calls?',
            'Explain why storing JWTs in HttpOnly cookies vs localStorage changes your XSS/CSRF posture.',
            'How would you profile and optimize a 15,000-row interactive data grid that janks on scroll?',
          ],
          summary: 'Build responsive, accessible, high-performance web applications with clean TypeScript architecture and strict component testing.',
        };
      }
      if (/(data|ai|ml|machine learning|llm|rag|python|analytics|nlp|gen ?ai)/.test(hay)) {
        return {
          key: 'data_ai_ml',
          label: 'Data, AI & ML Engineering',
          skills: ['Python', 'SQL', 'PyTorch', 'RAG / LLMs', 'PostgreSQL', 'Airflow', 'Pandas', 'FastAPI'],
          questions: [
            'Why is accuracy misleading on a 1% fraud dataset, and how do you tune PR-AUC thresholds?',
            'How do you prevent train/test data leakage when fitting feature scalers and encoders?',
            'Design a hybrid BM25 + vector RAG pipeline with citation grounding and latency budgets.',
          ],
          summary: 'Design reliable data pipelines, evaluation harnesses, and production AI/ML models with measurable accuracy and latency SLAs.',
        };
      }
      if (/(qa|test|sdet|automation|playwright|selenium|cypress|quality)/.test(hay)) {
        return {
          key: 'qa_automation',
          label: 'QA & Test Automation',
          skills: ['Playwright', 'TypeScript', 'API Testing', 'CI/CD Sharding', 'PostgreSQL', 'Contract Testing', 'Postman'],
          questions: [
            'How do you eliminate flaky end-to-end tests caused by shared database state in parallel CI runs?',
            'When do you choose API contract tests over full browser E2E suites?',
            'Walk through structuring deterministic locators and trace debugging in Playwright.',
          ],
          summary: 'Own automated E2E, API contract, and regression test suites integrated into CI pipelines to guarantee release quality.',
        };
      }
      if (/(forward deployed|fde|solutions|field|customer engineer|implementation)/.test(hay)) {
        return {
          key: 'forward_deployed',
          label: 'Forward Deployed Engineer (FDE)',
          skills: ['TypeScript', 'Python', 'SQL', 'REST/Webhooks', 'System Integration', 'Docker', 'Enterprise Security'],
          questions: [
            'How do you customize workflows for an enterprise customer without forking the core codebase?',
            'Design an idempotent 2M-row data migration with zero downtime and verifiable row checksums.',
            'How do you diagnose a silent webhook drop between a customer VPC and our SaaS ingestion endpoint?',
          ],
          summary: 'Partner directly with enterprise customers to architect integrations, ship production workflows, and turn field insights into core product.',
        };
      }
      return {
        key: 'backend_java_node',
        label: 'Backend (Java, Node & SQL)',
        skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'REST APIs', 'Docker', 'System Design', 'SQL Tuning'],
        questions: [
          'How do you prevent double-spend race conditions in a concurrent wallet debit using PostgreSQL?',
          'Explain composite index leftmost-prefix rules and how you diagnose an N+1 query bottleneck.',
          'Design a distributed rate limiter across 6 API pods with Redis and graceful degradation.',
        ],
        summary: 'Architect scalable backend APIs, relational data models, transactional workflows, and observable production microservices.',
      };
    };

    const ctcByBand = (band: string): string => {
      switch (band) {
        case '0-1': return '5 – 8 LPA';
        case '1-3': return '8 – 14 LPA';
        case '3-5': return '14 – 22 LPA';
        case '5-8': return '22 – 34 LPA';
        case '8+': return '35 – 55 LPA';
        default: return '6 – 12 LPA';
      }
    };

    if (action === 'job_draft') {
      const title = String(b.title || 'Software Engineer').trim();
      const expBand = String(b.experienceBand || '0-1').trim();
      const workMode = String(b.workMode || 'Hybrid').trim();
      const location = String(b.location || 'Bengaluru').trim();
      const d = detectDomain(title);
      const description = `${d.summary} Experience: ${expBand} yrs (${workMode} · ${location}). Interview process: Strict L1 Domain Screening (${d.label}) → 45-min Technical Deep-Dive → Final Hiring Manager Round.`;
      return res.json({
        ok: true,
        skills: d.skills.join(', '),
        ctcRange: ctcByBand(expBand),
        description,
        recommendedL1Domain: d.key,
      });
    }

    if (action === 'role_summary') {
      const { data: emp } = await supabase
        .from('employers')
        .select('company_name, industry, city, company_size')
        .eq('id', employerId)
        .single();

      const company = String(emp?.company_name || 'Our Company').trim();
      const industry = String(emp?.industry || 'Technology').trim();
      const companySize = String(emp?.company_size || '51-200').trim();
      const title = String(b.title || 'Software Engineer').trim();
      const expBand = String(b.experienceBand || '0-1').trim();
      const workMode = String(b.workMode || 'Hybrid').trim();
      const location = String(b.location || emp?.city || 'Bengaluru').trim();
      const ctcRange = String(b.ctcRange || '').trim() || ctcByBand(expBand);
      const openings = Math.max(1, Number(b.openings || 1));
      const style = String(b.style || 'short').trim().toLowerCase();
      const rawSkills = String(b.skills || '').trim();
      const d = detectDomain(`${title} ${rawSkills}`);
      const skillList = rawSkills
        ? rawSkills.split(',').map((s) => s.trim()).filter(Boolean)
        : d.skills.slice(0, 6);
      const stackText = skillList.join(', ');

      let summary = '';
      if (style === 'detailed') {
        summary = [
          `About ${company} (${industry} · ${companySize} team):`,
          `${company} is hiring ${openings} ${title}${openings > 1 ? 's' : ''} in ${location} (${workMode}) to accelerate our ${industry} engineering roadmap.`,
          ``,
          `What You Will Own:`,
          `• ${d.summary}`,
          `• Hands-on production delivery using ${stackText}.`,
          `• Collaborate across product, QA, and infrastructure to ship reliable, observable releases.`,
          ``,
          `Requirements & Compensation:`,
          `• Experience: ${expBand} yrs | Transparent CTC: ${ctcRange}.`,
          `• Core Stack: ${stackText}.`,
          ``,
          `Interview Process:`,
          `1. Strict L1 Domain Screening (${d.label}) → 2. Technical Deep-Dive → 3. Hiring Manager & Offer.`,
        ].join('\n');
      } else if (style === 'bullets') {
        summary = [
          `• Role: ${title} at ${company} (${industry}) — ${location} (${workMode})`,
          `• Mission: ${d.summary}`,
          `• Must-Have Skills: ${stackText}`,
          `• Experience & CTC: ${expBand} yrs | ${ctcRange} (${openings} opening${openings > 1 ? 's' : ''})`,
          `• Hiring Rounds: Strict L1 Check (${d.label}) → Technical Round → Final Discussion`,
        ].join('\n');
      } else if (style === 'startup') {
        summary = `Join ${company}'s fast-moving ${industry} team (${companySize} builders) as a ${title} in ${location} (${workMode}). High ownership from day one: ${d.summary.toLowerCase()} You'll ship daily with ${stackText}. Band: ${ctcRange} (${expBand} yrs). Fast 3-step loop starting with Strict L1 (${d.label}).`;
      } else if (style === 'enterprise') {
        summary = `${company} (${industry}, ${companySize} employees) invites applications for the position of ${title} (${expBand} yrs experience, ${workMode} – ${location}). The selected candidate will ${d.summary.toLowerCase()} Proficiency in ${stackText} is required. Compensation: ${ctcRange}. Selection comprises a standardized L1 Domain Assessment (${d.label}), panel technical evaluation, and leadership review.`;
      } else {
        // Default: 'short'
        summary = `${company} (${industry}) is hiring a ${title} (${expBand} yrs, ${workMode} · ${location}, ${ctcRange}). ${d.summary} Key stack: ${stackText}.`;
      }

      return res.json({
        ok: true,
        style,
        summary,
        companyName: company,
      });
    }

    if (action === 'pick_l1_domain') {
      const roleTitle = String(b.roleTitle || '').trim();
      const d = detectDomain(roleTitle);
      return res.json({
        ok: true,
        domainKey: d.key,
        domainLabel: d.label,
        rationale: `Matched "${roleTitle || 'role'}" to ${d.label} (covers ${d.skills.slice(0, 4).join(', ')}).`,
      });
    }

    if (action === 'invite_note') {
      const candidateName = String(b.candidateName || 'Candidate').trim();
      const roleTitle = String(b.roleTitle || 'Software Engineer').trim();
      const companyName = String(b.companyName || 'our engineering team').trim();
      const mode = String(b.interviewMode || 'Video Call').trim();
      const slot = String(b.proposedSlot || 'a mutually convenient slot this week').trim();
      const ctc = String(b.ctcOffered || '').trim();
      const note = `Hi ${candidateName}, we reviewed your verified JobScout profile and would love to invite you for a ${mode} interview for the ${roleTitle} role at ${companyName}.${ctc ? ` Transparent compensation band: ${ctc}.` : ''} Proposed slot: ${slot}. Looking forward to speaking with you!`;
      return res.json({ ok: true, note });
    }

    if (action === 'interview_questions') {
      const candidateName = String(b.candidateName || 'Candidate').trim();
      const roleTitle = String(b.roleTitle || 'Software Engineer').trim();
      const d = detectDomain(roleTitle);
      return res.json({
        ok: true,
        title: `AI L2 Interview Guide — ${candidateName} (${roleTitle})`,
        domainLabel: d.label,
        questions: d.questions,
        rubric: [
          'Verify hands-on debugging depth beyond textbook definitions.',
          'Check production failure reasoning, trade-offs, and rollback hygiene.',
          'Confirm clear communication and ownership of past project decisions.',
        ],
      });
    }

    if (action === 'candidate_brief') {
      const c = (b.candidate || {}) as Record<string, unknown>;
      const name = String(c.fullName || 'Candidate');
      const skills = Array.isArray(c.skills) ? c.skills.map(String) : [];
      const roles = Array.isArray(c.targetRoles) ? c.targetRoles.map(String) : [];
      const atsScore = Number(c.atsScore || 0);
      const l1Status = String(c.l1Status || 'NOT_TAKEN');
      const l1Score = c.l1Score != null ? Number(c.l1Score) : null;
      const d = detectDomain(`${roles.join(' ')} ${skills.join(' ')}`);

      const strengths: string[] = [];
      if (l1Status === 'PASSED') strengths.push(`Passed Strict L1 Screening (${l1Score ?? 0}/100) — verified real domain depth.`);
      if (atsScore >= 70) strengths.push(`Strong ATS CV Readiness (${atsScore}/100).`);
      if (skills.length > 0) strengths.push(`Core stack: ${skills.slice(0, 5).join(', ')}.`);
      if (strengths.length === 0) strengths.push(`Active ${String(c.sourceLabel || 'JobScout')} candidate ready for rapid L1 screening.`);

      const gaps: string[] = [];
      if (l1Status !== 'PASSED') gaps.push('Has not passed Strict L1 Domain Screening yet — assign an L1 check before scheduling L2.');
      if (atsScore < 60) gaps.push(`ATS CV score is ${atsScore}/100 — verify project depth during technical round.`);

      const verdict = l1Status === 'PASSED'
        ? `Strong Hire-Track Candidate (${d.label}) — Ready for L2 Interview`
        : `Screen First — Assign ${d.label} L1 Assessment before L2`;

      return res.json({
        ok: true,
        title: `AI Fit Brief — ${name}`,
        verdict,
        strengths,
        gaps,
        questions: d.questions,
      });
    }

    if (action === 'talent_match') {
      const candidates = Array.isArray(b.candidates) ? (b.candidates as Array<Record<string, unknown>>) : [];
      const query = String(b.query || '').trim().toLowerCase();

      const { data: openJobs } = await supabase
        .from('employer_jobs')
        .select('title, skills')
        .eq('employer_id', employerId)
        .eq('status', 'OPEN');

      const jobTokens = new Set<string>();
      for (const j of (openJobs || []) as Array<Record<string, unknown>>) {
        String(j.title || '').toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length > 2).forEach((w) => jobTokens.add(w));
        if (Array.isArray(j.skills)) {
          j.skills.forEach((s) => jobTokens.add(String(s).toLowerCase().trim()));
        }
      }
      if (query) {
        query.split(/[^a-z0-9+#.]+/).filter((w) => w.length > 1).forEach((w) => jobTokens.add(w));
      }

      const matches: Record<string, { score: number; reason: string }> = {};
      for (const c of candidates) {
        const id = String(c.id || '');
        const cSkills = (Array.isArray(c.skills) ? c.skills : []).map((s) => String(s).toLowerCase());
        const cRoles = (Array.isArray(c.targetRoles) ? c.targetRoles : []).map((r) => String(r).toLowerCase());
        const l1Status = String(c.l1Status || 'NOT_TAKEN');
        const l1Score = Number(c.l1Score || 0);
        const atsScore = Number(c.atsScore || 0);

        let overlap = 0;
        const matchedSkills: string[] = [];
        for (const sk of cSkills) {
          if (jobTokens.has(sk) || [...jobTokens].some((t) => sk.includes(t) || t.includes(sk))) {
            overlap++;
            matchedSkills.push(sk);
          }
        }
        const roleHit = cRoles.some((r) => [...jobTokens].some((t) => r.includes(t)));

        let score = 48;
        if (l1Status === 'PASSED') score += Math.min(30, Math.round(l1Score * 0.3));
        else if (l1Status === 'FAILED' || l1Status === 'DISQUALIFIED') score -= 18;
        score += Math.min(18, overlap * 6 + (roleHit ? 6 : 0));
        score += Math.min(10, Math.round(atsScore * 0.1));
        score = Math.max(15, Math.min(99, score));

        const parts: string[] = [];
        if (l1Status === 'PASSED') parts.push(`L1 Passed (${l1Score}/100)`);
        else parts.push('Needs L1 Check');
        if (matchedSkills.length > 0) parts.push(`Matches ${matchedSkills.slice(0, 3).join(', ')}`);
        else if (cSkills.length > 0) parts.push(`Skills: ${cSkills.slice(0, 2).join(', ')}`);

        matches[id] = { score, reason: parts.join(' · ') };
      }

      return res.json({ ok: true, matches });
    }

    return res.status(400).json({ error: `Unsupported AI assist action: ${action}` });
  });

  return router;
}
