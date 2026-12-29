/**
 * ============================================================================
 * Recruiter Swipe Deck (Pre-Match PII Redacted), Mutual Match Chat &
 * Interview Slot Booking with RFC 5545 .ics (`matches.routes.ts`)
 * ============================================================================
 * Mounted at `/api/v1/matches`.
 * Security guarantees:
 * - Pre-match recruiter deck NEVER exposes full_name, email, phone, photo_url,
 *   current employer, street address, or raw resume URL.
 * - Match chat & interview proposals are strictly gated to the two matched
 *   participants (`status IN ('matched', 'scheduled')`) with cross-tenant 403/404.
 * - Rate limits: chat 20/min/user, interview proposals 10/hr/user.
 * - Video meeting URLs strictly validated to `https://`.
 * ============================================================================
 */

import crypto from 'crypto';
import { Router, Response } from 'express';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
import { emitNotification } from '../services/notification.service';
import { generateInterviewIcs, stripCrlf } from '../services/icsGenerator.service';
import { resolveEntitlement } from '../services/entitlements.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function anonCandidateTag(candidateUserId: string): string {
  const hash = crypto.createHash('sha256').update(candidateUserId).digest('hex').slice(0, 6).toUpperCase();
  return `Candidate #${hash}`;
}

async function resolveEmployerOrgId(supabase: SupabaseClient, user: NonNullable<AuthedRequest['user']>): Promise<string | null> {
  if (user.employer_id) return user.employer_id;
  if (user.role === 'EMPLOYER_USER') {
    const { data } = await supabase
      .from('employers')
      .select('id')
      .eq('owner_user_id', user.id)
      .single();
    if (data?.id) return String(data.id);
  }
  return null;
}

