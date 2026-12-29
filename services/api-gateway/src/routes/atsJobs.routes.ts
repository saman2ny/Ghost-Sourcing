/**
 * Direct Career Boards API routes:
 * - POST /api/jobs/ingest (X-Ingest-Secret timing-safe protected JobSpy ingest)
 * - GET  /api/ats/jobs/:id/detail (lazy BambooHR/Rippling JD hydration with SSRF checks)
 * - GET  /api/ats/jobs/:id/dedupe-check (read-only cross-track Naukri + ATS dedupe guard)
 * - POST /api/ats/jobs/:id/apply (application logging with 409 duplicate guard)
 * - GET/PUT /api/candidates/:id/apply-defaults (org-scoped Candidate Default Answers Vault)
 *
 * Failure behavior: fails closed (503/401) on missing/invalid ingest secret, returns
 * 400 on malformed payloads or unsafe identifiers, and never logs secrets or candidate PII.
 */

import { Router } from 'express';
import { SupabaseClient } from '@autoshortlist/shared-core';
import Redis from 'ioredis';
import { AuthedRequest } from '../middleware/auth';
import { requireEntitlement } from '../services/entitlements.service';
import {
  ATS_ACTIVE_INDEX_KEY,
  JOBSPY_ACTIVE_INDEX_KEY,
  NormalizedAtsJob,
  hydrateLazyAtsJobDetail,
  loadMergedActiveJobs,
  mergeDuplicateJob,
  normalizeExternalIngestedJob,
} from '../workers/atsPoller';
import { recordJobSpySyncStatus } from '../workers/atsSyncScheduler';
import { buildJobDedupeKey } from '../adapters/jobSourceAdapter';
import {
  isSafeIdentifier,
  sanitizeText,
  validateApplyDefaultsPayload,
  validateAtsApplyPayload,
  verifyTimingSafeSecret,
} from '../utils/jobSanitizer';
import { recordApplicationAudit } from '../services/jobEnrichment';

const MAX_INGEST_BATCH = 100;
const APPLY_RECORD_PREFIX = 'autoshortlist:ats_applied:';

function findJobById(jobs: NormalizedAtsJob[], rawId: string): { idx: number; job: NormalizedAtsJob } | null {
  const decoded = decodeURIComponent(rawId);
  const idx = jobs.findIndex(
    (j) =>
      j.id === decoded ||
      `${j.source}:${j.externalId}` === decoded ||
      j.externalId === decoded
  );
  return idx >= 0 ? { idx, job: jobs[idx] } : null;
}

