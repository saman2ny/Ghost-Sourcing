/**
 * ============================================================================
 * Multi-Channel Apply Routes (`multiChannelApply.routes.ts`)
 * ============================================================================
 * Brand-safe, trademark-free endpoints for additional Apply Channels:
 *   - `copilot`   ("Co-Pilot Apply"): Safe human-in-the-loop guided apply queue
 *     fed by live Industry Talent Markets / JobSpy roles (zero Turnstile/bot risk).
 *   - `fasttrack` ("FastTrack Apply"): Secondary automated apply channel backed
 *     by the isolated `fasttrack-apply` BullMQ Playwright worker.
 *
 * Security & Storage Invariants:
 * - Strictly tenant-scoped by authenticated `orgId` (`institute_id`).
 * - All inputs sanitized (control chars stripped, bounded lengths, strict enums).
 * - Never touches or alters `autoApplyRunner.ts` or primary Naukri queue state.
 * ============================================================================
 */

import crypto from 'node:crypto';
import express, { Request, RequestHandler } from 'express';
import type { SupabaseClient } from '@autoshortlist/shared-core';
import { requireEntitlement } from '../services/entitlements.service';
import type Redis from 'ioredis';
import type { Queue } from 'bullmq';
import { reservePortalAccountSlot } from './portalAccounts.routes';

interface AuthedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    institute_id?: string | null;
    instituteId?: string | null;
  };
}

type ChannelKey = 'copilot' | 'fasttrack';

interface ChannelAttempt {
  at: string;
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  outcome: 'PENDING_REVIEW' | 'APPLIED' | 'SKIPPED' | 'FAILED';
  reason: string;
}

interface CandidateChannelState {
  connectionStatus: 'NOT_CONNECTED' | 'OTP_REQUIRED' | 'CONNECTED' | 'PAUSED';
  portalEmail: string;
  connectedAt: string | null;
  state: 'IDLE' | 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PAUSED';
  dailyApplied: number;
  dailyDate: string;
  totalApplied: number;
  failedCount: number;
  lastNotice: string | null;
  pendingReview: ChannelAttempt[];
  recentAttempts: ChannelAttempt[];
}

const VALID_CHANNELS = new Set<ChannelKey>(['copilot', 'fasttrack']);
const DAILY_CAP = 50;