export function createMatchesRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();
  router.use(requireAuth);

  // Enforce B2C plan RBAC on candidate match chat & interview booking endpoints:
  // Direct B2C accounts on Free or Starter receive 403 PLAN_UPGRADE_REQUIRED.
  router.use(async (req: AuthedRequest, res: Response, next) => {
    try {
      if (req.user?.role === 'INDIVIDUAL_USER' && !req.user.institute_id) {
        const ent = await resolveEntitlement(supabase, redis, {
          userId: req.user.id,
          role: req.user.role,
          instituteId: null,
          employerId: null,
        });
        const code = String(ent?.planCode || '');
        if (!code || code.startsWith('free') || code.startsWith('individual_starter')) {
          return res.status(403).json({
            error: 'Direct partner-employer chat and .ics interview booking require Individual Pro or Career Accelerator.',
            code: 'PLAN_UPGRADE_REQUIRED',
            currentPlan: code || 'unassigned',
          });
        }
      }
      return next();
    } catch {
      return res.status(503).json({ error: 'Unable to verify plan entitlement' });
    }
  });

  // Helper: verify participant access to a match (strict tenant/user isolation)
  async function loadAuthorizedMatch(req: AuthedRequest, matchId: string) {
    if (!UUID_RE.test(matchId)) return { errorStatus: 400, error: 'Invalid matchId.' } as const;
    const { data: match } = await supabase.from('matches').select('*').eq('id', matchId).single();
    if (!match) return { errorStatus: 404, error: 'Match not found.' } as const;

    const userId = req.user!.id;
    const employerOrgId = await resolveEmployerOrgId(supabase, req.user!);
    const isCandidate = String(match.candidate_user_id) === userId;
    const isRecruiter = Boolean(employerOrgId && String(match.employer_org_id) === employerOrgId);

    if (!isCandidate && !isRecruiter) {
      return { errorStatus: 403, error: 'Forbidden: you are not a participant in this match.' } as const;
    }
    return {
      match,
      actorRole: (isCandidate ? 'candidate' : 'recruiter') as 'candidate' | 'recruiter',
      employerOrgId,
    } as const;
  }

  // --------------------------------------------------------------------------
  // 1. RECRUITER SWIPE DECK (`GET /api/v1/matches/recruiter-deck`)
  //    Strictly redacts all PII until status IN ('matched', 'scheduled').
  // --------------------------------------------------------------------------
  router.get('/recruiter-deck', async (req: AuthedRequest, res: Response) => {
    const employerOrgId = await resolveEmployerOrgId(supabase, req.user!);
    if (!employerOrgId) {
      return res.status(403).json({ error: 'Recruiter/Employer access required.' });
    }
    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 25) || 25));

    const [{ data: pendingMatches }, { data: empJobs }] = await Promise.all([
      supabase
        .from('matches')
        .select('id, candidate_user_id, employer_org_id, job_id, status, created_at')
        .eq('employer_org_id', employerOrgId)
        .eq('status', 'pending_employer')
        .order('created_at', { ascending: false })
        .limit(limit),
      supabase
        .from('employer_jobs')
        .select('id, title, location, work_mode, ctc_range, skills')
        .eq('employer_id', employerOrgId),
    ]);

    const jobMap = new Map<string, Record<string, unknown>>();
    for (const j of (empJobs || []) as Array<Record<string, unknown>>) {
      jobMap.set(`emp:${j.id}`, j);
      jobMap.set(String(j.id), j);
    }

    const cards: Array<Record<string, unknown>> = [];
    for (const m of (pendingMatches || []) as Array<Record<string, unknown>>) {
      const candId = String(m.candidate_user_id);
      const { data: cand } = await supabase
        .from('candidates')
        .select('target_role, experience_years, primary_skills, current_city, notice_period_days, ats_score, l1_verified_score')
        .eq('user_id', candId)
        .single();

      const job = jobMap.get(String(m.job_id));
      // STRICT PRE-MATCH PII REDACTION: zero full_name, email, phone, photo_url, resume_url, street address
      cards.push({
        matchId: m.id,
        candidateUserId: candId,
        anonymousLabel: anonCandidateTag(candId),
        jobId: m.job_id,
        jobTitle: job ? String(job.title) : 'Open Role',
        targetRole: cand?.target_role ? String(cand.target_role) : 'Software Engineer',
        experienceYears: Number(cand?.experience_years ?? 0),
        skills: Array.isArray(cand?.primary_skills) ? cand.primary_skills.slice(0, 8) : [],
        cityHub: cand?.current_city ? String(cand.current_city).split(',')[0].trim() : 'India',
        noticePeriodDays: Number(cand?.notice_period_days ?? 30),
        atsScore: Number(cand?.ats_score ?? 0),
        l1Verified: Number(cand?.l1_verified_score ?? 0) >= 70,
        status: m.status,
        identityUnlocked: false,
        createdAt: m.created_at,
      });
    }

    return res.json({ ok: true, cards });
  });

  // Alias: GET /api/v1/recruiter/candidates/deck -> /recruiter-deck
  router.get('/candidates/deck', (req, res, next) => {
    req.url = '/recruiter-deck' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
    router(req, res, next);
  });

  // --------------------------------------------------------------------------
  // 2. RECRUITER SWIPE ACTION (`POST /api/v1/matches/employer-swipe`)
  // --------------------------------------------------------------------------
  router.post('/employer-swipe', async (req: AuthedRequest, res: Response) => {
    const employerOrgId = await resolveEmployerOrgId(supabase, req.user!);
    if (!employerOrgId) {
      return res.status(403).json({ error: 'Recruiter/Employer access required.' });
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const candidateUserId = String(b.candidateUserId || '').trim();
    const jobId = String(b.jobId || '').trim();
    const decision = String(b.decision || '').trim();

    if (!UUID_RE.test(candidateUserId) || !jobId || !['match', 'decline'].includes(decision)) {
      return res.status(400).json({ error: 'Valid candidateUserId (UUID), jobId, and decision (match|decline) are required.' });
    }

    const nextStatus = decision === 'match' ? 'matched' : 'declined';
    const tenantId = req.user!.employer_id || employerOrgId;

    const { data: match, error } = await supabase
      .from('matches')
      .upsert(
        {
          tenant_id: tenantId,
          candidate_user_id: candidateUserId,
          employer_org_id: employerOrgId,
          job_id: jobId,
          is_anonymous_until_match: true,
          status: nextStatus,
          matched_at: decision === 'match' ? new Date().toISOString() : null,
        },
        { onConflict: 'candidate_user_id,employer_org_id,job_id' }
      )
      .select('*')
      .single();

    if (error || !match) return res.status(500).json({ error: error?.message || 'Match update failed.' });

    if (decision === 'match') {
      const { data: emp } = await supabase.from('employers').select('company_name').eq('id', employerOrgId).single();
      const companyName = emp?.company_name ? String(emp.company_name) : 'Partner Employer';

      // Notify candidate (mutual match unlocked)
      await emitNotification(supabase, redis, {
        tenantId,
        recipientUserId: candidateUserId,
        audience: 'candidate',
        eventType: 'mutual_match',
        title: `It's a match with ${companyName}!`,
        body: `Your profile matched with ${companyName}. Open Match Chat to message the recruiter or pick an interview slot.`,
        actionUrl: `/matches?matchId=${match.id}`,
        entityType: 'match',
        entityId: String(match.id),
        dedupeKey: `mutual_match:cand:${match.id}`,
      });

      // Notify recruiter (identity now unlocked)
      await emitNotification(supabase, redis, {
        tenantId,
        recipientUserId: req.user!.id,
        audience: 'recruiter',
        eventType: 'mutual_match',
        title: 'Mutual match unlocked!',
        body: `You matched on ${jobId}. Candidate contact details and Match Chat are now unlocked.`,
        actionUrl: `/employer/matches?matchId=${match.id}`,
        entityType: 'match',
        entityId: String(match.id),
        dedupeKey: `mutual_match:rec:${match.id}`,
      });
    }

    return res.json({ ok: true, match });
  });

  // --------------------------------------------------------------------------
  // 3. LIST MUTUAL MATCHES (`GET /api/v1/matches`)
  // --------------------------------------------------------------------------
  router.get('/', async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const employerOrgId = await resolveEmployerOrgId(supabase, req.user!);
    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 25) || 25));

    let q = supabase
      .from('matches')
      .select('*')
      .in('status', ['matched', 'scheduled'])
      .order('matched_at', { ascending: false })
      .limit(limit);

    if (employerOrgId) {
      q = q.eq('employer_org_id', employerOrgId);
    } else {
      q = q.eq('candidate_user_id', userId);
    }

    const { data: rows, error } = await q;
    if (error) return res.status(500).json({ error: error.message });

    const enriched: Array<Record<string, unknown>> = [];
    for (const m of (rows || []) as Array<Record<string, unknown>>) {
      const [{ data: emp }, { data: candUser }, { data: candProfile }, { data: proposals }] = await Promise.all([
        supabase.from('employers').select('company_name, hq_city').eq('id', m.employer_org_id).single(),
        supabase.from('platform_users').select('full_name, email').eq('id', m.candidate_user_id).single(),
        supabase.from('candidates').select('target_role, current_city, experience_years, primary_skills').eq('user_id', m.candidate_user_id).single(),
        supabase.from('interview_proposals').select('*').eq('match_id', m.id).order('created_at', { ascending: false }).limit(5),
      ]);

      enriched.push({
        id: m.id,
        jobId: m.job_id,
        status: m.status,
        matchedAt: m.matched_at,
        companyName: emp?.company_name || 'Partner Employer',
        companyCity: emp?.hq_city || '',
        // Identity is unlocked because status IN ('matched', 'scheduled')
        candidate: {
          userId: m.candidate_user_id,
          fullName: candUser?.full_name || 'Candidate',
          email: candUser?.email || '',
          targetRole: candProfile?.target_role || '',
          city: candProfile?.current_city || '',
          experienceYears: Number(candProfile?.experience_years ?? 0),
          skills: Array.isArray(candProfile?.primary_skills) ? candProfile.primary_skills : [],
        },
        proposals: proposals || [],
      });
    }

    return res.json({ ok: true, matches: enriched });
  });

  // --------------------------------------------------------------------------
  // 4. MATCH CHAT (`GET / POST /api/v1/matches/:matchId/messages`)
  // --------------------------------------------------------------------------
  router.get('/:matchId/messages', async (req: AuthedRequest, res: Response) => {
    const auth = await loadAuthorizedMatch(req, String(req.params.matchId || ''));
    if ('errorStatus' in auth) return res.status(auth.errorStatus ?? 403).json({ error: auth.error });
    if (!['matched', 'scheduled'].includes(String(auth.match.status))) {
      return res.status(403).json({ error: 'Chat unlocks only after a mutual match.' });
    }

    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 50) || 50));
    const { data, error } = await supabase
      .from('match_messages')
      .select('id, match_id, sender_user_id, sender_role, body, created_at')
      .eq('match_id', auth.match.id)
      .order('created_at', { ascending: true })
      .limit(limit);

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, messages: data || [] });
  });

  router.post('/:matchId/messages', async (req: AuthedRequest, res: Response) => {
    const auth = await loadAuthorizedMatch(req, String(req.params.matchId || ''));
    if ('errorStatus' in auth) return res.status(auth.errorStatus ?? 403).json({ error: auth.error });
    if (!['matched', 'scheduled'].includes(String(auth.match.status))) {
      return res.status(403).json({ error: 'Chat unlocks only after a mutual match.' });
    }

    // Redis rate limit: 20 messages / min / user
    const rlKey = `match:rl:chat:${req.user!.id}`;
    try {
      const hits = await redis.incr(rlKey);
      if (hits === 1) await redis.expire(rlKey, 60);
      if (hits > 20) return res.status(429).json({ error: 'Too many messages sent. Please wait a moment.' });
    } catch { /* non-fatal */ }

    const rawBody = String((req.body as Record<string, unknown>)?.body || '').trim();
    if (rawBody.length < 1 || rawBody.length > 2000) {
      return res.status(400).json({ error: 'Message body must be between 1 and 2000 characters.' });
    }

    const { data: msg, error } = await supabase
      .from('match_messages')
      .insert({
        tenant_id: auth.match.tenant_id,
        match_id: auth.match.id,
        sender_user_id: req.user!.id,
        sender_role: auth.actorRole,
        body: rawBody,
      })
      .select('id, match_id, sender_user_id, sender_role, body, created_at')
      .single();

    if (error || !msg) return res.status(500).json({ error: error?.message || 'Failed to send message.' });

    // Notify counterparty (never include private chat body in logs/generic alert)
    let recipientUserId: string | null = null;
    if (auth.actorRole === 'recruiter') {
      recipientUserId = String(auth.match.candidate_user_id);
    } else {
      const { data: emp } = await supabase
        .from('employers')
        .select('owner_user_id')
        .eq('id', auth.match.employer_org_id)
        .single();
      recipientUserId = emp?.owner_user_id ? String(emp.owner_user_id) : null;
    }

    if (recipientUserId) {
      await emitNotification(supabase, redis, {
        tenantId: String(auth.match.tenant_id),
        recipientUserId,
        audience: auth.actorRole === 'recruiter' ? 'candidate' : 'recruiter',
        eventType: 'match_message',
        title: auth.actorRole === 'recruiter' ? 'New message from your matched recruiter' : 'New message from your matched candidate',
        body: 'Open Match Chat to read and reply.',
        actionUrl: auth.actorRole === 'recruiter' ? `/matches?matchId=${auth.match.id}` : `/employer/matches?matchId=${auth.match.id}`,
        entityType: 'match_message',
        entityId: String(msg.id),
        dedupeKey: `match_msg:${msg.id}`,
      });
    }

    return res.status(201).json({ ok: true, message: msg });
  });

  // --------------------------------------------------------------------------
  // 5. INTERVIEW PROPOSALS (`GET / POST /api/v1/matches/:matchId/interviews`)
  // --------------------------------------------------------------------------
  router.get('/:matchId/interviews', async (req: AuthedRequest, res: Response) => {
    const auth = await loadAuthorizedMatch(req, String(req.params.matchId || ''));
    if ('errorStatus' in auth) return res.status(auth.errorStatus ?? 403).json({ error: auth.error });
    if (!['matched', 'scheduled'].includes(String(auth.match.status))) {
      return res.status(403).json({ error: 'Interview scheduling unlocks only after a mutual match.' });
    }

    const { data, error } = await supabase
      .from('interview_proposals')
      .select('*')
      .eq('match_id', auth.match.id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, proposals: data || [] });
  });

  router.post('/:matchId/interviews', async (req: AuthedRequest, res: Response) => {
    const auth = await loadAuthorizedMatch(req, String(req.params.matchId || ''));
    if ('errorStatus' in auth) return res.status(auth.errorStatus ?? 403).json({ error: auth.error });
    if (!['matched', 'scheduled'].includes(String(auth.match.status))) {
      return res.status(403).json({ error: 'Interview scheduling unlocks only after a mutual match.' });
    }

    // Redis rate limit: 10 proposals / hour / user
    const rlKey = `match:rl:iv:${req.user!.id}`;
    try {
      const hits = await redis.incr(rlKey);
      if (hits === 1) await redis.expire(rlKey, 3600);
      if (hits > 10) return res.status(429).json({ error: 'Too many interview proposals this hour.' });
    } catch { /* non-fatal */ }

    const b = (req.body || {}) as Record<string, unknown>;
    const rawSlots = Array.isArray(b.slots)
      ? (b.slots as Array<Record<string, unknown>>)
      : [{ startsAt: b.startsAt, endsAt: b.endsAt }];
    if (rawSlots.length < 1 || rawSlots.length > 3) {
      return res.status(400).json({ error: 'Provide between 1 and 3 interview time slots.' });
    }

    const meetingMode = String(b.meetingMode || 'video').trim();
    if (!['video', 'phone', 'onsite'].includes(meetingMode)) {
      return res.status(400).json({ error: 'meetingMode must be video, phone, or onsite.' });
    }
    const locationOrUrl = b.meetingLocationOrUrl ? stripCrlf(b.meetingLocationOrUrl, 300) : null;
    if (meetingMode === 'video' && locationOrUrl && !locationOrUrl.startsWith('https://')) {
      return res.status(400).json({ error: 'Video meeting URL must start with https://.' });
    }
    const notes = b.notes ? String(b.notes).trim().slice(0, 500) : null;
    const timezone = stripCrlf(b.timezone || 'Asia/Kolkata', 60);

    const created: Array<Record<string, unknown>> = [];
    for (const slot of rawSlots) {
      const starts = new Date(String(slot.startsAt || ''));
      const ends = new Date(String(slot.endsAt || ''));
      if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) {
        return res.status(400).json({ error: 'Each slot requires valid startsAt and endsAt (endsAt > startsAt).' });
      }
      const icsUid = `jobscout-iv-${crypto.randomUUID()}@jobscout.ai`;
      const { data: row, error } = await supabase
        .from('interview_proposals')
        .insert({
          tenant_id: auth.match.tenant_id,
          match_id: auth.match.id,
          proposed_by_user_id: req.user!.id,
          proposed_by_role: auth.actorRole,
          starts_at: starts.toISOString(),
          ends_at: ends.toISOString(),
          timezone,
          meeting_mode: meetingMode,
          meeting_location_or_url: locationOrUrl,
          notes,
          status: 'proposed',
          ics_uid: icsUid,
          ics_sequence: 0,
        })
        .select('*')
        .single();
      if (error || !row) return res.status(500).json({ error: error?.message || 'Failed to create proposal.' });
      created.push(row as Record<string, unknown>);
    }

    // Notify counterparty
    let recipientUserId: string | null = null;
    if (auth.actorRole === 'recruiter') {
      recipientUserId = String(auth.match.candidate_user_id);
    } else {
      const { data: emp } = await supabase.from('employers').select('owner_user_id').eq('id', auth.match.employer_org_id).single();
      recipientUserId = emp?.owner_user_id ? String(emp.owner_user_id) : null;
    }

    if (recipientUserId) {
      await emitNotification(supabase, redis, {
        tenantId: String(auth.match.tenant_id),
        recipientUserId,
        audience: auth.actorRole === 'recruiter' ? 'candidate' : 'recruiter',
        eventType: 'interview_proposed',
        title: `New interview time proposed (${created.length} slot${created.length > 1 ? 's' : ''})`,
        body: 'Review and confirm a slot in Match Chat to receive your calendar invite (.ics).',
        actionUrl: auth.actorRole === 'recruiter' ? `/matches?matchId=${auth.match.id}` : `/employer/matches?matchId=${auth.match.id}`,
        entityType: 'interview_proposal',
        entityId: String(created[0].id),
        dedupeKey: `iv_prop:${created[0].id}`,
      });
    }

    return res.status(201).json({ ok: true, proposals: created });
  });

  // --------------------------------------------------------------------------
  // 6. RESPOND TO PROPOSAL (`POST /api/v1/matches/:matchId/interviews/:proposalId/respond`)
  // --------------------------------------------------------------------------
  router.post('/:matchId/interviews/:proposalId/respond', async (req: AuthedRequest, res: Response) => {
    const auth = await loadAuthorizedMatch(req, String(req.params.matchId || ''));
    if ('errorStatus' in auth) return res.status(auth.errorStatus ?? 403).json({ error: auth.error });

    const proposalId = String(req.params.proposalId || '').trim();
    if (!UUID_RE.test(proposalId)) return res.status(400).json({ error: 'Invalid proposalId.' });

    const { data: prop } = await supabase
      .from('interview_proposals')
      .select('*')
      .eq('id', proposalId)
      .eq('match_id', auth.match.id)
      .single();
    if (!prop) return res.status(404).json({ error: 'Interview proposal not found.' });

    const b = (req.body || {}) as Record<string, unknown>;
    const action = String(b.action || '').trim();
    const statusMap: Record<string, 'accepted' | 'declined' | 'rescheduled' | 'canceled'> = {
      accept: 'accepted',
      decline: 'declined',
      reschedule: 'rescheduled',
      cancel: 'canceled',
    };
    const nextStatus = statusMap[action];
    if (!nextStatus) return res.status(400).json({ error: 'action must be accept, decline, reschedule, or cancel.' });

    const nextSeq = Number(prop.ics_sequence || 0) + 1;
    const updatePatch: Record<string, unknown> = {
      status: nextStatus,
      ics_sequence: nextSeq,
      updated_at: new Date().toISOString(),
    };
    if (action === 'reschedule' && b.startsAt && b.endsAt) {
      const s = new Date(String(b.startsAt));
      const e = new Date(String(b.endsAt));
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) {
        return res.status(400).json({ error: 'Invalid reschedule startsAt/endsAt.' });
      }
      updatePatch.starts_at = s.toISOString();
      updatePatch.ends_at = e.toISOString();
    }

    const { data: updated, error } = await supabase
      .from('interview_proposals')
      .update(updatePatch)
      .eq('id', proposalId)
      .select('*')
      .single();
    if (error || !updated) return res.status(500).json({ error: error?.message || 'Update failed.' });

    if (nextStatus === 'accepted') {
      await supabase
        .from('matches')
        .update({ status: 'scheduled' })
        .eq('id', auth.match.id);
    }

    const icsContent = generateInterviewIcs({
      uid: String(updated.ics_uid),
      sequence: nextSeq,
      startsAt: String(updated.starts_at),
      endsAt: String(updated.ends_at),
      summary: `JobScout Interview (${auth.match.job_id})`,
      description: updated.notes ? String(updated.notes) : 'Confirmed via JobScout Match Scheduling',
      location: updated.meeting_location_or_url ? String(updated.meeting_location_or_url) : String(updated.meeting_mode),
      canceled: nextStatus === 'canceled',
    });

    // Notify counterparty
    let recipientUserId: string | null = null;
    if (auth.actorRole === 'recruiter') {
      recipientUserId = String(auth.match.candidate_user_id);
    } else {
      const { data: emp } = await supabase.from('employers').select('owner_user_id').eq('id', auth.match.employer_org_id).single();
      recipientUserId = emp?.owner_user_id ? String(emp.owner_user_id) : null;
    }

    if (recipientUserId) {
      const evMap = {
        accepted: 'interview_accepted',
        declined: 'interview_declined',
        rescheduled: 'interview_rescheduled',
        canceled: 'interview_canceled',
      } as const;
      await emitNotification(supabase, redis, {
        tenantId: String(auth.match.tenant_id),
        recipientUserId,
        audience: auth.actorRole === 'recruiter' ? 'candidate' : 'recruiter',
        eventType: evMap[nextStatus],
        title: `Interview ${nextStatus}`,
        body: `Interview slot has been ${nextStatus}. Download the calendar invite (.ics) from Match Chat.`,
        actionUrl: auth.actorRole === 'recruiter' ? `/matches?matchId=${auth.match.id}` : `/employer/matches?matchId=${auth.match.id}`,
        entityType: 'interview_proposal',
        entityId: String(updated.id),
        dedupeKey: `iv_resp:${updated.id}:${nextSeq}`,
        icsAttachment: nextStatus === 'accepted' || nextStatus === 'canceled'
          ? { filename: 'jobscout-interview.ics', content: icsContent }
          : null,
      });
    }

    return res.json({ ok: true, proposal: updated });
  });

  // --------------------------------------------------------------------------
  // 7. DOWNLOAD RFC 5545 .ics (`GET /api/v1/matches/:matchId/interviews/:proposalId/calendar.ics`)
  // --------------------------------------------------------------------------
  router.get('/:matchId/interviews/:proposalId/calendar.ics', async (req: AuthedRequest, res: Response) => {
    const auth = await loadAuthorizedMatch(req, String(req.params.matchId || ''));
    if ('errorStatus' in auth) return res.status(auth.errorStatus ?? 403).json({ error: auth.error });

    const proposalId = String(req.params.proposalId || '').trim();
    if (!UUID_RE.test(proposalId)) return res.status(400).json({ error: 'Invalid proposalId.' });

    const { data: prop } = await supabase
      .from('interview_proposals')
      .select('*')
      .eq('id', proposalId)
      .eq('match_id', auth.match.id)
      .single();
    if (!prop) return res.status(404).json({ error: 'Interview proposal not found.' });

    const { data: emp } = await supabase.from('employers').select('company_name').eq('id', auth.match.employer_org_id).single();
    const companyName = emp?.company_name ? String(emp.company_name) : 'JobScout Partner';

    const ics = generateInterviewIcs({
      uid: String(prop.ics_uid),
      sequence: Number(prop.ics_sequence || 0),
      startsAt: String(prop.starts_at),
      endsAt: String(prop.ends_at),
      summary: `Interview with ${companyName}`,
      description: prop.notes ? String(prop.notes) : 'Scheduled via JobScout Match Chat',
      location: prop.meeting_location_or_url ? String(prop.meeting_location_or_url) : String(prop.meeting_mode),
      organizerName: companyName,
      canceled: prop.status === 'canceled',
    });

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="jobscout-interview.ics"');
    return res.send(ics);
  });

  return router;
}