export function createAtsJobsRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: (req: AuthedRequest, res: any, next: any) => void
): Router {
  const router = Router();

  async function loadScopedCandidate(req: AuthedRequest, candidateId: string): Promise<any | null> {
    if (!req.user || !isSafeIdentifier(candidateId, 80)) return null;
    let q = supabase.from('candidates').select('*').eq('id', candidateId).limit(1);
    if (req.user.role === 'INSTITUTE_ADMIN' && req.user.institute_id) {
      q = q.eq('institute_id', req.user.institute_id);
    } else if (req.user.role === 'INDIVIDUAL_USER' && req.user.candidate_id) {
      q = q.eq('id', req.user.candidate_id);
    } else if (req.user.role !== 'FATHER_ADMIN' && req.user.role !== 'OPS_SUPPORT') {
      return null;
    }
    const { data, error } = await q;
    if (error || !data || !data.length) return null;
    return data[0];
  }

  /**
   * POST /api/jobs/ingest
   * Fails closed if JOB_INGEST_SECRET is unset (503) or mismatched (401).
   */
  router.post('/jobs/ingest', async (req, res) => {
    const expectedSecret = String(process.env.JOB_INGEST_SECRET || '').trim();
    if (!expectedSecret) {
      return res.status(503).json({ error: 'JOB_INGEST_SECRET is not configured' });
    }
    const providedSecret = String(req.headers['x-ingest-secret'] || '').trim();
    if (!verifyTimingSafeSecret(providedSecret, expectedSecret)) {
      return res.status(401).json({ error: 'Invalid or missing X-Ingest-Secret' });
    }

    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Payload must be a JSON object' });
    }

    const source = sanitizeText(body.source || 'jobspy', 40).toLowerCase();
    const rawJobs = body.jobs;
    if (!Array.isArray(rawJobs) || rawJobs.length === 0) {
      return res.status(400).json({ error: 'jobs must be a non-empty array' });
    }
    if (rawJobs.length > MAX_INGEST_BATCH) {
      return res.status(400).json({ error: `jobs array exceeds maximum batch size of ${MAX_INGEST_BATCH}` });
    }

    const normalized: NormalizedAtsJob[] = [];
    let skipped = 0;
    for (const item of rawJobs) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        skipped += 1;
        continue;
      }
      const n = normalizeExternalIngestedJob({
        ...(item as Record<string, unknown>),
        source: (item as Record<string, unknown>).source || source,
      });
      if (n) normalized.push(n);
      else skipped += 1;
    }

    try {
      // Persist JobSpy chunks in a dedicated lightweight Redis key so ingest never blocks
      // or OOMs by re-serializing the 23k+ ATS board index on every batch request.
      const rawCached = await redis.get(JOBSPY_ACTIVE_INDEX_KEY);
      const existing: NormalizedAtsJob[] = rawCached ? JSON.parse(rawCached) : [];
      const byKey = new Map<string, NormalizedAtsJob>();
      for (const j of existing) {
        byKey.set(j.dedupeKey || buildJobDedupeKey(j.company, j.title, j.location), j);
      }

      let added = 0;
      let updated = 0;
      for (const incoming of normalized) {
        const dk = incoming.dedupeKey || buildJobDedupeKey(incoming.company, incoming.title, incoming.location);
        const prev = byKey.get(dk);
        if (prev) {
          byKey.set(dk, mergeDuplicateJob(prev, incoming));
          updated += 1;
        } else {
          byKey.set(dk, incoming);
          added += 1;
        }
      }

      const merged = Array.from(byKey.values()).sort(
        (a, b) => (a.ageHours ?? a.ageDays * 24) - (b.ageHours ?? b.ageDays * 24)
      );
      await redis.set(JOBSPY_ACTIVE_INDEX_KEY, JSON.stringify(merged), 'EX', 60 * 60 * 24 * 7);

      const errorsBySite: Record<string, string> = {};
      if (body.errorsBySite && typeof body.errorsBySite === 'object' && !Array.isArray(body.errorsBySite)) {
        for (const [k, v] of Object.entries(body.errorsBySite as Record<string, unknown>)) {
          errorsBySite[sanitizeText(k, 40)] = sanitizeText(v, 240);
        }
      }
      const warningsBySite: Record<string, string> = {};
      if (body.warningsBySite && typeof body.warningsBySite === 'object' && !Array.isArray(body.warningsBySite)) {
        for (const [k, v] of Object.entries(body.warningsBySite as Record<string, unknown>)) {
          warningsBySite[sanitizeText(k, 40)] = sanitizeText(v, 240);
        }
      }
      const countsByDepartment: Record<string, number> = {};
      if (
        body.countsByDepartment &&
        typeof body.countsByDepartment === 'object' &&
        !Array.isArray(body.countsByDepartment)
      ) {
        for (const [k, v] of Object.entries(body.countsByDepartment as Record<string, unknown>)) {
          const deptKey = sanitizeText(k, 80);
          const countVal = Number(v);
          if (deptKey && Number.isFinite(countVal) && countVal >= 0) {
            countsByDepartment[deptKey] = Math.round(countVal);
          }
        }
      }

      const errorCountsBySite: Record<string, number> = {};
      if (
        body.errorCountsBySite &&
        typeof body.errorCountsBySite === 'object' &&
        !Array.isArray(body.errorCountsBySite)
      ) {
        for (const [k, v] of Object.entries(body.errorCountsBySite as Record<string, unknown>)) {
          const siteKey = sanitizeText(k, 40);
          const countVal = Number(v);
          if (siteKey && Number.isFinite(countVal) && countVal >= 0) {
            errorCountsBySite[siteKey] = Math.round(countVal);
          }
        }
      } else {
        for (const siteKey of Object.keys(errorsBySite)) {
          errorCountsBySite[siteKey] = 1;
        }
      }

      const preserveSyncStatus = body.preserveSyncStatus === true;
      const syncRecord = preserveSyncStatus
        ? null
        : await recordJobSpySyncStatus(
            { redis, supabase },
            { added, updated, skipped, countsByDepartment, errorCountsBySite, errorsBySite, warningsBySite }
          );

      // Fire-and-forget best-effort Supabase persistence so large ingest chunks never hit HTTP ReadTimeout
      if (normalized.length > 0) {
        void supabase
          .from('ats_jobs')
          .upsert(
            normalized.map((j) => ({
              source: j.source,
              external_id: j.externalId,
              board_slug: j.boardSlug,
              company: j.company,
              title: j.title,
              location: j.location,
              description_text: j.descriptionText,
              description_html: j.descriptionHtml,
              apply_url: j.applyUrl,
              hosted_url: j.hostedUrl,
              posted_at: j.publishedAt || j.postedAt,
              first_seen_at: j.firstSeenAt,
              last_seen_at: j.lastSeenAt,
              status: 'active',
              is_stale_ghost_risk: j.isStaleGhostRisk,
              salary_min_inr_lpa: j.salaryMinInrLpa,
              salary_max_inr_lpa: j.salaryMaxInrLpa,
              salary_source: j.salarySource,
              updated_at: j.updatedAt || new Date().toISOString(),
            })),
            { onConflict: 'source,external_id' }
          )
          .then(() => {}, () => {});
      }

      console.log(
        JSON.stringify({
          event: 'jobs_ingest_ok',
          source,
          received: rawJobs.length,
          added,
          updated,
          skipped,
        })
      );

      return res.status(201).json({
        ok: true,
        added,
        updated,
        skipped,
        totalActiveJobs: merged.length,
        syncStatus: syncRecord,
      });
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: 'jobs_ingest_error',
          errorClass: err instanceof Error ? err.name : 'Error',
        })
      );
      return res.status(500).json({ error: 'Ingest failed' });
    }
  });

  /**
   * POST /api/jobs/ondemand-complete
   * Called by jobspy-worker when an on-demand enrichment finishes so the Redis key
   * transitions from `running` to `cooldown` (6h TTL).
   */
  router.post('/jobs/ondemand-complete', async (req, res) => {
    const expectedSecret = String(process.env.JOB_INGEST_SECRET || '').trim();
    if (!expectedSecret) {
      return res.status(503).json({ error: 'JOB_INGEST_SECRET is not configured' });
    }
    const providedSecret = String(req.headers['x-ingest-secret'] || '').trim();
    if (!verifyTimingSafeSecret(providedSecret, expectedSecret)) {
      return res.status(401).json({ error: 'Invalid or missing X-Ingest-Secret' });
    }
    const cacheKey = String((req.body as Record<string, unknown> | null)?.cacheKey || '').trim().toLowerCase();
    if (!/^[a-f0-9]{16,64}$/.test(cacheKey)) {
      return res.status(400).json({ error: 'Invalid cacheKey' });
    }
    // 6-hour cooldown prevents repeated live scraping for the same filter combination.
    await redis.set(`jobspy:ondemand:${cacheKey}`, 'cooldown', 'EX', 60 * 60 * 6).catch(() => {});
    return res.json({ ok: true, status: 'cooldown', cacheKey });
  });

  /**
   * GET /api/ats/jobs/:id/detail
   * Lazy JD detail hydration for BambooHR and Rippling (and summary-only boards).
   */
  router.get('/ats/jobs/:id/detail', requireAuth, async (req: AuthedRequest, res) => {
    const rawId = String(req.params.id || '').trim();
    const querySource = sanitizeText(req.query.source, 40).toLowerCase();
    const querySlug = String(req.query.boardSlug || '').trim();
    const queryExternalId = String(req.query.externalId || '').trim();

    // Strictly validate host-interpolated identifiers for BambooHR/Rippling and block path traversal on all sources.
    if (querySlug && (querySlug.includes('..') || ((querySource === 'bamboohr' || querySource === 'rippling') && !isSafeIdentifier(querySlug)))) {
      return res.status(400).json({ error: 'Invalid boardSlug identifier' });
    }
    if (queryExternalId && (queryExternalId.includes('..') || ((querySource === 'bamboohr' || querySource === 'rippling') && !isSafeIdentifier(queryExternalId)))) {
      return res.status(400).json({ error: 'Invalid externalId identifier' });
    }

    try {
      const mergedJobs = await loadMergedActiveJobs(redis);
      const found = findJobById(mergedJobs, rawId);

      if (!found) {
        if (querySource === 'bamboohr' || querySource === 'rippling') {
          if (!isSafeIdentifier(querySlug) || !isSafeIdentifier(queryExternalId || rawId)) {
            return res.status(400).json({ error: 'Malformed ATS slug or job identifier' });
          }
          return res.status(404).json({ error: 'Job not found in active index' });
        }
        return res.status(404).json({ error: 'Job not found' });
      }

      if (
        (found.job.source === 'bamboohr' || found.job.source === 'rippling') &&
        (!isSafeIdentifier(found.job.boardSlug) || !isSafeIdentifier(found.job.externalId))
      ) {
        return res.status(400).json({ error: 'Malformed ATS slug or job identifier' });
      }

      const outcome = await hydrateLazyAtsJobDetail(found.job, 10_000);
      if (outcome.hydrated) {
        // Persist hydrated full JD back to whichever Redis index owns this job
        const targetKey =
          found.job.source === 'jobspy' ||
          String(found.job.source).endsWith('_jobspy') ||
          found.job.source === 'phenom_direct' ||
          found.job.source === 'eightfold_direct' ||
          found.job.source === 'successfactors_direct'
            ? JOBSPY_ACTIVE_INDEX_KEY
            : ATS_ACTIVE_INDEX_KEY;
        const rawTarget = await redis.get(targetKey).catch(() => null);
        if (rawTarget) {
          const list: NormalizedAtsJob[] = JSON.parse(rawTarget);
          const idx = list.findIndex(
            (j) => j.source === outcome.job.source && j.externalId === outcome.job.externalId
          );
          if (idx >= 0) {
            list[idx] = outcome.job;
            await redis.set(targetKey, JSON.stringify(list), 'EX', 60 * 60 * 24 * 7).catch(() => {});
          }
        }
        await supabase
          .from('ats_jobs')
          .update({
            description_text: outcome.job.descriptionText,
            description_html: outcome.job.descriptionHtml,
            posted_at: outcome.job.publishedAt || outcome.job.postedAt,
            is_stale_ghost_risk: outcome.job.isStaleGhostRisk,
            updated_at: new Date().toISOString(),
          })
          .eq('source', outcome.job.source)
          .eq('external_id', outcome.job.externalId)
          .then(() => {}, () => {});
      }

      return res.json({
        ok: true,
        hydrated: outcome.hydrated,
        warning: outcome.warning || null,
        job: outcome.job,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'INVALID_IDENTIFIER' || msg === 'DISALLOWED_DETAIL_HOST') {
        return res.status(400).json({ error: 'Malformed ATS slug or disallowed host' });
      }
      return res.status(200).json({
        ok: true,
        hydrated: false,
        warning: 'Upstream detail unavailable; showing cached metadata',
        job: null,
      });
    }
  });

  /**
   * GET /api/ats/jobs/:id/dedupe-check?candidateId=...
   * Cross-track duplicate guard checking BOTH ATS applications and Naukri applications (read-only).
   */
  router.get('/ats/jobs/:id/dedupe-check', requireAuth, async (req: AuthedRequest, res) => {
    const candidateId = String(req.query.candidateId || '').trim();
    if (!candidateId || !isSafeIdentifier(candidateId, 80)) {
      return res.status(400).json({ error: 'Valid candidateId query parameter is required' });
    }
    const cand = await loadScopedCandidate(req, candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in organization' });

    const jobs = await loadMergedActiveJobs(redis);
    const found = findJobById(jobs, String(req.params.id || ''));
    if (!found) return res.status(404).json({ error: 'Job not found' });

    const job = found.job;
    const dk = job.dedupeKey || buildJobDedupeKey(job.company, job.title, job.location);
    const orgId = req.user?.institute_id || cand.institute_id || 'personal';

    // 1. Check ATS application record in Redis + application_audit
    try {
      const rawAts = await redis.get(`${APPLY_RECORD_PREFIX}${orgId}:${candidateId}:${dk}`);
      if (rawAts) {
        const rec = JSON.parse(rawAts) as { appliedAt: string; status: string };
        return res.json({
          alreadyApplied: true,
          track: 'ATS',
          appliedAt: rec.appliedAt,
          status: rec.status || 'APPLIED',
        });
      }
    } catch {
      // ignore cache miss
    }

    // 2. Check application_audit table (covers both ATS and Naukri tracks)
    try {
      const { data: auditRows } = await supabase
        .from('application_audit')
        .select('track, applied_at')
        .eq('candidate_id', candidateId)
        .eq('dedupe_key', dk)
        .limit(1);
      if (auditRows && auditRows.length > 0) {
        return res.json({
          alreadyApplied: true,
          track: auditRows[0].track === 'naukri' ? 'Naukri' : 'ATS',
          appliedAt: auditRows[0].applied_at,
          status: 'APPLIED',
        });
      }
    } catch {
      // ignore if migration 008 not applied
    }

    // 3. Read-only check against existing Naukri job_applications table (never modifies Naukri)
    try {
      const { data: naukriApps } = await supabase
        .from('job_applications')
        .select('company_name, job_title, status, created_at')
        .eq('candidate_id', candidateId)
        .limit(200);
      if (Array.isArray(naukriApps)) {
        const targetCompany = job.company.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const targetTitle = job.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const hit = naukriApps.find((row: any) => {
          const c = String(row.company_name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          const t = String(row.job_title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          return c === targetCompany && t === targetTitle;
        });
        if (hit) {
          return res.json({
            alreadyApplied: true,
            track: 'Naukri',
            appliedAt: hit.created_at,
            status: String(hit.status || 'APPLIED').toUpperCase(),
          });
        }
      }
    } catch {
      // ignore read error
    }

    return res.json({
      alreadyApplied: false,
      track: null,
      appliedAt: null,
      status: null,
    });
  });

  /**
   * POST /api/ats/jobs/:id/apply
   * Logs an ATS application; returns 409 Conflict on duplicate unless overrideDuplicate=true.
   */
  router.post('/ats/jobs/:id/apply', requireAuth, requireEntitlement(supabase, redis, 'autoApplyEnabled', 'Background Auto-Apply'), async (req: AuthedRequest, res) => {
    const validated = validateAtsApplyPayload(req.body);
    if (!validated.ok) return res.status(400).json({ error: validated.error });

    const { candidateId, cvVersionUsed, tailoredKeywords, coverNote, overrideDuplicate } = validated.value;
    const cand = await loadScopedCandidate(req, candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in organization' });

    const jobs = await loadMergedActiveJobs(redis);
    const found = findJobById(jobs, String(req.params.id || ''));
    if (!found) return res.status(404).json({ error: 'Job not found' });

    const job = found.job;
    const dk = job.dedupeKey || buildJobDedupeKey(job.company, job.title, job.location);
    const orgId = req.user?.institute_id || cand.institute_id || 'personal';
    const redisKey = `${APPLY_RECORD_PREFIX}${orgId}:${candidateId}:${dk}`;

    const existingRaw = await redis.get(redisKey);
    if (existingRaw && !overrideDuplicate) {
      const prev = JSON.parse(existingRaw) as { appliedAt: string; status: string };
      return res.status(409).json({
        error: 'Candidate has already applied to this role',
        track: 'ATS',
        appliedAt: prev.appliedAt,
        status: prev.status,
      });
    }

    const appliedAt = new Date().toISOString();
    const record = {
      organizationId: orgId,
      candidateId,
      jobId: job.id || `${job.source}:${job.externalId}`,
      dedupeKey: dk,
      cvVersionUsed,
      tailoredKeywords,
      coverNote,
      appliedAt,
      status: 'APPLIED',
    };

    await redis.set(redisKey, JSON.stringify(record), 'EX', 60 * 60 * 24 * 180);
    await recordApplicationAudit(supabase, redis, {
      candidateId,
      track: 'ats',
      source: job.source,
      company: job.company,
      title: job.title,
      url: job.applyUrl || job.hostedUrl,
    }).catch(() => {});

    return res.status(201).json({ ok: true, application: record });
  });

  /**
   * GET /api/candidates/:id/apply-defaults
   * Returns org-scoped Candidate Default Answers Vault.
   */
  router.get('/candidates/:id/apply-defaults', requireAuth, async (req: AuthedRequest, res) => {
    const candidateId = String(req.params.id || '').trim();
    const cand = await loadScopedCandidate(req, candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in organization' });

    const breakdown = (cand.cv_rating_breakdown || {}) as Record<string, any>;
    const saved = (breakdown.applyDefaults || {}) as Record<string, any>;
    const master = (breakdown.atsMasterCv || {}) as Record<string, any>;

    return res.json({
      ok: true,
      defaults: {
        noticePeriod: String(saved.noticePeriod ?? master.noticePeriod ?? cand.notice_period ?? ''),
        currentCtc: String(saved.currentCtc ?? master.currentCtc ?? cand.current_ctc ?? ''),
        expectedCtc: String(saved.expectedCtc ?? master.expectedCtc ?? cand.expected_ctc ?? ''),
        preferredLocation: String(saved.preferredLocation ?? master.location ?? cand.current_location ?? ''),
        willingToRelocate: Boolean(saved.willingToRelocate ?? false),
        workAuthorization: String(saved.workAuthorization ?? 'Authorized to work in India'),
        linkedinUrl: saved.linkedinUrl ?? master.linkedinUrl ?? null,
        githubUrl: saved.githubUrl ?? master.githubUrl ?? null,
        portfolioUrl: saved.portfolioUrl ?? master.portfolioUrl ?? null,
        coreTechSummary: String(saved.coreTechSummary ?? master.summary ?? ''),
      },
    });
  });

  /**
   * PUT /api/candidates/:id/apply-defaults
   * Strictly validates, sanitizes, and persists Candidate Default Answers Vault.
   */
  router.put('/candidates/:id/apply-defaults', requireAuth, async (req: AuthedRequest, res) => {
    const candidateId = String(req.params.id || '').trim();
    const cand = await loadScopedCandidate(req, candidateId);
    if (!cand) return res.status(404).json({ error: 'Candidate not found in organization' });

    const validated = validateApplyDefaultsPayload(req.body);
    if (!validated.ok) return res.status(400).json({ error: validated.error });

    const breakdown = (cand.cv_rating_breakdown || {}) as Record<string, unknown>;
    const nextBreakdown = {
      ...breakdown,
      applyDefaults: validated.value,
    };

    const { error } = await supabase
      .from('candidates')
      .update({
        cv_rating_breakdown: nextBreakdown,
        notice_period: validated.value.noticePeriod || cand.notice_period,
        current_ctc: validated.value.currentCtc || cand.current_ctc,
        expected_ctc: validated.value.expectedCtc || cand.expected_ctc,
        current_location: validated.value.preferredLocation || cand.current_location,
      })
      .eq('id', cand.id);

    if (error) return res.status(500).json({ error: 'Failed to save apply defaults' });

    return res.json({ ok: true, defaults: validated.value });
  });

  return router;
}
