import { Router } from 'express';
import crypto from 'crypto';
import { SupabaseClient } from '@supabase/supabase-js';
import { Job, Queue, QueueEvents } from 'bullmq';
import Redis from 'ioredis';
import {
  AppEnv,
  assertInstituteCanCreateCandidate,
  encryptVaultText,
} from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
import {
  INVITE_KEY_PREFIX,
  INVITE_LIST_PREFIX,
  InstituteInviteRecord,
} from './invite.routes';

const RECHARGE_REQUESTS_KEY = 'autoshortlist:token_recharge_requests';
const SEAT_TOPUP_REQUESTS_KEY = 'autoshortlist:seat_topup_requests';

export function createInstituteRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  queues: { naukri: Queue; indeed: Queue },
  redis: Redis
): Router {
  const router = Router();

  router.get('/overview', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const [instRes, studentsPrimary] = await Promise.all([
      supabase.from('institutes').select('*').eq('id', instituteId).single(),
      supabase
        .from('candidates')
        .select('id, locked_full_name, email, phone, current_location, work_status, total_experience_years, current_ctc, expected_ctc, notice_period, granted_modules, target_roles, approved_keywords, existing_cv_score, master_cv_score, base_cv_html, status, naukri_status, indeed_status, global_status, auto_apply_paused, created_at')
        .eq('institute_id', instituteId)
        .order('created_at', { ascending: false }),
    ]);

    let studentsData = studentsPrimary.data;
    if (studentsPrimary.error) {
      const fallback = await supabase
        .from('candidates')
        .select('id, locked_full_name, email, phone, current_location, granted_modules, target_roles, approved_keywords, existing_cv_score, master_cv_score, base_cv_html, status, auto_apply_paused, created_at')
        .eq('institute_id', instituteId)
        .order('created_at', { ascending: false });
      studentsData = fallback.data as typeof studentsData;
    }

    const students = (studentsData || []) as Array<{ id: string; locked_full_name: string }>;
    const studentIds = students.map((s) => s.id);
    const nameMap = new Map(students.map((s) => [s.id, s.locked_full_name]));

    let applications: Array<{
      id: string;
      candidate_id: string;
      candidate_name?: string;
      module: string;
      title: string;
      company: string | null;
      url: string;
      status: string;
      fit_score: number | null;
      applied_at: string;
    }> = [];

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

    const statsByStudent = new Map<string, { dispatched: number; applied: number; external: number; failed: number; lastRunAt: string | null }>();
    const portalStats = new Map<string, { applied: number; external: number; failed: number; lastRunAt: string | null }>();
    for (const app of applications) {
      const curr = statsByStudent.get(app.candidate_id) || { dispatched: 0, applied: 0, external: 0, failed: 0, lastRunAt: null };
      curr.dispatched += 1;
      if (app.status === 'APPLIED') curr.applied += 1;
      else if (app.status === 'EXTERNAL_REDIRECT') curr.external += 1;
      else if (app.status === 'FAILED') curr.failed += 1;
      if (!curr.lastRunAt) curr.lastRunAt = app.applied_at;
      statsByStudent.set(app.candidate_id, curr);

      const modKey = `${app.candidate_id}:${app.module}`;
      const pCurr = portalStats.get(modKey) || { applied: 0, external: 0, failed: 0, lastRunAt: null };
      if (app.status === 'APPLIED') pCurr.applied += 1;
      else if (app.status === 'EXTERNAL_REDIRECT') pCurr.external += 1;
      else if (app.status === 'FAILED') pCurr.failed += 1;
      if (!pCurr.lastRunAt) pCurr.lastRunAt = app.applied_at;
      portalStats.set(modKey, pCurr);
    }

    const studentIdSet = new Set(studentIds);
    const liveQueueState = new Map<string, { state: string; jobId: string; failReason?: string; updatedAt?: number; scouted?: number | null; finishedAt?: string | null }>();
    const statePriority: Record<string, number> = { RUNNING: 4, QUEUED: 3, COMPLETED: 2, FAILED: 2, IDLE: 0 };

    async function inspectQueue(mod: 'naukri' | 'indeed', q: Queue) {
      const [activeJobs, waitingJobs, failedJobs, completedJobs] = await Promise.all([
        q.getJobs(['active'], 0, 10).catch(() => []),
        q.getJobs(['waiting', 'delayed'], 0, 15).catch(() => []),
        q.getJobs(['failed'], 0, 10).catch(() => []),
        q.getJobs(['completed'], 0, 10).catch(() => []),
      ]);
      const buckets: Array<[string, typeof activeJobs]> = [
        ['RUNNING', activeJobs],
        ['QUEUED', waitingJobs],
        ['FAILED', failedJobs],
        ['COMPLETED', completedJobs],
      ];
      for (const [mapped, jobs] of buckets) {
        for (const j of jobs) {
          if (!j || j.name !== 'apply-run') continue;
          const cid = String((j.data as { candidateId?: string })?.candidateId || '');
          if (!studentIdSet.has(cid)) continue;
          const key = `${cid}:${mod}`;
          const prev = liveQueueState.get(key);
          const ts = j.finishedOn || j.processedOn || j.timestamp || 0;
          const rv = (j.returnvalue || {}) as { scouted?: number; applied?: number; halted?: string };
          // Pick the single most recent run across completed+failed (and active/waiting) by timestamp.
          // Recency is primary so a newer completed run replaces an older failed run.
          const isNewer = !prev
            || ts > (prev.updatedAt || 0)
            || (ts === (prev.updatedAt || 0) && (statePriority[mapped] || 0) > (statePriority[prev.state] || 0));
          if (isNewer) {
            liveQueueState.set(key, {
              state: mapped,
              jobId: String(j.id || ''),
              failReason: j.failedReason || (rv.halted ? `Halted: ${rv.halted}` : undefined),
              updatedAt: ts,
              scouted: typeof rv.scouted === 'number' ? rv.scouted : null,
              finishedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
            });
          }
        }
      }
    }

    if (studentIds.length > 0) {
      await Promise.all([inspectQueue('naukri', queues.naukri), inspectQueue('indeed', queues.indeed)]);
    }

    const buildPortalRun = (cid: string, mod: 'naukri' | 'indeed') => {
      const qInfo = liveQueueState.get(`${cid}:${mod}`);
      const pStats = portalStats.get(`${cid}:${mod}`) || { applied: 0, external: 0, failed: 0, lastRunAt: null };
      return {
        state: qInfo?.state || 'IDLE',
        jobId: qInfo?.jobId || null,
        failReason: qInfo?.failReason || null,
        scouted: qInfo?.scouted ?? null,
        finishedAt: qInfo?.finishedAt || null,
        ...pStats,
        lastRunAt: pStats.lastRunAt || qInfo?.finishedAt || null,
      };
    };

    const enrichedStudents = students.map((s) => ({
      ...s,
      stats: statsByStudent.get(s.id) || { dispatched: 0, applied: 0, external: 0, failed: 0, lastRunAt: null },
      portalRuns: {
        naukri: buildPortalRun(s.id, 'naukri'),
        indeed: buildPortalRun(s.id, 'indeed'),
      },
    }));

    const instituteData = instRes.data
      ? {
          ...instRes.data,
          candidates_created_count: students.length,
        }
      : instRes.data;

    if (instRes.data && Number(instRes.data.candidates_created_count) !== students.length) {
      supabase
        .from('institutes')
        .update({ candidates_created_count: students.length })
        .eq('id', instituteId)
        .then(() => {});
    }

    return res.json({
      institute: instituteData,
      students: enrichedStudents,
      applications,
    });
  });

  router.post('/students', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    try {
      const institute = await assertInstituteCanCreateCandidate(supabase, instituteId);
      const body = (req.body || {}) as {
        lockedFullName?: string;
        email?: string;
        phone?: string;
        currentLocation?: string;
        grantedModules?: string[];
        targetRegions?: string[];
        targetRoles?: string[];
        approvedKeywords?: string[];
        naukriPassword?: string;
        indeedPassword?: string;
        workStatus?: 'FRESHER' | 'EXPERIENCED';
        totalExperienceYears?: number;
        currentCtc?: string;
        expectedCtc?: string;
        noticePeriod?: string;
      };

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

      const allowedSet = new Set<string>(institute.granted_modules || []);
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

      const vaultPayload: Record<string, string> = {};
      if (body.naukriPassword) vaultPayload.naukri = body.naukriPassword;
      if (body.indeedPassword) vaultPayload.indeed = body.indeedPassword;

      const encryptedPassword = Object.keys(vaultPayload).length
        ? await encryptVaultText(supabase, JSON.stringify(vaultPayload), env.DB_ENCRYPTION_SECRET)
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
          work_status: body.workStatus === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED',
          total_experience_years: Number(body.totalExperienceYears) || 0,
          current_ctc: body.currentCtc?.trim() || null,
          expected_ctc: body.expectedCtc?.trim() || null,
          notice_period: body.noticePeriod?.trim() || null,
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

      if (error || !student) throw new Error(error?.message || 'Failed to create student');

      // Increment permanent candidate slot counter
      await supabase
        .from('institutes')
        .update({ candidates_created_count: institute.candidates_created_count + 1 })
        .eq('id', instituteId);

      return res.status(201).json({ student });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch('/students/:id', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const { data: existing, error: fetchErr } = await supabase
      .from('candidates')
      .select('id, institute_id, email, phone, current_location, target_roles, approved_keywords')
      .eq('id', req.params.id)
      .single();

    if (fetchErr || !existing) return res.status(404).json({ error: 'Candidate not found' });
    if (existing.institute_id !== instituteId) return res.status(403).json({ error: 'Forbidden' });

    const body = (req.body || {}) as {
      email?: string;
      phone?: string;
      currentLocation?: string;
      targetRoles?: string[];
      approvedKeywords?: string[];
    };

    const patch: Record<string, unknown> = {};
    if (typeof body.email === 'string' && body.email.trim()) patch.email = body.email.trim().toLowerCase();
    if (typeof body.phone === 'string') patch.phone = body.phone.trim() || null;
    if (typeof body.currentLocation === 'string' && body.currentLocation.trim()) patch.current_location = body.currentLocation.trim();
    if (Array.isArray(body.targetRoles) && body.targetRoles.length) {
      patch.target_roles = body.targetRoles.map((r) => String(r).trim()).filter(Boolean);
    }
    if (Array.isArray(body.approvedKeywords) && body.approvedKeywords.length) {
      patch.approved_keywords = body.approvedKeywords.map((k) => String(k).trim()).filter(Boolean);
    }

    const { data: student, error: updErr } = await supabase
      .from('candidates')
      .update(patch)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (updErr) return res.status(400).json({ error: updErr.message });
    return res.json({ ok: true, student });
  });

  router.get('/invites', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const tokens = await redis.lrange(`${INVITE_LIST_PREFIX}${instituteId}`, 0, 29);
    const invites: InstituteInviteRecord[] = [];
    for (const token of tokens) {
      const raw = await redis.get(`${INVITE_KEY_PREFIX}${token}`);
      if (raw) invites.push(JSON.parse(raw) as InstituteInviteRecord);
    }
    return res.json({ invites });
  });

  router.post('/invites', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    try {
      const institute = await assertInstituteCanCreateCandidate(supabase, instituteId);
      const instMods = ((institute.granted_modules || []) as string[]).filter(
        (m) => m === 'naukri' || m === 'indeed'
      );
      const body = (req.body || {}) as { label?: string; grantedModules?: string[] };
      const requested = Array.isArray(body.grantedModules)
        ? body.grantedModules.filter((m) => (instMods as string[]).includes(m))
        : instMods;
      const grantedModules = requested.length ? requested : instMods.length ? instMods : ['naukri', 'indeed'];

      const token = crypto.randomBytes(18).toString('hex');
      const invite: InstituteInviteRecord = {
        token,
        instituteId,
        instituteName: institute.name,
        grantedModules,
        label: String(body.label || '').trim(),
        createdBy: req.user?.email || 'institute-admin',
        createdAt: new Date().toISOString(),
        used: false,
        candidateId: null,
      };

      await redis.set(`${INVITE_KEY_PREFIX}${token}`, JSON.stringify(invite), 'EX', 604800);
      await redis.lpush(`${INVITE_LIST_PREFIX}${instituteId}`, token);
      await redis.ltrim(`${INVITE_LIST_PREFIX}${instituteId}`, 0, 29);

      return res.status(201).json({ ok: true, invite, invitePath: `/invite/${token}` });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot create invite' });
    }
  });

  router.post('/students/:id/auto-apply', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const mod = String((req.body || {}).module || req.query.module || '').toLowerCase();
    if (mod !== 'naukri' && mod !== 'indeed') {
      return res.status(400).json({ error: 'module must be naukri or indeed' });
    }

    const [{ data: inst }, { data: candidate, error: candErr }] = await Promise.all([
      supabase.from('institutes').select('id, name, status, tokens_used, token_limit, granted_modules').eq('id', instituteId).single(),
      supabase
        .from('candidates')
        .select('id, institute_id, locked_full_name, granted_modules, naukri_status, indeed_status, auto_apply_paused')
        .eq('id', req.params.id)
        .single(),
    ]);

    if (candErr || !candidate || candidate.institute_id !== instituteId) {
      return res.status(404).json({ error: 'Candidate not found in your institute' });
    }
    if (!inst || inst.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'Institute account is not active' });
    }
    if (Number(inst.tokens_used) >= Number(inst.token_limit)) {
      return res.status(402).json({ error: 'Institute AI token limit reached. Request a recharge.' });
    }
    if (candidate.auto_apply_paused) {
      return res.status(400).json({ error: 'Auto-apply is paused for this candidate' });
    }
    const candHasMod = ((candidate.granted_modules || []) as string[]).includes(mod);
    const instHasMod = ((inst.granted_modules || []) as string[]).includes(mod);
    if (!candHasMod && !instHasMod) {
      return res.status(403).json({ error: `${mod} module is not granted for this candidate` });
    }

    const portalStatus = mod === 'naukri' ? candidate.naukri_status : candidate.indeed_status;
    if (portalStatus !== 'ACTIVE') {
      return res.status(400).json({
        error: `${mod === 'naukri' ? 'Naukri' : 'Indeed'} is ${portalStatus || 'NOT_CONNECTED'}. Complete Setup ${mod === 'naukri' ? 'Naukri' : 'Indeed'} first.`,
      });
    }

    const targetQueue = mod === 'naukri' ? queues.naukri : queues.indeed;
    const job = await targetQueue.add(
      'apply-run',
      {
        candidateId: candidate.id,
        candidateName: candidate.locked_full_name,
        tenantType: 'INSTITUTE',
        instituteId,
        instituteName: inst.name,
        module: mod,
      },
      {
        jobId: `manual_${candidate.id}_${mod}_${Date.now()}`,
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      }
    );

    return res.json({ ok: true, jobId: job.id, module: mod, state: 'QUEUED' });
  });

  router.post('/students/:id/seed-session', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const job = await queues.naukri.add('session-seed', { candidateId: req.params.id, instituteId });
    return res.json({ ok: true, jobId: job.id });
  });

  router.post('/request-recharge', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const requestedTokens = Number((req.body || {}).requestedTokens || 500000);
    if (!Number.isFinite(requestedTokens) || requestedTokens <= 0) {
      return res.status(400).json({ error: 'requestedTokens must be a positive number' });
    }

    const { data: inst } = await supabase.from('institutes').select('name').eq('id', instituteId).single();
    const raw = await redis.get(RECHARGE_REQUESTS_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];

    const entry = {
      id: crypto.randomUUID(),
      tenantType: 'INSTITUTE',
      instituteId,
      tenantName: inst?.name || 'Institute',
      requesterEmail: req.user?.email || '',
      requestedTokens: Math.floor(requestedTokens),
      note: String((req.body || {}).note || '').trim(),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    list.unshift(entry);
    await redis.set(RECHARGE_REQUESTS_KEY, JSON.stringify(list.slice(0, 100)));
    return res.status(201).json({ ok: true, request: entry });
  });

  router.post('/request-seat-topup', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });

    const requestedSeats = Number((req.body || {}).requestedSeats || 25);
    if (!Number.isFinite(requestedSeats) || requestedSeats <= 0 || requestedSeats > 500) {
      return res.status(400).json({ error: 'requestedSeats must be between 1 and 500' });
    }

    const { data: inst } = await supabase
      .from('institutes')
      .select('name, max_candidates')
      .eq('id', instituteId)
      .single();

    const raw = await redis.get(SEAT_TOPUP_REQUESTS_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];

    const entry = {
      id: crypto.randomUUID(),
      instituteId,
      tenantName: inst?.name || 'Institute',
      requesterEmail: req.user?.email || '',
      currentMaxCandidates: inst?.max_candidates ?? 0,
      requestedSeats: Math.floor(requestedSeats),
      note: String((req.body || {}).note || '').trim(),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    list.unshift(entry);
    await redis.set(SEAT_TOPUP_REQUESTS_KEY, JSON.stringify(list.slice(0, 100)));
    return res.status(201).json({ ok: true, request: entry });
  });

  async function loadRunSnapshot(jobId: string, candidateId: string, module: 'naukri' | 'indeed') {
    const q = module === 'naukri' ? queues.naukri : queues.indeed;
    const job = await Job.fromId(q, jobId);
    if (!job) {
      return {
        status: 'NOT_FOUND',
        processed: 0,
        total: 0,
        currentStep: 'Run not found (it may have expired).',
        recentJobs: [] as Array<Record<string, unknown>>,
      };
    }
    const jobCandidateId = String((job.data as { candidateId?: string })?.candidateId || '');
    if (jobCandidateId && jobCandidateId !== candidateId) {
      return { status: 'FORBIDDEN', processed: 0, total: 0, currentStep: 'Forbidden', recentJobs: [] as Array<Record<string, unknown>> };
    }
    const state = await job.getState();
    const progress = (job.progress && typeof job.progress === 'object' ? (job.progress as Record<string, unknown>) : {}) as Record<string, unknown>;
    const recentJobs = Array.isArray(progress.recentJobs) ? (progress.recentJobs as Array<Record<string, unknown>>) : [];
    const status = state === 'active' ? 'RUNNING' : state === 'waiting' || state === 'delayed' ? 'QUEUED' : state === 'completed' ? 'COMPLETED' : state === 'failed' ? 'FAILED' : String(state).toUpperCase();
    const currentStep = typeof progress.currentStep === 'string'
      ? progress.currentStep
      : status === 'QUEUED'
        ? 'Queued...'
        : status === 'COMPLETED'
          ? 'Completed.'
          : status === 'FAILED'
            ? (job.failedReason || 'Failed.')
            : 'Running...';
    return {
      status,
      processed: Number(progress.processed || 0),
      total: Number(progress.total || 0),
      currentStep,
      recentJobs: recentJobs.slice(0, 5),
      jobId: String(job.id || jobId),
      finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
      failReason: job.failedReason || null,
    };
  }

  async function assertCandidateOwned(instituteId: string, candidateId: string) {
    const { data } = await supabase.from('candidates').select('id').eq('id', candidateId).eq('institute_id', instituteId).single();
    return Boolean(data?.id);
  }

  router.get('/runs/:ref/status', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });
    const candidateId = String(req.query.candidateId || '');
    const module = String(req.query.module || 'naukri') as 'naukri' | 'indeed';
    const ref = String(req.params.ref || '');
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });
    if (!['naukri', 'indeed'].includes(module)) return res.status(400).json({ error: 'Invalid module' });
    if (!(await assertCandidateOwned(instituteId, candidateId))) return res.status(404).json({ error: 'Candidate not found' });
    const snap = await loadRunSnapshot(ref, candidateId, module);
    if (snap.status === 'FORBIDDEN') return res.status(403).json({ error: 'Forbidden' });
    return res.json(snap);
  });

  router.get('/runs/:ref/stream', async (req: AuthedRequest, res) => {
    const instituteId = req.user?.institute_id;
    if (!instituteId) return res.status(400).json({ error: 'No institute linked to user' });
    const candidateId = String(req.query.candidateId || '');
    const module = String(req.query.module || 'naukri') as 'naukri' | 'indeed';
    const ref = String(req.params.ref || '');
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });
    if (!['naukri', 'indeed'].includes(module)) return res.status(400).json({ error: 'Invalid module' });
    if (!(await assertCandidateOwned(instituteId, candidateId))) return res.status(404).json({ error: 'Candidate not found' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => { closed = true; });

    const send = async () => {
      if (closed) return;
      const snap = await loadRunSnapshot(ref, candidateId, module);
      if (snap.status === 'FORBIDDEN') {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'Forbidden' })}\n\n`);
        res.end();
        closed = true;
        return;
      }
      res.write(`data: ${JSON.stringify(snap)}\n\n`);
      if (['COMPLETED', 'FAILED', 'NOT_FOUND'].includes(snap.status)) {
        res.end();
        closed = true;
      }
    };

    await send();
    const timer = setInterval(async () => {
      if (closed) { clearInterval(timer); return; }
      try { await send(); } catch { /* ignore */ }
      if (closed) clearInterval(timer);
    }, 2000);
  });

  return router;
}
