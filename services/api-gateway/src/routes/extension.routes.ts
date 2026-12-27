import { Router } from 'express';
import crypto from 'crypto';
import { SupabaseClient } from '@autoshortlist/shared-core';
import Redis from 'ioredis';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
import {
  ATS_ACTIVE_INDEX_KEY,
  NormalizedAtsJob,
  fetchFullJobDescription,
  loadMergedActiveJobs,
  runAtsPollerOnce,
  searchLiveJobsByKeyword,
} from '../workers/atsPoller';
import {
  extractSyncStatsFromPoll,
  getAtsSyncStatus,
  getJobSpySyncStatus,
  recordAtsSyncStatus,
} from '../workers/atsSyncScheduler';
import { getEnterpriseSyncStatus } from '../workers/phenomIngestor';
import { checkApplicationGuardrails, recordApplicationAudit } from '../services/jobEnrichment';
import { listAtsBoards, upsertAtsBoard, validateAtsBoard } from '../services/atsRegistry';
import { AtsProvider } from '../config/atsBoards';

/**
 * Generates a minimal, spec-compliant single-page PDF binary for a candidate's
 * tailored resume so the Chrome extension can attach a real `application/pdf`
 * via DataTransfer with zero external dependencies.
 */
function buildSimpleResumePdfBuffer(lines: string[]): Buffer {
  const esc = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
      .slice(0, 96);

  const safeLines = lines.map(esc).filter(Boolean).slice(0, 44);
  const ops: string[] = ['BT', '/F1 11 Tf', '50 760 Td', '15 TL'];
  safeLines.forEach((line, idx) => {
    ops.push(idx === 0 ? `(${line}) Tj` : `T* (${line}) Tj`);
  });
  ops.push('ET');
  const stream = ops.join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

const EXT_TOKEN_PREFIX = 'autoshortlist:ext_token:';

interface ExtTokenSession {
  userId: string;
  role: string;
  instituteId: string | null;
  candidateId: string | null;
  createdAt: string;
}

function computeKeywordFit(candidate: CandidateRow, jdText: string, title: string): number {
  const hay = `${title} ${jdText}`.toLowerCase();
  const terms = [...(candidate.approved_keywords || []), ...(candidate.target_roles || [])]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (!terms.length) return 75;
  let hits = 0;
  for (const term of terms) {
    if (hay.includes(term)) hits += 1;
  }
  const ratio = hits / Math.min(terms.length, 6);
  return Math.min(98, Math.max(40, Math.round(45 + ratio * 53)));
}

export function createExtensionRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: (req: AuthedRequest, res: any, next: any) => void
): Router {
  const router = Router();

  async function resolveExtSession(req: AuthedRequest): Promise<ExtTokenSession | null> {
    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const token = String(
      req.headers['x-ext-token'] || req.headers['x-extension-key'] || bearer || ''
    ).trim();
    if (!token) return null;
    const raw = await redis.get(`${EXT_TOKEN_PREFIX}${token}`);
    return raw ? (JSON.parse(raw) as ExtTokenSession) : null;
  }

  // Dual auth middleware: accepts EITHER Extension API Key (x-ext-token / x-extension-key / Bearer)
  // OR standard dashboard session auth (as_token JWT cookie / as_l5_session cookie / Bearer JWT).
  const requirePortalOrExtensionAuth = async (req: AuthedRequest, res: any, next: any) => {
    const extSess = await resolveExtSession(req);
    if (extSess) {
      (req as AuthedRequest & { extSession?: ExtTokenSession }).extSession = extSess;
      return next();
    }
    return requireAuth(req, res, next);
  };

  function parseAtsProvider(raw: unknown): AtsProvider | null {
    const v = String(raw || '').trim().toLowerCase();
    if (
      v === 'greenhouse' ||
      v === 'lever' ||
      v === 'ashby' ||
      v === 'workable' ||
      v === 'smartrecruiters' ||
      v === 'recruitee' ||
      v === 'personio' ||
      v === 'teamtailor' ||
      v === 'pinpoint' ||
      v === 'breezy' ||
      v === 'bamboohr' ||
      v === 'rippling' ||
      v === 'workday' ||
      v === 'oraclehcm' ||
      v === 'aggregator' ||
      v === 'jobspy'
    ) {
      return v;
    }
    return null;
  }

  router.post('/token', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    const token = `gs_ext_${crypto.randomBytes(18).toString('hex')}`;
    const session: ExtTokenSession = {
      userId: req.user.id,
      role: req.user.role,
      instituteId: req.user.institute_id || null,
      candidateId: req.user.candidate_id || null,
      createdAt: new Date().toISOString(),
    };
    await redis.set(`${EXT_TOKEN_PREFIX}${token}`, JSON.stringify(session), 'EX', 60 * 60 * 24 * 30);
    return res.status(201).json({ ok: true, token });
  });

  router.get('/candidates', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Companion Key' });

    let query = supabase
      .from('candidates')
      .select('id, locked_full_name, email, current_location, target_roles, approved_keywords, daily_apply_cap, naukri_status, granted_modules')
      .eq('auto_apply_paused', false)
      .order('created_at', { ascending: false });

    if (sess.role === 'INSTITUTE_ADMIN' && sess.instituteId) {
      query = query.eq('institute_id', sess.instituteId);
    } else if (sess.candidateId) {
      query = query.eq('id', sess.candidateId);
    } else {
      return res.status(403).json({ error: 'No candidates linked to this key' });
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ candidates: data || [] });
  });

  router.get('/match', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Extension Auth Token' });

    const jobUrl = String(req.query.url || '').trim();
    const candidateIdParam = String(req.query.candidateId || '').trim();

    let candQuery = supabase
      .from('candidates')
      .select('*')
      .eq('auto_apply_paused', false)
      .order('created_at', { ascending: false })
      .limit(1);

    if (candidateIdParam) {
      candQuery = candQuery.eq('id', candidateIdParam);
    }
    if (sess.role === 'INSTITUTE_ADMIN' && sess.instituteId) {
      candQuery = candQuery.eq('institute_id', sess.instituteId);
    } else if (sess.candidateId) {
      candQuery = candQuery.eq('id', sess.candidateId);
    } else {
      return res.status(403).json({ error: 'No candidate linked to this token' });
    }

    const { data: rows, error } = await candQuery;
    if (error || !rows || !rows.length) {
      return res.status(404).json({ error: 'No eligible candidate profile found' });
    }

    const cand = rows[0] as CandidateRow & {
      cv_rating_breakdown?: Record<string, unknown>;
    };
    const nameParts = String(cand.locked_full_name || '').trim().split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';
    const nkProfile = (cand.cv_rating_breakdown?.naukriProfile || {}) as Record<string, unknown>;

    let matchedJob: NormalizedAtsJob | null = null;
    if (jobUrl) {
      try {
        const jobs = await loadMergedActiveJobs(redis);
        const cleanUrl = jobUrl.replace(/#.*$/, '').replace(/\?.*$/, '').toLowerCase();
        matchedJob =
          jobs.find(
            (j) =>
              j.hostedUrl.toLowerCase().includes(cleanUrl) ||
              cleanUrl.includes(j.hostedUrl.toLowerCase()) ||
              j.applyUrl.toLowerCase().includes(cleanUrl)
          ) || null;
      } catch {
        // ignore cache miss
      }
    }

    const skills = (cand.approved_keywords || []).slice(0, 10).join(', ');
    const expYears = cand.total_experience_years ?? 0;
    const filename = `${String(cand.locked_full_name || 'Candidate').replace(/\s+/g, '_')}_Tailored_Resume.pdf`;

    const pdfLines = [
      `${cand.locked_full_name} — ${matchedJob?.title || (cand.target_roles || [])[0] || 'Candidate'}`,
      `${cand.email || ''} | ${cand.phone || ''} | ${cand.current_location || 'India'}`,
      matchedJob ? `Tailored For: ${matchedJob.title} at ${matchedJob.company}` : '',
      '------------------------------------------------------------------------',
      'PROFESSIONAL SUMMARY',
      `Experienced professional (${expYears}+ yrs) specializing in ${skills || (cand.target_roles || []).join(', ')}.`,
      `Notice Period: ${cand.notice_period || 'Standard'} | Location: ${cand.current_location || 'India'}`,
      '------------------------------------------------------------------------',
      'CORE SKILLS',
      (cand.approved_keywords || []).slice(0, 20).join(', ') || 'Software Engineering',
    ];
    const pdfBuf = buildSimpleResumePdfBuffer(pdfLines);

    const guardrails = await checkApplicationGuardrails(
      supabase,
      redis,
      cand.id,
      matchedJob?.company || String(req.query.company || ''),
      matchedJob?.title || String(req.query.title || '')
    );

    return res.json({
      ok: true,
      candidate: {
        id: cand.id,
        fullName: cand.locked_full_name,
        firstName,
        lastName,
        email: cand.email || '',
        phone: cand.phone || '',
        location: cand.current_location || 'Bengaluru, India',
        linkedinUrl: String(nkProfile.linkedinUrl || ''),
        githubUrl: String(nkProfile.githubUrl || ''),
        portfolioUrl: String(nkProfile.portfolioUrl || ''),
        noticePeriod: cand.notice_period || '30 days',
        currentCtc: cand.current_ctc || '',
        expectedCtc: cand.expected_ctc || '',
        totalExperienceYears: expYears,
        targetRoles: cand.target_roles || [],
        skills: cand.approved_keywords || [],
      },
      screeningAnswers: {
        summary: `Experienced professional (${expYears}+ yrs) specializing in ${skills || (cand.target_roles || []).join(', ')}. Based in ${cand.current_location || 'India'}, available with ${cand.notice_period || 'standard'} notice period.`,
        whyInterested: matchedJob
          ? `Excited about the ${matchedJob.title} opportunity at ${matchedJob.company} — my background in ${skills || 'production engineering & delivery'} aligns closely with this role.`
          : `Excited about this role — my background in ${skills || 'production engineering & delivery'} aligns closely with the team's requirements.`,
        workAuthorization: 'Yes, authorized to work in India.',
      },
      resume: {
        filename,
        hasBaseCv: Boolean(cand.base_cv_html),
        mimeType: 'application/pdf',
        downloadUrl: `/api/extension/resume/${encodeURIComponent(cand.id)}`,
        base64Pdf: pdfBuf.toString('base64'),
      },
      guardrails,
      matchedJob: matchedJob
        ? {
            source: matchedJob.source,
            externalId: matchedJob.externalId,
            company: matchedJob.company,
            title: matchedJob.title,
            location: matchedJob.location,
            isStaleGhostRisk: matchedJob.isStaleGhostRisk,
            ageDays: matchedJob.ageDays,
            salaryMinInrLpa: matchedJob.salaryMinInrLpa,
            salaryMaxInrLpa: matchedJob.salaryMaxInrLpa,
            salarySource: matchedJob.salarySource,
            hiringContacts: matchedJob.hiringContacts || [],
          }
        : null,
    });
  });

  router.get('/resume/:candidateId', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Extension Auth Token' });

    const { data: cand, error } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', req.params.candidateId)
      .single();

    if (error || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (sess.role === 'INSTITUTE_ADMIN' && cand.institute_id !== sess.instituteId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (sess.role === 'INDIVIDUAL_USER' && cand.id !== sess.candidateId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const filename = `${String(cand.locked_full_name || 'Candidate').replace(/\s+/g, '_')}_Tailored_Resume.pdf`;
    const pdfBuf = buildSimpleResumePdfBuffer([
      `${cand.locked_full_name} — ${(cand.target_roles || [])[0] || 'Candidate'}`,
      `${cand.email || ''} | ${cand.phone || ''} | ${cand.current_location || 'India'}`,
      '------------------------------------------------------------------------',
      'CORE SKILLS',
      (cand.approved_keywords || []).slice(0, 20).join(', ') || 'Software Engineering',
    ]);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdfBuf);
  });

  // Filter-agnostic on-demand JobSpy enrichment helper:
  // When any filtered query (industry, department, city, or q) returns < 10 matching roles,
  // triggers an async background fetch via jobspy-worker guarded by a 6h Redis cooldown.
  const ONDEMAND_MIN_MATCHES = 10;
  const ONDEMAND_RUNNING_TTL_SEC = 600;
  const ONDEMAND_COOLDOWN_PREFIX = 'jobspy:ondemand:';
  const JOBSPY_WORKER_URL = String(process.env.JOBSPY_WORKER_URL || 'http://jobspy-worker:8090').replace(/\/+$/, '');

  function mapCountryToIndeed(country: string): string {
    const c = country.trim();
    if (!c || c.toLowerCase() === 'worldwide remote' || c.toLowerCase() === 'remote') return 'India';
    return c;
  }

  function buildDynamicSearchTerm(q: string, department: string, industry: string): string {
    const parts: string[] = [];
    const pushClean = (val: string) => {
      const cleaned = val
        .replace(/&/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) return;
      if (!parts.some((p) => p.toLowerCase() === cleaned.toLowerCase())) {
        parts.push(cleaned);
      }
    };
    pushClean(q);
    pushClean(department);
    if (parts.length === 0 || (parts.length === 1 && industry && !q)) {
      pushClean(industry);
    }
    return (parts.join(' ').trim() || 'Hiring').slice(0, 120);
  }

  function countMatchingRolesForFilters(
    jobs: NormalizedAtsJob[],
    filters: { country: string; city: string; industry: string; department: string; q: string }
  ): number {
    const { country, city, industry, department, q } = filters;
    const ctyLow = country.toLowerCase();
    const ciLow = city.toLowerCase();
    const indLow = industry.toLowerCase();
    const deptLow = department.toLowerCase();
    const qLow = q.toLowerCase();

    let count = 0;
    for (const j of jobs) {
      if (indLow && String(j.industry || 'Product & Cloud SaaS').toLowerCase() !== indLow) continue;
      if (deptLow && String(j.department || '').toLowerCase() !== deptLow) continue;
      if (ctyLow) {
        if (ctyLow === 'india') {
          const hay = `${j.location || ''} ${j.city || ''} ${j.country || ''}`;
          const isIndia =
            String(j.country || '').toLowerCase() === 'india' ||
            /\b(india|chennai|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|noida|gurugram|gurgaon|tamil nadu|karnataka|maharashtra|telangana|kerala|gujarat|haryana|kolkata|ahmedabad|kochi|coimbatore|jaipur|indore|chandigarh)\b/i.test(
              hay
            );
          if (!isIndia) continue;
        } else if (String(j.country || 'India').toLowerCase() !== ctyLow) {
          continue;
        }
      }
      if (ciLow) {
        const cityHay = `${j.city || ''} ${j.location || ''}`.toLowerCase();
        const isBlrAlias =
          (ciLow === 'bengaluru' && cityHay.includes('bangalore')) ||
          (ciLow === 'bangalore' && cityHay.includes('bengaluru'));
        const isGgnAlias =
          (ciLow === 'gurugram' && cityHay.includes('gurgaon')) ||
          (ciLow === 'gurgaon' && cityHay.includes('gurugram'));
        if (!cityHay.includes(ciLow) && !isBlrAlias && !isGgnAlias) continue;
      }
      if (qLow) {
        const hay = `${j.title} ${j.company} ${j.location} ${j.country || ''} ${j.city || ''} ${j.industry || ''} ${j.department || ''} ${j.roleCategory || ''} ${j.source}`.toLowerCase();
        if (!hay.includes(qLow)) continue;
      }
      count += 1;
    }
    return count;
  }

  // Dual-authenticated endpoints for browsing, polling, and validating Direct Career Boards
  router.get('/ats/jobs', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    try {
      const hideStale = String(req.query.hideStale || 'false').toLowerCase() === 'true';
      const country = String(req.query.country || '').trim().slice(0, 80);
      const city = String(req.query.city || '').trim().slice(0, 80);
      const industry = String(req.query.industry || '').trim().slice(0, 100);
      const department = String(req.query.department || '').trim().slice(0, 100);
      const q = String(req.query.q || '').trim().slice(0, 120);

      const [allJobs, boards, syncStatus, jobspySyncStatus, enterpriseSyncStatus] = await Promise.all([
        loadMergedActiveJobs(redis),
        listAtsBoards({ supabase, redis }),
        getAtsSyncStatus({ redis, supabase }),
        getJobSpySyncStatus({ redis, supabase }),
        getEnterpriseSyncStatus(redis),
      ]);
      const staleCount = allJobs.filter(
        (j) => j.applicantWindow === 'STALE' || j.isStaleGhostRisk
      ).length;
      const jobs = hideStale
        ? allJobs.filter((j) => j.applicantWindow !== 'STALE' && !j.isStaleGhostRisk)
        : allJobs;

      let enrichmentStatus: 'idle' | 'queued' | 'running' | 'cooldown' = 'idle';
      let enrichmentKey: string | null = null;
      const hasTriggerFilter = Boolean(industry || department || city || q);

      if (hasTriggerFilter) {
        const matchingCount = countMatchingRolesForFilters(jobs, {
          country,
          city,
          industry,
          department,
          q,
        });

        if (matchingCount < ONDEMAND_MIN_MATCHES) {
          const normalizedParts = [country, city, industry, department, q]
            .map((v) => v.toLowerCase().replace(/\s+/g, ' ').trim())
            .join('|');
          const hash = crypto.createHash('sha256').update(normalizedParts).digest('hex').slice(0, 16);
          const redisKey = `${ONDEMAND_COOLDOWN_PREFIX}${hash}`;
          enrichmentKey = hash;

          const existingState = await redis.get(redisKey).catch(() => null);
          if (existingState === 'running') {
            enrichmentStatus = 'running';
          } else if (existingState === 'cooldown') {
            enrichmentStatus = 'cooldown';
          } else {
            const secret = String(process.env.JOB_INGEST_SECRET || '').trim();
            if (secret) {
              // Atomically claim the key so concurrent requests never double-trigger the worker.
              const claimed = await redis
                .set(redisKey, 'running', 'EX', ONDEMAND_RUNNING_TTL_SEC, 'NX')
                .catch(() => null);
              if (claimed === 'OK') {
                enrichmentStatus = 'queued';
                const searchTerm = buildDynamicSearchTerm(q, department, industry);
                const location = city || country || 'India';
                const countryIndeed = mapCountryToIndeed(country);

                void fetch(`${JOBSPY_WORKER_URL}/on-demand`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'X-Ingest-Secret': secret,
                  },
                  body: JSON.stringify({
                    cacheKey: hash,
                    searchTerm,
                    location,
                    countryIndeed,
                    resultsWanted: 50,
                    sites: ['indeed', 'naukri', 'linkedin', 'glassdoor'],
                  }),
                })
                  .then((r) => {
                    if (!r.ok) {
                      void redis.del(redisKey).catch(() => {});
                    }
                  })
                  .catch(() => {
                    void redis.del(redisKey).catch(() => {});
                  });
              } else {
                enrichmentStatus = 'running';
              }
            }
          }
        }
      }

      return res.json({
        ok: true,
        jobs,
        boards,
        staleCount,
        syncStatus,
        jobspySyncStatus,
        enterpriseSyncStatus,
        enrichmentStatus,
        enrichmentKey,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load ATS jobs' });
    }
  });

  // Lightweight polling endpoint so the UI checks on-demand enrichment status without re-fetching 23k+ jobs.
  router.get('/ats/enrichment-status', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const key = String(req.query.key || '').trim().toLowerCase();
    if (!/^[a-f0-9]{16,64}$/.test(key)) {
      return res.status(400).json({ error: 'Invalid enrichment key' });
    }
    const state = await redis.get(`${ONDEMAND_COOLDOWN_PREFIX}${key}`).catch(() => null);
    const status: 'idle' | 'running' | 'cooldown' =
      state === 'running' ? 'running' : state === 'cooldown' ? 'cooldown' : 'idle';
    return res.json({ ok: true, status });
  });

  router.post('/ats/poll', requirePortalOrExtensionAuth, async (_req: AuthedRequest, res) => {
    try {
      const result = await runAtsPollerOnce({ supabase, redis, concurrency: 3 });
      const stats = extractSyncStatsFromPoll(result);
      const [boards, syncStatus] = await Promise.all([
        listAtsBoards({ supabase, redis }),
        recordAtsSyncStatus({ redis, supabase }, stats),
      ]);
      return res.json({
        ok: true,
        summary: {
          boardsPolled: result.boardsPolled,
          boardsSucceeded: result.boardsSucceeded,
          boardsFailed: result.boardsFailed,
          totalActiveIndiaJobs: result.totalActiveIndiaJobs,
          totalClosedThisRun: result.totalClosedThisRun,
          totalStaleGhostRisk: result.totalStaleGhostRisk,
        },
        jobs: result.activeJobs,
        boards,
        syncStatus,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'ATS poll failed' });
    }
  });

  router.post('/ats/boards', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { company?: string; ats?: string; slug?: string };
    const ats = parseAtsProvider(body.ats);
    if (!body.company || !ats || !body.slug) {
      return res.status(400).json({ error: 'company, ats (greenhouse|lever|ashby), and slug are required' });
    }
    try {
      const result = await upsertAtsBoard(
        { supabase, redis },
        { company: body.company, ats, slug: body.slug, validate: true }
      );
      return res.status(201).json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Board validation failed' });
    }
  });

  router.post('/ats/validate', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { ats?: string; slug?: string };
    const ats = parseAtsProvider(body.ats);
    if (!ats || !body.slug) {
      return res.status(400).json({ error: 'ats (greenhouse|lever|ashby) and slug are required' });
    }
    const validation = await validateAtsBoard({ ats, slug: body.slug.trim() });
    return res.json(validation);
  });

  router.post('/ats/extension-key', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    const token = `gs_ext_${crypto.randomBytes(18).toString('hex')}`;
    const session: ExtTokenSession = {
      userId: req.user.id,
      role: req.user.role,
      instituteId: req.user.institute_id || null,
      candidateId: req.user.candidate_id || null,
      createdAt: new Date().toISOString(),
    };
    await redis.set(`${EXT_TOKEN_PREFIX}${token}`, JSON.stringify(session), 'EX', 60 * 60 * 24 * 30);
    return res.status(201).json({ ok: true, token });
  });

  router.get('/ats/autofill-payload', requirePortalOrExtensionAuth, async (req: AuthedRequest, res, next) => {
    const jobId = String(req.query.jobId || '').trim();
    const candidateId = String(req.query.candidateId || '').trim();
    const jobUrl = String(req.query.url || '').trim().replace(/#.*$/, '').replace(/\?.*$/, '').toLowerCase();

    if (jobId && candidateId) {
      const cached = await redis.get(`autoshortlist:ats_prepared:${jobId}:${candidateId}`).catch(() => null);
      if (cached) {
        try {
          return res.json(JSON.parse(cached));
        } catch {
          // fall through
        }
      }
    }

    const actorId =
      req.user?.id ||
      (req as AuthedRequest & { extSession?: ExtTokenSession }).extSession?.userId ||
      '';
    if (actorId && jobUrl) {
      const latestRaw = await redis.get(`autoshortlist:ats_prepared_latest:${actorId}`).catch(() => null);
      if (latestRaw) {
        try {
          const parsed = JSON.parse(latestRaw) as {
            matchedJob?: { applyUrl?: string; hostedUrl?: string };
          };
          const a = String(parsed.matchedJob?.applyUrl || '').replace(/#.*$/, '').replace(/\?.*$/, '').toLowerCase();
          const h = String(parsed.matchedJob?.hostedUrl || '').replace(/#.*$/, '').replace(/\?.*$/, '').toLowerCase();
          if ((a && (jobUrl.includes(a) || a.includes(jobUrl))) || (h && (jobUrl.includes(h) || h.includes(jobUrl)))) {
            return res.json(parsed);
          }
        } catch {
          // fall through
        }
      }
    }

    req.url = req.url.replace('/ats/autofill-payload', '/match');
    return next();
  });

  // Helper: load candidate within caller's organization/personal scope
  async function loadScopedCandidate(req: AuthedRequest, candidateId: string): Promise<CandidateRow | null> {
    const extSess = (req as AuthedRequest & { extSession?: ExtTokenSession }).extSession;
    const role = req.user?.role || extSess?.role || '';
    const instId = req.user?.institute_id || extSess?.instituteId || null;
    const ownCandId = req.user?.candidate_id || extSess?.candidateId || null;

    const { data, error } = await supabase.from('candidates').select('*').eq('id', candidateId).single();
    if (error || !data) return null;
    const cand = data as CandidateRow;
    if (role === 'INSTITUTE_ADMIN' && instId && cand.institute_id !== instId) return null;
    if (role === 'INDIVIDUAL_USER' && ownCandId && cand.id !== ownCandId) return null;
    return cand;
  }

  const TECH_KEYWORD_LEXICON = [
    'TypeScript', 'JavaScript', 'React', 'Angular', 'Node.js', 'Python', 'Java', 'Go', 'Golang', 'Rust',
    'AWS', 'GCP', 'Azure', 'Kubernetes', 'Docker', 'Terraform', 'CI/CD', 'DevOps', 'Microservices',
    'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Kafka', 'Spark', 'Snowflake', 'Databricks', 'SQL',
    'GraphQL', 'REST API', 'System Design', 'Distributed Systems', 'Machine Learning', 'LLM', 'GenAI',
    'Agile', 'Scrum', 'ITIL', 'PMP', 'SLA Governance', 'Service Delivery', 'Delivery Management',
    'Program Management', 'Stakeholder Management', 'Solution Architecture', 'Cloud Architecture',
    'Security', 'SOC', 'SIEM', 'Compliance', 'Vendor Management', 'FinTech', 'Payments', 'SaaS',
  ];

  function extractJdKeywords(jdText: string, title: string): string[] {
    const hay = `${title} ${jdText}`.toLowerCase();
    const found: string[] = [];
    for (const kw of TECH_KEYWORD_LEXICON) {
      const needle = kw.toLowerCase();
      if (hay.includes(needle)) found.push(kw);
    }
    return found.slice(0, 16);
  }

  function buildCandidateCvSnapshot(cand: CandidateRow) {
    const breakdown = (cand.cv_rating_breakdown || {}) as Record<string, unknown>;
    const master = (breakdown.atsMasterCv || null) as Record<string, unknown> | null;
    const nk = (breakdown.naukriProfile || {}) as Record<string, unknown>;

    const masterSkills = Array.isArray(master?.skills)
      ? (master!.skills as string[]).map((s) => String(s).trim()).filter(Boolean)
      : [];
    const skills = Array.from(
      new Set([...masterSkills, ...(cand.approved_keywords || []), ...(cand.target_roles || [])])
    ).slice(0, 24);
    const expYears =
      typeof master?.totalExperienceYears === 'number'
        ? master.totalExperienceYears
        : cand.total_experience_years ?? 0;

    const masterExp = Array.isArray(master?.experience) ? (master!.experience as Array<Record<string, unknown>>) : [];
    const masterProj = Array.isArray(master?.projects) ? (master!.projects as Array<Record<string, unknown>>) : [];
    const masterBullets: string[] = [];
    for (const r of masterExp) {
      if (Array.isArray(r.bullets)) {
        for (const b of r.bullets) {
          const clean = String(b || '').trim();
          if (clean) masterBullets.push(clean);
        }
      }
    }
    if (!masterBullets.length) {
      for (const p of masterProj) {
        if (Array.isArray(p.bullets)) {
          for (const b of p.bullets) {
            const clean = String(b || '').trim();
            if (clean) masterBullets.push(clean);
          }
        }
      }
    }

    const summary =
      String(master?.summary || nk.profileSummary || nk.headline || '').trim() ||
      `Experienced ${(cand.target_roles || [])[0] || 'Technology'} professional (${expYears}+ yrs) specializing in ${skills.slice(0, 8).join(', ')}. Based in ${cand.current_location || 'India'}.`;
    const bullets: string[] = masterBullets.length
      ? masterBullets.slice(0, 6)
      : Array.isArray(nk.highlights) && nk.highlights.length
        ? (nk.highlights as string[]).slice(0, 4)
        : [
            `Delivered ${(cand.target_roles || [])[0] || 'engineering'} initiatives across ${skills.slice(0, 5).join(', ')}.`,
            `Collaborated with cross-functional teams to maintain high SLA reliability and production delivery quality.`,
          ];
    return {
      id: cand.id,
      fullName: String(master?.fullName || cand.locked_full_name || ''),
      email: String(master?.email || cand.email || ''),
      phone: String(master?.phone || cand.phone || ''),
      location: String(master?.location || cand.current_location || 'India'),
      noticePeriod: String(master?.noticePeriod || cand.notice_period || '30 days'),
      currentCtc: String(master?.currentCtc || cand.current_ctc || 'Not specified'),
      expectedCtc: String(master?.expectedCtc || cand.expected_ctc || 'Not specified'),
      totalExperienceYears: expYears,
      linkedinUrl: String(master?.linkedinUrl || nk.linkedinUrl || ''),
      githubUrl: String(master?.githubUrl || nk.githubUrl || ''),
      portfolioUrl: String(master?.portfolioUrl || nk.portfolioUrl || ''),
      summary,
      skills,
      bullets,
      hasAtsMasterCv: Boolean(master),
    };
  }

  router.post('/ats/search-live', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      keyword?: string;
      location?: string;
      country?: string;
      industry?: string;
      department?: string;
      source?: string;
      datePosted?: 'all' | 'today' | 'week' | 'month';
    };
    const keyword = String(body.keyword || '').trim();
    if (!keyword) return res.status(400).json({ error: 'keyword is required' });
    try {
      const { jobs: liveJobs, providersUsed } = await searchLiveJobsByKeyword({
        keyword,
        location: body.location,
        country: body.country,
        industry: body.industry,
        department: body.department,
        datePosted: body.datePosted,
      });
      // Merge newly discovered live jobs into Redis index and deduplicate by (company, title, location)
      const raw = await redis.get(ATS_ACTIVE_INDEX_KEY);
      const existing: NormalizedAtsJob[] = raw ? JSON.parse(raw) : [];
      const dedupeKey = (j: NormalizedAtsJob) =>
        `${j.company}::${j.title}::${j.location}`.toLowerCase().replace(/[^a-z0-9:]+/g, ' ').trim();
      const byKey = new Map<string, NormalizedAtsJob>();
      for (const j of existing) byKey.set(dedupeKey(j), j);
      let addedCount = 0;
      for (const j of liveJobs) {
        const k = dedupeKey(j);
        if (!byKey.has(k)) addedCount += 1;
        byKey.set(k, j);
      }
      const merged = Array.from(byKey.values()).sort((a, b) => {
        if (a.isStaleGhostRisk !== b.isStaleGhostRisk) return a.isStaleGhostRisk ? 1 : -1;
        return a.ageDays - b.ageDays;
      });
      await redis.set(ATS_ACTIVE_INDEX_KEY, JSON.stringify(merged), 'EX', 60 * 60 * 24 * 7).catch(() => {});
      return res.json({
        ok: true,
        keyword,
        liveFound: liveJobs.length,
        newlyAdded: addedCount,
        providersUsed,
        jobs: merged,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/ats/job-detail', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const source = parseAtsProvider(req.query.source);
    const boardSlug = String(req.query.boardSlug || '').trim();
    const externalId = String(req.query.externalId || '').trim();
    if (!source || !boardSlug || !externalId) {
      return res.status(400).json({ error: 'source, boardSlug, and externalId are required' });
    }

    try {
      const raw = await redis.get(ATS_ACTIVE_INDEX_KEY);
      const jobs: NormalizedAtsJob[] = raw ? JSON.parse(raw) : [];
      const idx = jobs.findIndex(
        (j) => j.source === source && j.boardSlug === boardSlug && j.externalId === externalId
      );
      const existing = idx >= 0 ? jobs[idx] : null;
      const hydrated = await fetchFullJobDescription({
        source,
        boardSlug,
        externalId,
        descriptionText: existing?.descriptionText || '',
        descriptionHtml: existing?.descriptionHtml || '',
      });

      if (existing && hydrated.descriptionText.length > (existing.descriptionText || '').length) {
        jobs[idx] = {
          ...existing,
          descriptionText: hydrated.descriptionText,
          descriptionHtml: hydrated.descriptionHtml,
        };
        await redis.set(ATS_ACTIVE_INDEX_KEY, JSON.stringify(jobs), 'EX', 60 * 60 * 24 * 7).catch(() => {});
      }

      return res.json({
        ok: true,
        descriptionText: hydrated.descriptionText,
        descriptionHtml: hydrated.descriptionHtml,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/ats/scan-cv', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      candidateId?: string;
      job?: {
        source?: string;
        boardSlug?: string;
        externalId?: string;
        company?: string;
        title?: string;
        location?: string;
        descriptionText?: string;
      };
    };
    if (!body.candidateId || !body.job?.title) {
      return res.status(400).json({ error: 'candidateId and job are required' });
    }
    const cand = await loadScopedCandidate(req, body.candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    let jdText = String(body.job.descriptionText || '');
    const provider = parseAtsProvider(body.job.source);
    if (jdText.length < 350 && provider && body.job.boardSlug && body.job.externalId) {
      const hydrated = await fetchFullJobDescription({
        source: provider,
        boardSlug: body.job.boardSlug,
        externalId: body.job.externalId,
        descriptionText: jdText,
        descriptionHtml: '',
      });
      if (hydrated.descriptionText) jdText = hydrated.descriptionText;
    }

    const snapshot = buildCandidateCvSnapshot(cand);
    const jdKeywords = extractJdKeywords(jdText, body.job.title || '');
    const candText = `${snapshot.summary} ${snapshot.skills.join(' ')} ${snapshot.bullets.join(' ')}`.toLowerCase();

    const matchedKeywords = jdKeywords.filter((k) => candText.includes(k.toLowerCase()));
    const missingKeywords = jdKeywords.filter((k) => !candText.includes(k.toLowerCase())).slice(0, 8);
    const fitScore = jdKeywords.length
      ? Math.min(96, Math.max(42, Math.round(40 + (matchedKeywords.length / jdKeywords.length) * 56)))
      : computeKeywordFit(cand, jdText, body.job.title || '');

    const guardrails = await checkApplicationGuardrails(
      supabase,
      redis,
      cand.id,
      body.job.company || '',
      body.job.title || ''
    );

    return res.json({
      ok: true,
      descriptionText: jdText,
      candidate: snapshot,
      scan: {
        matchScore: fitScore,
        matchedKeywords,
        missingKeywords,
      },
      guardrails,
    });
  });

  router.post('/ats/tailor-cv', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      candidateId?: string;
      job?: {
        company?: string;
        title?: string;
        location?: string;
        descriptionText?: string;
      };
    };
    if (!body.candidateId || !body.job?.title) {
      return res.status(400).json({ error: 'candidateId and job are required' });
    }
    const cand = await loadScopedCandidate(req, body.candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const before = buildCandidateCvSnapshot(cand);
    const jdKeywords = extractJdKeywords(body.job.descriptionText || '', body.job.title || '');
    const candLower = before.skills.map((s) => s.toLowerCase());
    const addedKeywords = jdKeywords.filter((k) => !candLower.includes(k.toLowerCase())).slice(0, 6);

    let afterSummary = `${before.fullName} (${before.totalExperienceYears}+ yrs) — targeting ${body.job.title} at ${body.job.company || 'Employer'}. Proven background across ${[...before.skills.slice(0, 6), ...addedKeywords.slice(0, 3)].join(', ')}, delivering scalable production outcomes in ${before.location}.`;
    let afterBullets = [
      `Aligned ${before.totalExperienceYears}+ yrs of ${(cand.target_roles || [])[0] || 'delivery'} expertise with ${body.job.company || 'company'}'s ${body.job.title} scope across ${before.skills.slice(0, 5).join(', ')}.`,
      ...before.bullets.slice(0, 2),
    ];
    let whyInterested = `Excited about the ${body.job.title} role at ${body.job.company || 'your team'} — my ${before.totalExperienceYears}+ years of experience in ${before.skills.slice(0, 5).join(', ')} maps directly to your JD requirements.`;

    if (env.GROQ_API_KEY) {
      const models = [env.GROQ_MODEL, 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'].filter(Boolean);
      for (const model of Array.from(new Set(models))) {
        try {
          const aiRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${env.GROQ_API_KEY}`,
            },
            body: JSON.stringify({
              model,
              temperature: 0.2,
              max_tokens: 900,
              messages: [
                {
                  role: 'system',
                  content:
                    'You are a fact-locked ATS resume editor. NEVER invent fake employers, degrees, or years. Only rephrase and emphasize verified candidate skills to align with the JD. Respond ONLY with valid JSON: {"summary": string, "bullets": string[], "addedKeywords": string[], "whyInterested": string}',
                },
                {
                  role: 'user',
                  content: `CANDIDATE: ${before.fullName} (${before.totalExperienceYears} yrs, ${before.location})\nEXISTING SUMMARY: ${before.summary}\nVERIFIED SKILLS: ${before.skills.join(', ')}\nTARGET JOB: ${body.job.title} at ${body.job.company || ''}\nJD EXCERPT: ${String(body.job.descriptionText || '').slice(0, 2200)}`,
                },
              ],
            }),
          });
          if (!aiRes.ok) continue;
          const j = (await aiRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const raw = String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
          const m = raw.match(/\{[\s\S]*\}/);
          if (!m) continue;
          const parsed = JSON.parse(m[0]) as {
            summary?: string;
            bullets?: string[];
            addedKeywords?: string[];
            whyInterested?: string;
          };
          if (parsed.summary && parsed.summary.length > 30) afterSummary = parsed.summary.trim();
          if (Array.isArray(parsed.bullets) && parsed.bullets.length) {
            afterBullets = parsed.bullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 4);
          }
          if (parsed.whyInterested && parsed.whyInterested.length > 20) {
            whyInterested = parsed.whyInterested.trim();
          }
          break;
        } catch {
          // try next model or deterministic fallback
        }
      }
    }

    return res.json({
      ok: true,
      before: {
        summary: before.summary,
        skills: before.skills.slice(0, 12),
        bullets: before.bullets,
      },
      after: {
        summary: afterSummary,
        addedKeywords,
        prioritizedSkills: Array.from(new Set([...addedKeywords, ...before.skills])).slice(0, 16),
        bullets: afterBullets,
        screeningAnswers: {
          summary: afterSummary,
          whyInterested,
          workAuthorization: 'Yes, authorized to work in India.',
        },
      },
    });
  });

  router.post('/ats/prepare-application', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      candidateId?: string;
      job?: {
        source?: string;
        externalId?: string;
        company?: string;
        title?: string;
        location?: string;
        applyUrl?: string;
        hostedUrl?: string;
        ageDays?: number;
        isStaleGhostRisk?: boolean;
      };
      cvMode?: 'existing' | 'tailored';
      tailoredCv?: {
        summary?: string;
        prioritizedSkills?: string[];
        bullets?: string[];
      } | null;
      screeningAnswers?: {
        summary?: string;
        whyInterested?: string;
        workAuthorization?: string;
      };
    };

    if (!body.candidateId || !body.job?.externalId || !body.job?.title) {
      return res.status(400).json({ error: 'candidateId and job details are required' });
    }
    const cand = await loadScopedCandidate(req, body.candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const snap = buildCandidateCvSnapshot(cand);
    const nameParts = String(cand.locked_full_name || '').trim().split(/\s+/);
    const firstName = nameParts[0] || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    const useTailored = body.cvMode === 'tailored' && Boolean(body.tailoredCv?.summary);
    const finalSummary = useTailored ? String(body.tailoredCv?.summary || snap.summary) : snap.summary;
    const finalSkills =
      useTailored && Array.isArray(body.tailoredCv?.prioritizedSkills) && body.tailoredCv!.prioritizedSkills.length
        ? body.tailoredCv!.prioritizedSkills
        : snap.skills;
    const finalBullets =
      useTailored && Array.isArray(body.tailoredCv?.bullets) && body.tailoredCv!.bullets.length
        ? body.tailoredCv!.bullets
        : snap.bullets;

    const suffix = useTailored ? 'Tailored_Resume' : 'Resume';
    const filename = `${String(cand.locked_full_name || 'Candidate').replace(/\s+/g, '_')}_${suffix}.pdf`;
    const pdfBuf = buildSimpleResumePdfBuffer([
      `${cand.locked_full_name} — ${body.job.title}`,
      `${snap.email} | ${snap.phone} | ${snap.location}`,
      `Application: ${body.job.title} at ${body.job.company || ''}`,
      '------------------------------------------------------------------------',
      'PROFESSIONAL SUMMARY',
      finalSummary,
      '------------------------------------------------------------------------',
      'CORE SKILLS',
      finalSkills.slice(0, 18).join(', '),
      '------------------------------------------------------------------------',
      'EXPERIENCE HIGHLIGHTS',
      ...finalBullets.map((b) => `- ${b}`),
    ]);

    const guardrails = await checkApplicationGuardrails(
      supabase,
      redis,
      cand.id,
      body.job.company || '',
      body.job.title || ''
    );

    const payload = {
      ok: true,
      cvMode: useTailored ? 'tailored' : 'existing',
      candidate: {
        id: cand.id,
        fullName: cand.locked_full_name,
        firstName,
        lastName,
        email: snap.email,
        phone: snap.phone,
        location: snap.location,
        linkedinUrl: snap.linkedinUrl,
        githubUrl: snap.githubUrl,
        portfolioUrl: snap.portfolioUrl,
        noticePeriod: snap.noticePeriod,
        currentCtc: snap.currentCtc === 'Not specified' ? '' : snap.currentCtc,
        expectedCtc: snap.expectedCtc === 'Not specified' ? '' : snap.expectedCtc,
        totalExperienceYears: snap.totalExperienceYears,
        targetRoles: cand.target_roles || [],
        skills: finalSkills,
      },
      screeningAnswers: {
        summary: body.screeningAnswers?.summary || finalSummary,
        whyInterested:
          body.screeningAnswers?.whyInterested ||
          `Excited about the ${body.job.title} role at ${body.job.company || 'your organization'} — my ${snap.totalExperienceYears}+ yrs background in ${finalSkills.slice(0, 5).join(', ')} aligns strongly.`,
        workAuthorization: body.screeningAnswers?.workAuthorization || 'Yes, authorized to work in India.',
      },
      resume: {
        filename,
        hasBaseCv: Boolean(cand.base_cv_html),
        mimeType: 'application/pdf',
        downloadUrl: `/api/extension/resume/${encodeURIComponent(cand.id)}`,
        base64Pdf: pdfBuf.toString('base64'),
      },
      guardrails,
      matchedJob: {
        source: body.job.source || 'greenhouse',
        externalId: body.job.externalId,
        company: body.job.company || '',
        title: body.job.title,
        location: body.job.location || 'India',
        applyUrl: body.job.applyUrl || body.job.hostedUrl || '',
        hostedUrl: body.job.hostedUrl || body.job.applyUrl || '',
        isStaleGhostRisk: Boolean(body.job.isStaleGhostRisk),
        ageDays: Number(body.job.ageDays || 0),
      },
    };

    const prepKey = `autoshortlist:ats_prepared:${body.job.externalId}:${cand.id}`;
    await redis.set(prepKey, JSON.stringify(payload), 'EX', 60 * 60 * 24);
    const actorId =
      req.user?.id ||
      (req as AuthedRequest & { extSession?: ExtTokenSession }).extSession?.userId ||
      '';
    if (actorId) {
      await redis.set(`autoshortlist:ats_prepared_latest:${actorId}`, JSON.stringify(payload), 'EX', 1800);
    }

    const baseUrl = String(body.job.applyUrl || body.job.hostedUrl || '').split('#')[0];
    const launchUrl = baseUrl
      ? `${baseUrl}#gs_job=${encodeURIComponent(body.job.externalId)}&gs_cand=${encodeURIComponent(cand.id)}`
      : '';

    return res.status(201).json({
      ok: true,
      preparedEndpoint: `/api/extension/ats/autofill-payload?jobId=${encodeURIComponent(body.job.externalId)}&candidateId=${encodeURIComponent(cand.id)}`,
      launchUrl,
      cvMode: payload.cvMode,
      guardrails,
    });
  });

  router.post('/ats/mark-applied', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      candidateId?: string;
      jobId?: string;
      source?: string;
      company?: string;
      title?: string;
      url?: string;
    };
    if (!body.candidateId || !body.jobId || !body.title) {
      return res.status(400).json({ error: 'candidateId, jobId, and title are required' });
    }
    const cand = await loadScopedCandidate(req, body.candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const mod = parseAtsProvider(body.source) || 'greenhouse';
    const { data: existing } = await supabase
      .from('applied_jobs')
      .select('id')
      .eq('candidate_id', cand.id)
      .eq('module', mod)
      .eq('external_job_id', String(body.jobId))
      .maybeSingle();

    if (!existing) {
      await supabase.from('applied_jobs').insert({
        candidate_id: cand.id,
        module: mod,
        external_job_id: String(body.jobId),
        title: String(body.title).slice(0, 200),
        company: String(body.company || 'Company').slice(0, 150),
        url: String(body.url || ''),
        status: 'APPLIED',
        fit_score: 85,
      });
    }

    await recordApplicationAudit(supabase, redis, {
      candidateId: cand.id,
      track: 'ats',
      source: mod,
      company: String(body.company || 'Company'),
      title: String(body.title),
      url: String(body.url || ''),
    });

    return res.json({ ok: true, status: 'APPLIED', duplicate: Boolean(existing) });
  });

  // ============================================================================
  // ATS CV Studio Endpoints (Strictly isolated from Naukri!)
  // ============================================================================
  router.get('/cv/:candidateId', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const cand = await loadScopedCandidate(req, String(req.params.candidateId || ''));
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const breakdown = (cand.cv_rating_breakdown || {}) as Record<string, unknown>;
    const existingMaster = (breakdown.atsMasterCv || null) as Record<string, unknown> | null;
    const versions = Array.isArray(breakdown.atsMasterCvVersions)
      ? (breakdown.atsMasterCvVersions as Array<Record<string, unknown>>)
      : [];

    if (existingMaster) {
      return res.json({ ok: true, masterCv: existingMaster, versions, isNewDraft: false });
    }

    // Build clean initial draft (without modifying Naukri or DB)
    const expYears = cand.total_experience_years ?? 0;
    const candidateType = expYears > 0 ? 'EXPERIENCED' : 'FRESHER';
    const draft = {
      candidateType,
      templateId: 'executive',
      fullName: cand.locked_full_name || '',
      headline: (cand.target_roles || [])[0] || (candidateType === 'FRESHER' ? 'Software Engineer Trainee' : 'Senior Software Engineer'),
      email: cand.email || '',
      phone: cand.phone || '',
      location: cand.current_location || 'India',
      linkedinUrl: '',
      githubUrl: '',
      portfolioUrl: '',
      totalExperienceYears: expYears,
      noticePeriod: cand.notice_period || (candidateType === 'FRESHER' ? 'Immediate' : '30 days'),
      currentCtc: cand.current_ctc || '',
      expectedCtc: cand.expected_ctc || '',
      summary:
        candidateType === 'FRESHER'
          ? `Motivated graduate targeting ${(cand.target_roles || [])[0] || 'Software Engineering'} roles with hands-on project skills in ${(cand.approved_keywords || []).slice(0, 8).join(', ') || 'modern software development'}.`
          : `Results-driven ${(cand.target_roles || [])[0] || 'Technology'} professional with ${expYears}+ years of experience in ${(cand.approved_keywords || []).slice(0, 8).join(', ') || 'enterprise systems'}.`,
      skills: cand.approved_keywords || [],
      experience: [],
      projects: [],
      education: [],
      certifications: [],
      version: 0,
      updatedAt: null,
    };

    return res.json({ ok: true, masterCv: draft, versions, isNewDraft: true });
  });

  router.post('/cv/:candidateId/parse', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const cand = await loadScopedCandidate(req, String(req.params.candidateId || ''));
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const rawText = String((req.body || {}).rawText || '').trim();
    if (rawText.length < 30) {
      return res.status(400).json({ error: 'Please paste or upload at least 30 characters of existing resume text.' });
    }

    let parsed: Record<string, unknown> | null = null;
    if (env.GROQ_API_KEY) {
      const models = [env.GROQ_MODEL, 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'].filter(Boolean);
      for (const model of Array.from(new Set(models))) {
        try {
          const aiRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
            body: JSON.stringify({
              model,
              temperature: 0.1,
              max_tokens: 1800,
              messages: [
                {
                  role: 'system',
                  content:
                    'Extract structured ATS resume JSON strictly from the provided resume text. NEVER invent employers, degrees, or dates. Return ONLY valid JSON with keys: {"candidateType":"FRESHER"|"EXPERIENCED","headline":string,"summary":string,"phone":string,"location":string,"linkedinUrl":string,"githubUrl":string,"totalExperienceYears":number,"skills":string[],"experience":[{"role":string,"company":string,"startMonth":string,"startYear":string,"endMonth":string,"endYear":string,"current":boolean,"location":string,"bullets":string[]}],"projects":[{"name":string,"techStack":string,"bullets":string[]}],"education":[{"degree":string,"stream":string,"institution":string,"year":string,"score":string}],"certifications":string[]}',
                },
                {
                  role: 'user',
                  content: `CANDIDATE NAME: ${cand.locked_full_name}\nRAW RESUME TEXT:\n${rawText.slice(0, 6500)}`,
                },
              ],
            }),
          });
          if (!aiRes.ok) continue;
          const data = (await aiRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = String(data.choices?.[0]?.message?.content || '')
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .trim();
          const m = content.match(/\{[\s\S]*\}/);
          if (!m) continue;
          parsed = JSON.parse(m[0]) as Record<string, unknown>;
          break;
        } catch {
          // try next model
        }
      }
    }

    if (!parsed) {
      // Deterministic fallback parser if LLM unavailable
      const extractedSkills = extractJdKeywords(rawText, '');
      const hasExp = /\b(20\d{2}\s*[-–]\s*(20\d{2}|present|current)|\d+\+?\s*years?\s+of\s+experience)\b/i.test(rawText);
      parsed = {
        candidateType: hasExp ? 'EXPERIENCED' : 'FRESHER',
        headline: (cand.target_roles || [])[0] || 'Candidate',
        summary: rawText.split(/\n+/).slice(0, 3).join(' ').slice(0, 420),
        skills: Array.from(new Set([...(cand.approved_keywords || []), ...extractedSkills])),
        experience: [],
        projects: [],
        education: [],
        certifications: [],
      };
    }

    return res.json({
      ok: true,
      parsed: {
        ...parsed,
        fullName: cand.locked_full_name,
        email: cand.email || '',
      },
    });
  });

  router.post('/cv/:candidateId/save', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const cand = await loadScopedCandidate(req, String(req.params.candidateId || ''));
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const body = (req.body || {}) as {
      masterCv?: Record<string, unknown>;
      renderedHtml?: string;
      atsScore?: number;
    };
    if (!body.masterCv || typeof body.masterCv !== 'object') {
      return res.status(400).json({ error: 'masterCv payload is required' });
    }

    const breakdown = (cand.cv_rating_breakdown || {}) as Record<string, unknown>;
    const prevMaster = (breakdown.atsMasterCv || null) as Record<string, unknown> | null;
    const prevVersions = Array.isArray(breakdown.atsMasterCvVersions)
      ? (breakdown.atsMasterCvVersions as Array<Record<string, unknown>>)
      : [];

    const nextVersion = Number(prevMaster?.version || 0) + 1;
    const nowIso = new Date().toISOString();
    const savedMaster: Record<string, unknown> = {
      ...body.masterCv,
      fullName: cand.locked_full_name,
      version: nextVersion,
      updatedAt: nowIso,
    };

    const nextVersions = prevMaster
      ? [
          {
            version: Number(prevMaster.version || 1),
            savedAt: String(prevMaster.updatedAt || nowIso),
            candidateType: String(prevMaster.candidateType || 'EXPERIENCED'),
            headline: String(prevMaster.headline || ''),
            snapshot: prevMaster,
          },
          ...prevVersions,
        ].slice(0, 5)
      : prevVersions;

    const nextBreakdown = {
      ...breakdown,
      atsMasterCv: savedMaster,
      atsMasterCvVersions: nextVersions,
    };

    const skills = Array.isArray(savedMaster.skills)
      ? Array.from(new Set((savedMaster.skills as string[]).map((s) => String(s).trim()).filter(Boolean))).slice(0, 30)
      : cand.approved_keywords;

    const updatePatch: Record<string, unknown> = {
      cv_rating_breakdown: nextBreakdown,
      master_cv_score: typeof body.atsScore === 'number' ? Math.round(body.atsScore) : cand.master_cv_score,
      work_status: savedMaster.candidateType === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED',
      total_experience_years:
        typeof savedMaster.totalExperienceYears === 'number'
          ? savedMaster.totalExperienceYears
          : cand.total_experience_years,
      current_location: String(savedMaster.location || cand.current_location || 'India'),
      notice_period: String(savedMaster.noticePeriod || cand.notice_period || '') || null,
      current_ctc: String(savedMaster.currentCtc || cand.current_ctc || '') || null,
      expected_ctc: String(savedMaster.expectedCtc || cand.expected_ctc || '') || null,
      approved_keywords: skills,
    };
    if (body.renderedHtml) {
      updatePatch.base_cv_html = String(body.renderedHtml).slice(0, 120_000);
    }

    const { error: updErr } = await supabase
      .from('candidates')
      .update(updatePatch)
      .eq('id', cand.id);

    if (updErr) return res.status(500).json({ error: updErr.message });

    return res.json({
      ok: true,
      masterCv: savedMaster,
      versions: nextVersions,
      version: nextVersion,
    });
  });

  // AI Section Assistant for ATS CV Studio (summary, skills, role bullets, project bullets)
  router.post('/cv/:candidateId/ai-assist', requirePortalOrExtensionAuth, async (req: AuthedRequest, res) => {
    const cand = await loadScopedCandidate(req, String(req.params.candidateId || ''));
    if (!cand) return res.status(404).json({ error: 'Candidate not found in your organization' });

    const body = (req.body || {}) as {
      section?: 'summary' | 'skills' | 'role' | 'project';
      candidateType?: 'FRESHER' | 'EXPERIENCED';
      headline?: string;
      location?: string;
      totalExperienceYears?: number;
      skills?: string[];
      role?: string;
      company?: string;
      projectName?: string;
      techStack?: string;
      existingText?: string;
    };

    const section = body.section;
    if (!section || !['summary', 'skills', 'role', 'project'].includes(section)) {
      return res.status(400).json({ error: 'section must be summary, skills, role, or project' });
    }

    const level = body.candidateType === 'FRESHER' ? 'FRESHER' : 'EXPERIENCED';
    const headline = String(body.headline || (cand.target_roles || [])[0] || 'Software Engineer').trim();
    const skills = Array.isArray(body.skills) && body.skills.length ? body.skills : cand.approved_keywords || [];
    const expYears = Number(body.totalExperienceYears ?? cand.total_experience_years ?? 0);

    let systemPrompt = '';
    let userPrompt = '';

    if (section === 'summary') {
      systemPrompt =
        'You write crisp, high-impact ATS resume summaries (2-4 sentences, max 420 chars). Never invent fake employers or degrees. Return ONLY valid JSON: {"summary": string}';
      userPrompt = `Level: ${level}\nCandidate: ${cand.locked_full_name}\nTarget Headline: ${headline}\nExperience: ${expYears} years\nLocation: ${body.location || cand.current_location || 'India'}\nSkills: ${skills.join(', ')}\nDraft/Notes: ${body.existingText || ''}`;
    } else if (section === 'skills') {
      systemPrompt =
        'You suggest 12-18 relevant, recruiter-searched ATS technical & domain skills for the target role. Merge with existing skills cleanly without fluff. Return ONLY valid JSON: {"skills": string[]}';
      userPrompt = `Level: ${level}\nTarget Headline: ${headline}\nExisting Skills: ${skills.join(', ')}`;
    } else if (section === 'role') {
      systemPrompt =
        'You write 3-4 crisp, ATS-optimized resume achievement bullets starting with strong action verbs and realistic impact phrasing (no fabricated fake company claims). Return ONLY valid JSON: {"bullets": string[]}';
      userPrompt = `Level: ${level}\nRole: ${body.role || headline}\nCompany: ${body.company || 'Organization'}\nSkills: ${skills.slice(0, 12).join(', ')}\nExisting Bullets/Notes: ${body.existingText || ''}`;
    } else {
      systemPrompt =
        'You write 3 crisp, ATS-optimized resume project bullets covering architecture, implementation, and measurable outcome. Return ONLY valid JSON: {"bullets": string[]}';
      userPrompt = `Level: ${level}\nProject Name: ${body.projectName || 'Core Platform Project'}\nTech Stack: ${body.techStack || skills.slice(0, 8).join(', ')}\nExisting Notes: ${body.existingText || ''}`;
    }

    if (env.GROQ_API_KEY) {
      const models = [env.GROQ_MODEL, 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'].filter(Boolean);
      for (const model of Array.from(new Set(models))) {
        try {
          const aiRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
            body: JSON.stringify({
              model,
              temperature: 0.25,
              max_tokens: 900,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
            }),
          });
          if (!aiRes.ok) continue;
          const data = (await aiRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = String(data.choices?.[0]?.message?.content || '')
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .trim();
          const m = content.match(/\{[\s\S]*\}/);
          if (!m) continue;
          const parsed = JSON.parse(m[0]) as Record<string, unknown>;
          return res.json({ ok: true, section, ...parsed });
        } catch {
          // try next model
        }
      }
    }

    // Deterministic fallbacks if LLM unavailable
    if (section === 'summary') {
      const summary =
        level === 'FRESHER'
          ? `Motivated ${headline} graduate with hands-on project experience across ${skills.slice(0, 7).join(', ') || 'modern software engineering'}. Eager to contribute clean, reliable code and grow within a high-impact engineering team.`
          : `Results-driven ${headline} with ${expYears}+ years of experience delivering scalable systems across ${skills.slice(0, 7).join(', ') || 'enterprise platforms'}. Proven track record in reliability, cross-functional execution, and measurable business outcomes.`;
      return res.json({ ok: true, section, summary });
    }
    if (section === 'skills') {
      const defaults = ['System Design', 'REST APIs', 'SQL', 'Git', 'Agile', 'CI/CD', 'Cloud Architecture', 'Problem Solving'];
      return res.json({ ok: true, section, skills: Array.from(new Set([...skills, ...defaults])).slice(0, 16) });
    }
    if (section === 'role') {
      return res.json({
        ok: true,
        section,
        bullets: [
          `Designed and delivered core ${body.role || headline} modules at ${body.company || 'the organization'} utilizing ${skills.slice(0, 4).join(', ') || 'modern technologies'}.`,
          `Collaborated across engineering and product stakeholders to improve release velocity, code quality, and production stability.`,
          `Streamlined workflows and automated testing/monitoring to reduce turnaround time and recurring operational issues.`,
        ],
      });
    }
    return res.json({
      ok: true,
      section,
      bullets: [
        `Built ${body.projectName || 'end-to-end application'} using ${body.techStack || skills.slice(0, 4).join(', ') || 'full-stack technologies'} with clean modular architecture.`,
        `Implemented core APIs, validation, and responsive UI components ensuring fast load times and reliable data handling.`,
        `Tested and deployed the solution with structured error handling and documentation for maintainability.`,
      ],
    });
  });

  router.post('/score', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Companion Key' });

    const body = (req.body || {}) as {
      candidateId?: string;
      title?: string;
      company?: string;
      jdText?: string;
    };

    if (!body.candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: cand, error } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', body.candidateId)
      .single();

    if (error || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (sess.role === 'INSTITUTE_ADMIN' && cand.institute_id !== sess.instituteId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (sess.role === 'INDIVIDUAL_USER' && cand.id !== sess.candidateId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const candidate = cand as CandidateRow;
    const title = String(body.title || '').trim();
    const jdText = String(body.jdText || '').trim();

    let fitScore = computeKeywordFit(candidate, jdText, title);
    if (env.GROQ_API_KEY && jdText.length > 40) {
      try {
        const aiRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
          body: JSON.stringify({
            model: env.GROQ_MODEL,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content: 'Score JD fit from 0 to 100 for the candidate. Respond ONLY with JSON: { "fitScore": number }',
              },
              {
                role: 'user',
                content: `ROLES: ${(candidate.target_roles || []).join(', ')}\nSKILLS: ${(candidate.approved_keywords || []).join(', ')}\nJOB: ${title} at ${body.company || ''}\nJD: ${jdText.slice(0, 3000)}`,
              },
            ],
          }),
        });
        if (aiRes.ok) {
          const json = (await aiRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const parsed = JSON.parse(json.choices?.[0]?.message?.content || '{}') as { fitScore?: number };
          if (typeof parsed.fitScore === 'number' && Number.isFinite(parsed.fitScore)) {
            fitScore = Math.max(0, Math.min(100, Math.round(parsed.fitScore)));
          }
        }
      } catch {
        // fallback to deterministic keyword fit score
      }
    }

    return res.json({ fitScore, shouldApply: fitScore >= 65 });
  });

  router.post('/log-application', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Companion Key' });

    const body = (req.body || {}) as {
      candidateId?: string;
      module?: 'naukri' | 'greenhouse' | 'lever' | 'ashby';
      externalJobId?: string;
      title?: string;
      company?: string;
      url?: string;
      status?: 'APPLIED' | 'EXTERNAL_REDIRECT' | 'FAILED';
      fitScore?: number;
    };

    const mod =
      body.module === 'greenhouse' || body.module === 'lever' || body.module === 'ashby' || body.module === 'naukri'
        ? body.module
        : null;
    if (!mod || !body.candidateId || !body.externalJobId || !body.url) {
      return res.status(400).json({ error: 'candidateId, module, externalJobId, and url are required' });
    }

    const { data: cand, error: candErr } = await supabase
      .from('candidates')
      .select('id, institute_id, naukri_status')
      .eq('id', body.candidateId)
      .single();

    if (candErr || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (sess.role === 'INSTITUTE_ADMIN' && cand.institute_id !== sess.instituteId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (sess.role === 'INDIVIDUAL_USER' && cand.id !== sess.candidateId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const status = body.status === 'EXTERNAL_REDIRECT' || body.status === 'FAILED' ? body.status : 'APPLIED';
    const fitScore = typeof body.fitScore === 'number' ? Math.round(body.fitScore) : 80;

    const { data: existing } = await supabase
      .from('applied_jobs')
      .select('id')
      .eq('candidate_id', cand.id)
      .eq('module', mod)
      .eq('external_job_id', String(body.externalJobId))
      .maybeSingle();

    if (!existing) {
      const { error: insErr } = await supabase.from('applied_jobs').insert({
        candidate_id: cand.id,
        module: mod,
        external_job_id: String(body.externalJobId),
        title: String(body.title || 'Role').slice(0, 200),
        company: String(body.company || 'Company').slice(0, 150),
        url: String(body.url),
        status,
        fit_score: fitScore,
      });
      if (insErr) return res.status(400).json({ error: insErr.message });

      await supabase.rpc('append_candidate_application', {
        p_candidate_id: cand.id,
        p_entry: {
          module: mod,
          externalJobId: String(body.externalJobId),
          title: String(body.title || 'Role'),
          company: String(body.company || 'Company'),
          status,
          appliedAt: new Date().toISOString(),
        },
      });
    }

    if (mod === 'naukri' && cand.naukri_status !== 'ACTIVE') {
      await supabase.from('candidates').update({ naukri_status: 'ACTIVE', status: 'ACTIVE' }).eq('id', cand.id);
    }

    await recordApplicationAudit(supabase, redis, {
      candidateId: cand.id,
      track: mod === 'naukri' ? 'naukri' : 'ats',
      source: mod,
      company: String(body.company || 'Company'),
      title: String(body.title || 'Role'),
      url: String(body.url || ''),
    });

    return res.json({ ok: true, duplicate: Boolean(existing) });
  });

  return router;
}