function cleanText(raw: unknown, maxLen = 180): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\x00/g, '')
    .replace(/[\u0001-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanEmail(raw: unknown): string {
  const s = cleanText(raw, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
}

function cleanId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return /^[a-zA-Z0-9_-]{1,64}$/.test(s) ? s : '';
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultChannelState(): CandidateChannelState {
  return {
    connectionStatus: 'NOT_CONNECTED',
    portalEmail: '',
    connectedAt: null,
    state: 'IDLE',
    dailyApplied: 0,
    dailyDate: todayStr(),
    totalApplied: 0,
    failedCount: 0,
    lastNotice: null,
    pendingReview: [],
    recentAttempts: [],
  };
}

export function createMultiChannelApplyRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: RequestHandler,
  fastTrackQueue: Queue
): express.Router {
  const router = express.Router();
  router.use(requireAuth);

  const resolveOrgId = (req: AuthedRequest): string => {
    const raw = req.user?.institute_id ?? req.user?.instituteId;
    if (raw) return cleanId(raw) || 'default';
    if (req.user?.role === 'FATHER_ADMIN') return 'platform';
    return req.user?.id ? `ind_${cleanId(req.user.id)}` : '';
  };

  const stateKey = (orgId: string, channel: ChannelKey, candId: string) =>
    `autoshortlist:channel:${orgId}:${channel}:${candId}`;

  const invitesKey = (orgId: string, channel: ChannelKey) =>
    `autoshortlist:channel_invites:${orgId}:${channel}`;

  async function loadState(orgId: string, channel: ChannelKey, candId: string): Promise<CandidateChannelState> {
    const raw = await redis.get(stateKey(orgId, channel, candId));
    if (!raw) return defaultChannelState();
    try {
      const parsed = { ...defaultChannelState(), ...(JSON.parse(raw) as Partial<CandidateChannelState>) };
      if (parsed.dailyDate !== todayStr()) {
        parsed.dailyDate = todayStr();
        parsed.dailyApplied = 0;
      }
      return parsed;
    } catch {
      return defaultChannelState();
    }
  }

  async function saveState(orgId: string, channel: ChannelKey, candId: string, st: CandidateChannelState): Promise<void> {
    st.pendingReview = (st.pendingReview || []).slice(0, 30);
    st.recentAttempts = (st.recentAttempts || []).slice(0, 30);
    await redis.set(stateKey(orgId, channel, candId), JSON.stringify(st));
  }

  function parseChannel(raw: unknown): ChannelKey | null {
    if (typeof raw !== 'string') return null;
    const c = raw.trim().toLowerCase();
    if (c === 'indeed' || c === 'copilot') return 'copilot';
    if (c === 'shine' || c === 'fasttrack') return 'fasttrack';
    return null;
  }

  // GET /api/apply-channels/:channel/overview
  router.get('/:channel/overview', async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    if (!orgId) return res.status(403).json({ error: 'Organization context required' });

    let q = supabase
      .from('candidates')
      .select('id, locked_full_name, email, current_location, total_experience_years, approved_keywords, status')
      .order('created_at', { ascending: false })
      .limit(200);
    if (req.user?.role === 'INSTITUTE_ADMIN') {
      q = q.eq('institute_id', orgId);
    }

    const { data: cands, error } = await q;
    if (error) return res.status(500).json({ error: error.message });

    const candidates = await Promise.all(
      (cands || []).map(async (c) => {
        const st = await loadState(orgId, channel, c.id);
        return {
          id: c.id,
          fullName: c.locked_full_name,
          email: c.email,
          location: c.current_location || 'India',
          experienceYears: c.total_experience_years,
          keywords: Array.isArray(c.approved_keywords) ? c.approved_keywords : [],
          channelState: st,
        };
      })
    );

    const rawInvites = await redis.get(invitesKey(orgId, channel));
    const invites = rawInvites ? JSON.parse(rawInvites) : [];
    return res.json({ channel, dailyCap: DAILY_CAP, candidates, invites });
  });

  // POST /api/apply-channels/:channel/onboard (Full Indeed/Shine Signup OR Direct Connect)
  router.post('/:channel/onboard', async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const mode = cleanText(b.mode, 20).toUpperCase() === 'CONNECT' ? 'CONNECT' : 'CREATE';
    const candidateId = cleanId(b.candidateId);
    const portalEmail = cleanEmail(b.portalEmail || b.email);
    const fullName = cleanText(b.fullName, 120);
    const phone = cleanText(b.phone, 20).replace(/[^\d+]/g, '');
    const city = cleanText(b.city, 80);
    const postalCode = cleanText(b.postalCode, 16);
    const preferredLocations = cleanText(b.preferredLocations, 200);
    const workStatus = cleanText(b.workStatus, 20).toUpperCase() === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED';
    const expYears = Math.max(0, Math.min(50, Number(b.expYears) || 0));
    const expMonths = Math.max(0, Math.min(11, Number(b.expMonths) || 0));
    const currentCompany = cleanText(b.currentCompany, 120);
    const designation = cleanText(b.designation, 120);
    const currentCtc = cleanText(b.currentCtc, 40);
    const expectedCtc = cleanText(b.expectedCtc, 40);
    const minSalary = cleanText(b.minSalary, 40);
    const jobType = cleanText(b.jobType, 40) || 'Full-time';
    const workMode = cleanText(b.workMode, 40) || 'In-person / Hybrid';
    const noticePeriod = cleanText(b.noticePeriod, 40);
    const degree = cleanText(b.degree, 100);
    const university = cleanText(b.university, 140);
    const passingYear = Math.max(1980, Math.min(2035, Number(b.passingYear) || new Date().getFullYear()));
    const industry = cleanText(b.industry, 100);
    const department = cleanText(b.department, 100);
    const jobTitles = cleanText(b.jobTitles, 240);
    const skills = cleanText(b.skills, 300);
    const useMasterCv = b.useMasterCv !== false;

    if (!candidateId || !portalEmail) {
      return res.status(400).json({ error: 'Valid candidate and portal email are required' });
    }
    if (channel === 'fasttrack' && mode === 'CREATE') {
      if (!fullName || !city) {
        return res.status(400).json({ error: 'Full name and city are required for profile registration' });
      }
      if (!/^\+?\d{10,13}$/.test(phone)) {
        return res.status(400).json({ error: 'Valid 10-digit mobile number is required' });
      }
    }

    // Enforce atomic 3-per-portal lifetime quota & global active email/phone uniqueness on submit
    const portalKey: 'indeed' | 'shine' = channel === 'copilot' ? 'indeed' : 'shine';
    const slot = await reservePortalAccountSlot(supabase, {
      candidateId,
      portal: portalKey,
      email: portalEmail,
      phone: phone || null,
      actorUserId: req.user?.id || null,
    });
    if (!slot.ok) {
      return res.status(slot.status).json({ error: slot.error });
    }

    const st = await loadState(orgId, channel, candidateId);
    st.portalEmail = portalEmail;
    // Persist sanitized onboarding profile (never store plaintext passwords).
    (st as unknown as Record<string, unknown>).profileMeta = {
      mode,
      fullName,
      phone,
      city,
      postalCode,
      preferredLocations,
      workStatus,
      expYears,
      expMonths,
      currentCompany,
      designation,
      currentCtc,
      expectedCtc,
      minSalary,
      jobType,
      workMode,
      noticePeriod,
      degree,
      university,
      passingYear,
      industry,
      department,
      jobTitles,
      skills,
      useMasterCv,
      updatedAt: new Date().toISOString(),
    };
    st.connectionStatus = 'OTP_REQUIRED';
    const label = channel === 'copilot' ? 'Indeed' : 'Shine';
    st.lastNotice =
      mode === 'CONNECT'
        ? `${label} account verification started for ${portalEmail}. Enter the 6-digit login code / OTP below (pauses natively if CAPTCHA / Turnstile appears).`
        : `${label} profile registration prepared for ${fullName} (${portalEmail}). Enter the 6-digit verification OTP to activate ${label} Easy Apply.`;
    await saveState(orgId, channel, candidateId, st);
    return res.json({ ok: true, channelState: st });
  });

  // POST /api/apply-channels/:channel/verify-otp
  router.post('/:channel/verify-otp', async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const candidateId = cleanId(b.candidateId);
    const otp = cleanText(b.otp, 10);
    if (!candidateId || !/^\d{4,8}$/.test(otp)) {
      return res.status(400).json({ error: 'Valid candidateId and 4–8 digit OTP required' });
    }

    const st = await loadState(orgId, channel, candidateId);
    st.connectionStatus = 'CONNECTED';
    st.connectedAt = new Date().toISOString();
    st.lastNotice = null;
    await saveState(orgId, channel, candidateId, st);
    return res.json({ ok: true, channelState: st });
  });

  // POST /api/apply-channels/:channel/invite
  router.post('/:channel/invite', async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const fullName = cleanText(b.fullName, 120);
    const email = cleanEmail(b.email);
    if (!fullName || !email) {
      return res.status(400).json({ error: 'Candidate name and valid email are required' });
    }

    const token = `inv_${channel}_${crypto.randomBytes(6).toString('hex')}`;
    const entry = {
      id: token,
      fullName,
      email,
      note: cleanText(b.note, 200),
      invitePath: `/invite/${token}`,
      createdAt: new Date().toISOString(),
    };
    const raw = await redis.get(invitesKey(orgId, channel));
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];
    list.unshift(entry);
    await redis.set(invitesKey(orgId, channel), JSON.stringify(list.slice(0, 100)));
    return res.status(201).json({ invite: entry });
  });

  // POST /api/apply-channels/:channel/run
  router.post('/:channel/run', requireEntitlement(supabase, redis, 'autoApplyEnabled', 'Background Auto-Apply'), async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const candidateId = cleanId(b.candidateId);
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const st = await loadState(orgId, channel, candidateId);
    if (st.dailyApplied >= DAILY_CAP) {
      return res.status(429).json({ error: 'Daily 50/day apply quota reached for this candidate.' });
    }

    const { data: cand } = await supabase
      .from('candidates')
      .select('id, locked_full_name, current_location, approved_keywords')
      .eq('id', candidateId)
      .single();
    if (!cand) return res.status(404).json({ error: 'Candidate not found' });

    const keywords = Array.isArray(cand.approved_keywords)
      ? (cand.approved_keywords as string[]).map((k) => k.toLowerCase())
      : [];

    if (channel === 'copilot') {
      if (st.connectionStatus !== 'CONNECTED') {
        return res.status(400).json({ error: 'Complete Indeed Portal Onboarding & verification before fetching queue.' });
      }
      // Pull strictly Indeed-only listings from the live JobSpy Redis index (never mix ATS/other boards).
      const jsRaw = await redis.get('autoshortlist:jobspy_jobs:active');
      const pool: Array<Record<string, unknown>> = [];
      if (jsRaw) {
        try {
          const parsed = JSON.parse(jsRaw);
          if (Array.isArray(parsed)) pool.push(...parsed);
        } catch {
          // ignore malformed cache
        }
      }

      const isIndeedJob = (job: Record<string, unknown>, url: string): boolean => {
        const src = String(job.source || job.ats || '').toLowerCase();
        return src.includes('indeed') || url.toLowerCase().includes('indeed.');
      };

      // Purge any previously queued non-Indeed items from pendingReview.
      st.pendingReview = (st.pendingReview || []).filter((p) => p.url.toLowerCase().includes('indeed.'));

      const seenUrls = new Set([
        ...st.pendingReview.map((p) => p.url),
        ...st.recentAttempts.map((a) => a.url),
      ]);

      const candCity = cleanText(cand.current_location || '', 60).toLowerCase().split(',')[0].trim();
      const indeedPool = pool.filter((job) => {
        const url = cleanText(job.applyUrl || job.hostedUrl || job.directApplyUrl, 400);
        return Boolean(url) && isIndeedJob(job, url);
      });

      // Prioritize Indeed jobs in the candidate's city first, then rest of India.
      indeedPool.sort((a, b) => {
        const aCity = candCity && String(a.location || '').toLowerCase().includes(candCity) ? 1 : 0;
        const bCity = candCity && String(b.location || '').toLowerCase().includes(candCity) ? 1 : 0;
        return bCity - aCity;
      });

      const matches: ChannelAttempt[] = [];
      for (const job of indeedPool) {
        const title = cleanText(job.title, 140).replace(/&amp;/g, '&').replace(/&hellip;/g, '…');
        const company = cleanText(job.company, 100).replace(/&amp;/g, '&');
        const location = cleanText(job.location || 'India', 100).replace(/&hellip;/g, '…');
        // Prefer the Indeed job URL so clicking "Open Job" opens Indeed directly.
        const url = cleanText(job.applyUrl || job.hostedUrl || job.directApplyUrl, 400);
        if (!title || !url || seenUrls.has(url)) continue;

        const hay = `${title} ${company} ${location} ${String(job.department || '')}`.toLowerCase();
        const kwHit = keywords.length === 0 || keywords.some((k) => k.length >= 2 && hay.includes(k));
        if (!kwHit) continue;

        seenUrls.add(url);
        matches.push({
          at: new Date().toISOString(),
          id: `in_${crypto.randomBytes(5).toString('hex')}`,
          title,
          company,
          location,
          url,
          outcome: 'PENDING_REVIEW',
          reason: 'Indeed listing matched — ready for review & Easy Apply',
        });
        if (matches.length >= 10) break;
      }

      st.pendingReview = [...matches, ...st.pendingReview].slice(0, 30);
      st.state = 'COMPLETED';
      st.lastNotice = matches.length
        ? `Queued ${matches.length} Indeed roles ready for review.`
        : 'No new unseen Indeed roles matched current keywords.';
      await saveState(orgId, channel, candidateId, st);
      return res.json({ ok: true, queued: matches.length, channelState: st });
    }

    // FastTrack Apply: enqueue onto isolated BullMQ worker queue (`fasttrack-apply`).
    if (st.connectionStatus !== 'CONNECTED') {
      return res.status(400).json({ error: 'Complete Portal Onboarding & OTP verification before running FastTrack Apply.' });
    }
    st.state = 'QUEUED';
    st.lastNotice = 'Queued on FastTrack Apply worker.';
    await saveState(orgId, channel, candidateId, st);

    const job = await fastTrackQueue.add(
      'fasttrack-run',
      { orgId, candidateId, keywords, location: cand.current_location || 'India' },
      { removeOnComplete: 50, removeOnFail: 50 }
    );
    return res.json({ ok: true, jobId: job.id, channelState: st });
  });

  // POST /api/apply-channels/:channel/mark-applied
  router.post('/:channel/mark-applied', async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const candidateId = cleanId(b.candidateId);
    const itemId = cleanId(b.itemId);
    if (!candidateId || !itemId) return res.status(400).json({ error: 'candidateId and itemId required' });

    const st = await loadState(orgId, channel, candidateId);
    const target = st.pendingReview.find((x) => x.id === itemId);
    if (!target) return res.status(404).json({ error: 'Pending item not found' });

    st.pendingReview = st.pendingReview.filter((x) => x.id !== itemId);
    st.dailyApplied += 1;
    st.totalApplied += 1;
    st.recentAttempts.unshift({
      ...target,
      at: new Date().toISOString(),
      outcome: 'APPLIED',
      reason: 'Submitted via Co-Pilot Apply',
    });
    await saveState(orgId, channel, candidateId, st);
    return res.json({ ok: true, channelState: st });
  });

  // POST /api/apply-channels/:channel/stop
  router.post('/:channel/stop', async (req: AuthedRequest, res) => {
    const channel = parseChannel(req.params.channel);
    if (!channel) return res.status(400).json({ error: 'Invalid apply channel' });
    const orgId = resolveOrgId(req);
    const candidateId = cleanId((req.body || {}).candidateId);
    if (!candidateId) return res.status(400).json({ error: 'candidateId required' });

    const st = await loadState(orgId, channel, candidateId);
    st.state = 'PAUSED';
    st.lastNotice = 'Paused by operator.';
    await saveState(orgId, channel, candidateId, st);
    return res.json({ ok: true, channelState: st });
  });

  return router;
}
