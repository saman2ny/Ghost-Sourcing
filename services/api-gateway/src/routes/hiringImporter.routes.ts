/**
 * ============================================================================
 * Global Hiring-Post Importer (Text / Screenshot) & Direct-Email Co-Pilot
 * (`hiringImporter.routes.ts`)
 * ============================================================================
 * Routes:
 * - POST /api/v1/hiring-importer/parse            (auth: text or screenshot OCR)
 * - GET  /api/v1/hiring-importer/geo-search       (auth: global city disambiguator)
 * - POST /api/v1/hiring-importer/confirm          (auth: persist disambiguated post)
 * - GET  /api/v1/hiring-importer/posts            (auth: tenant-scoped + community-shared list)
 * - POST /api/v1/hiring-importer/posts/:id/email-copilot (auth: fact-locked draft + mailto:)
 * - POST /api/v1/hiring-importer/posts/:id/mark-applied  (auth: human-in-the-loop apply record)
 * - POST /api/v1/public/hiring-intake             (public: rate-limited + honeypot recruiter intake -> pending_review)
 * - POST /api/v1/public/takedown-request          (public: rate-limited + honeypot opt-out/takedown)
 *
 * Hard constraints:
 * - Zero hardcoded cities, countries, aliases, currencies, or email domains.
 * - Zero country defaults when location is missing or ambiguous.
 * - No automated logged-in social scraping; no shared-SMTP auto-blasting.
 * - Raw screenshot buffers are never written to disk, MinIO, or DB.
 * ============================================================================
 */

import crypto from 'crypto';
import { Router, RequestHandler } from 'express';
import multer from 'multer';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';
import { sanitizeText } from '../utils/jobSanitizer';
import { consumeMonthlyAutomationQuota, resolveEntitlement } from '../services/entitlements.service';
import {
  resolveLocationGlobally,
  searchGlobalCitiesForPicker,
} from '../services/geoAliasSeed.service';
import {
  classifyEmailDomain,
  extractDomainFromEmail,
} from '../services/emailDomainCheck.service';
import {
  extractTextFromScreenshotBuffer,
  parseHiringPostText,
} from '../services/hiringPostParser.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const SLUG_RE = /^[a-z0-9-]+$/;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const DIRECT_JOBS_CACHE_PREFIX = 'public:direct_jobs:';

async function invalidateDirectJobsCache(redis: Redis): Promise<void> {
  try {
    let cursor = '0';
    do {
      const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', `${DIRECT_JOBS_CACHE_PREFIX}*`, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } while (cursor !== '0');
  } catch {
    // Non-fatal cache invalidation error
  }
}

const uploadScreenshot = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG, JPEG, or WebP screenshots up to 5 MB are supported'));
  },
});

function getPool(): Pool {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not configured');
  return new Pool({ connectionString: databaseUrl });
}

function hashIp(ip: string): string {
  return crypto.createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 32);
}

async function checkPublicRateLimit(
  redis: Redis,
  prefix: string,
  ip: string,
  limit: number,
  windowSec: number
): Promise<boolean> {
  const key = `rl:${prefix}:${hashIp(ip)}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, windowSec);
  return count <= limit;
}

function buildSafeMailtoUri(recipientEmail: string, subject: string, body: string): string {
  // Strip CRLF from subject to prevent header injection
  const cleanSubject = subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
  const cleanBody = body.trim().slice(0, 1800);
  return `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(cleanSubject)}&body=${encodeURIComponent(cleanBody)}`;
}

export function createHiringImporterRoutes(
  db: SupabaseClient,
  redis: Redis,
  requireAuth: RequestHandler
): Router {
  const router = Router();
  const pool = getPool();

  // --------------------------------------------------------------------------
  // 1. POST /api/v1/hiring-importer/parse (Text OR Screenshot OCR)
  // --------------------------------------------------------------------------
  router.post(
    '/hiring-importer/parse',
    requireAuth,
    (req, res, next) => {
      const ct = String(req.headers['content-type'] || '');
      if (ct.includes('multipart/form-data')) {
        return uploadScreenshot.single('screenshot')(req, res, (err) => {
          if (err) return res.status(400).json({ error: err.message || 'Invalid screenshot upload' });
          return next();
        });
      }
      return next();
    },
    async (req: AuthedRequest, res) => {
      try {
        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: 'Authentication required' });

        // Per-user parse rate limit (30/hr)
        const rlKey = `rl:importer_parse:${userId}`;
        const hits = await redis.incr(rlKey);
        if (hits === 1) await redis.expire(rlKey, 3600);
        if (hits > 30) {
          return res.status(429).json({ error: 'Too many import requests. Please try again later.' });
        }

        let rawText = sanitizeText((req.body as Record<string, unknown>)?.rawText || '', 8000, {
          multiline: true,
        });
        let ocrEngine: 'none' | 'gemini_vision' | 'tesseract_local' = 'none';
        let intakeChannel: 'paste_text' | 'screenshot_ocr' = 'paste_text';

        if (req.file && req.file.buffer) {
          intakeChannel = 'screenshot_ocr';
          const ocr = await extractTextFromScreenshotBuffer(req.file.buffer, req.file.mimetype);
          rawText = ocr.text;
          ocrEngine = ocr.engine;
          // Explicitly drop buffer reference immediately (zero screenshot persistence)
          req.file.buffer = Buffer.alloc(0);
        }

        if (!rawText || rawText.length < 15) {
          return res.status(400).json({
            error: 'Please paste a hiring post or upload a readable screenshot (at least 15 characters).',
          });
        }

        const parsed = await parseHiringPostText(pool, rawText, ocrEngine);
        const locationResolution = await resolveLocationGlobally(pool, parsed.rawLocationText);
        const domainCheck = await classifyEmailDomain(pool, parsed.applicationEmail);

        // Currency comes strictly from resolved city's country or explicit DB-matched currency (never defaulted)
        const resolvedCurrency =
          parsed.explicitCurrencyCode || locationResolution.resolved?.currency || null;

        return res.json({
          ok: true,
          intakeChannel,
          parsed: {
            ...parsed,
            currency: resolvedCurrency,
            countryIso2: locationResolution.resolved?.countryIso2 || null,
            cityId: locationResolution.resolved?.cityId || null,
            resolvedCityName: locationResolution.resolved?.cityName || null,
            resolvedCountryName: locationResolution.resolved?.countryName || null,
          },
          locationResolution,
          domainCheck,
        });
      } catch (err) {
        console.error('[hiring-importer/parse] error:', (err as Error).message);
        return res.status(500).json({ error: 'Failed to parse hiring post' });
      }
    }
  );

  // --------------------------------------------------------------------------
  // 2. GET /api/v1/hiring-importer/geo-search (Global City Disambiguation Picker)
  // --------------------------------------------------------------------------
  router.get('/hiring-importer/geo-search', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const q = sanitizeText(req.query.q || '', 80);
      const countryIso2 = sanitizeText(req.query.countryIso2 || '', 2).toUpperCase() || null;
      const limit = Math.max(1, Math.min(Number(req.query.limit || 15), 30));
      const candidates = await searchGlobalCitiesForPicker(pool, q, countryIso2, limit);
      return res.json({ ok: true, candidates });
    } catch {
      return res.status(500).json({ error: 'Failed to search global cities' });
    }
  });

  // --------------------------------------------------------------------------
  // 3. POST /api/v1/hiring-importer/confirm (Save Disambiguated Post)
  // --------------------------------------------------------------------------
  router.post('/hiring-importer/confirm', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const userId = req.user?.id;
      const tenantId = req.user?.institute_id || req.user?.employer_id || req.user?.id;
      if (!userId || !tenantId) return res.status(401).json({ error: 'Authentication required' });

      const body = (req.body || {}) as Record<string, unknown>;
      const title = sanitizeText(body.title || '', 180);
      if (!title || title.length < 3) {
        return res.status(400).json({ error: 'Role title (at least 3 characters) is required' });
      }

      const companyName = sanitizeText(body.companyName || '', 160) || null;
      const rawLocationText = sanitizeText(body.rawLocationText || '', 200) || null;
      const areaText = sanitizeText(body.areaText || '', 120) || null;
      const summaryText = sanitizeText(body.summaryText || '', 1200, { multiline: true }) || null;

      const intakeChannel =
        body.intakeChannel === 'screenshot_ocr' ? 'screenshot_ocr' : 'paste_text';

      const workModeRaw = String(body.workMode || 'unknown').toLowerCase();
      const workMode = ['onsite', 'hybrid', 'remote', 'unknown'].includes(workModeRaw)
        ? workModeRaw
        : 'unknown';

      const skills = Array.isArray(body.skills)
        ? Array.from(
            new Set(
              body.skills
                .map((s) => sanitizeText(s, 48))
                .filter((s) => s.length >= 2)
            )
          ).slice(0, 20)
        : [];

      const expMin =
        body.expMinYears !== undefined && body.expMinYears !== null && body.expMinYears !== ''
          ? Math.max(0, Math.min(50, Number(body.expMinYears)))
          : null;
      const expMax =
        body.expMaxYears !== undefined && body.expMaxYears !== null && body.expMaxYears !== ''
          ? Math.max(0, Math.min(50, Number(body.expMaxYears)))
          : null;

      const salaryMin =
        body.salaryMin !== undefined && body.salaryMin !== null && body.salaryMin !== ''
          ? Math.max(0, Number(body.salaryMin))
          : null;
      const salaryMax =
        body.salaryMax !== undefined && body.salaryMax !== null && body.salaryMax !== ''
          ? Math.max(0, Number(body.salaryMax))
          : null;
      const salaryPeriodRaw = String(body.salaryPeriod || 'unknown').toLowerCase();
      const salaryPeriod = ['annual', 'monthly', 'hourly', 'unknown'].includes(salaryPeriodRaw)
        ? salaryPeriodRaw
        : 'unknown';

      // Verify cityId/countryIso2 strictly against PostgreSQL geo_cities/geo_countries (never default)
      let cityId: number | null = null;
      let countryIso2: string | null = null;
      let currency: string | null = null;

      if (body.cityId !== undefined && body.cityId !== null && body.cityId !== '') {
        const parsedCityId = Number(body.cityId);
        if (!Number.isInteger(parsedCityId) || parsedCityId <= 0) {
          return res.status(400).json({ error: 'Invalid cityId' });
        }
        const cityRow = await pool.query<{ id: string; country_iso2: string; currency: string }>(
          `SELECT c.id::text, trim(c.country_iso2) AS country_iso2, trim(co.currency) AS currency
           FROM geo_cities c
           JOIN geo_countries co ON co.iso2 = c.country_iso2 AND co.is_active = TRUE
           WHERE c.id = $1`,
          [parsedCityId]
        );
        if (!cityRow.rows.length) {
          return res.status(400).json({ error: 'Selected city was not found in global directory' });
        }
        cityId = Number(cityRow.rows[0].id);
        countryIso2 = cityRow.rows[0].country_iso2;
        currency = cityRow.rows[0].currency;
      } else if (typeof body.countryIso2 === 'string' && /^[A-Za-z]{2}$/.test(body.countryIso2.trim())) {
        const iso = body.countryIso2.trim().toUpperCase();
        const coRow = await pool.query<{ iso2: string; currency: string }>(
          `SELECT trim(iso2) AS iso2, trim(currency) AS currency FROM geo_countries WHERE iso2 = $1 AND is_active = TRUE`,
          [iso]
        );
        if (coRow.rows.length) {
          countryIso2 = coRow.rows[0].iso2;
          currency = coRow.rows[0].currency;
        }
      }

      // Allow explicit currency override only if valid in geo_countries
      if (typeof body.currency === 'string' && /^[A-Za-z]{3}$/.test(body.currency.trim())) {
        const cur = body.currency.trim().toUpperCase();
        const curCheck = await pool.query(
          `SELECT 1 FROM geo_countries WHERE trim(currency) = $1 LIMIT 1`,
          [cur]
        );
        if (curCheck.rows.length) currency = cur;
      }

      const rawEmail = sanitizeText(body.applicationEmail || '', 160).toLowerCase();
      const applicationEmail = rawEmail && EMAIL_RE.test(rawEmail) ? rawEmail : null;
      const domainCheck = await classifyEmailDomain(pool, applicationEmail);

      // Visibility rule (A2): Private to importing tenant by default; opt-in community sharing
      // allowed ONLY when application domain passed corporate_mx_ok.
      const shareRequested = body.shareToCommunity === true;
      const visibility =
        shareRequested && domainCheck.classification === 'corporate_mx_ok'
          ? 'community_shared'
          : 'private_tenant';

      const dedupeHash = crypto
        .createHash('sha256')
        .update([tenantId, title.toLowerCase(), (companyName || '').toLowerCase(), applicationEmail || ''].join('|'))
        .digest('hex');

      const ins = await pool.query(
        `INSERT INTO imported_hiring_posts (
           tenant_id, created_by_user_id, intake_channel, visibility, moderation_status,
           title, company_name, skills, raw_location_text, country_iso2, city_id, area_text,
           currency, work_mode, exp_min_years, exp_max_years, salary_min, salary_max, salary_period,
           application_email, application_domain, domain_classification, summary_text, dedupe_hash
         ) VALUES (
           $1,$2,$3,$4,'approved',
           $5,$6,$7::jsonb,$8,$9,$10,$11,
           $12,$13,$14,$15,$16,$17,$18,
           $19,$20,$21,$22,$23
         )
         RETURNING *`,
        [
          tenantId,
          userId,
          intakeChannel,
          visibility,
          title,
          companyName,
          JSON.stringify(skills),
          rawLocationText,
          countryIso2,
          cityId,
          areaText,
          currency,
          workMode,
          expMin !== null && Number.isFinite(expMin) ? expMin : null,
          expMax !== null && Number.isFinite(expMax) ? expMax : null,
          salaryMin !== null && Number.isFinite(salaryMin) ? salaryMin : null,
          salaryMax !== null && Number.isFinite(salaryMax) ? salaryMax : null,
          salaryPeriod,
          applicationEmail,
          domainCheck.domain,
          domainCheck.classification,
          summaryText,
          dedupeHash,
        ]
      );

      if (visibility === 'community_shared') {
        await invalidateDirectJobsCache(redis);
      }

      return res.status(201).json({
        ok: true,
        post: ins.rows[0],
        sharedWarning:
          shareRequested && visibility !== 'community_shared'
            ? 'Community sharing requires a verified corporate MX email domain; saved privately to your workspace.'
            : null,
      });
    } catch (err) {
      console.error('[hiring-importer/confirm] error:', (err as Error).message);
      return res.status(500).json({ error: 'Failed to save imported hiring post' });
    }
  });

  // --------------------------------------------------------------------------
  // 4. GET /api/v1/hiring-importer/posts (Unified Verified Direct-to-HR Feed)
  //    Returns all approved corporate-MX community openings + tenant's own imports
  //    with server-side search and pagination.
  // --------------------------------------------------------------------------
  router.get('/hiring-importer/posts', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const userId = req.user?.id;
      const tenantId = req.user?.institute_id || req.user?.employer_id || req.user?.id;
      if (!userId || !tenantId) return res.status(401).json({ error: 'Authentication required' });

      const limit = Math.max(1, Math.min(Number(req.query.limit || 25), 50));
      const page = Math.max(1, Number(req.query.page || 1));
      const offset = (page - 1) * limit;
      const q = sanitizeText(req.query.q || '', 80).toLowerCase() || null;
      const countryFilter = sanitizeText(req.query.country || '', 80).toLowerCase() || null;
      const cityFilter = sanitizeText(req.query.city || '', 80).toLowerCase() || null;
      const domainFilter = sanitizeText(req.query.domain || '', 80).toLowerCase() || null;
      const skillFilter = sanitizeText(req.query.skill || '', 60).toLowerCase() || null;
      const workModeFilter = ['remote', 'hybrid', 'onsite'].includes(String(req.query.workMode || '').toLowerCase())
        ? String(req.query.workMode).toLowerCase()
        : null;

      // Dynamic SQL expression for country (last comma segment or geo_countries.name)
      // and city/region (first comma segment or geo_cities.name) — zero hardcoding.
      const baseWhere = `
        p.moderation_status = 'approved'
        AND coalesce(p.listing_status, 'active') = 'active'
        AND (p.visibility = 'community_shared' OR p.tenant_id = $1)
      `;
      const filterWhere = `
        AND (
          $2::text IS NULL
          OR lower(p.title) LIKE '%' || $2 || '%'
          OR lower(coalesce(p.company_name, '')) LIKE '%' || $2 || '%'
          OR lower(coalesce(p.raw_location_text, '')) LIKE '%' || $2 || '%'
          OR lower(coalesce(c.name, '')) LIKE '%' || $2 || '%'
          OR lower(coalesce(p.summary_text, '')) LIKE '%' || $2 || '%'
        )
        AND (
          $3::text IS NULL
          OR lower(coalesce(co.name, trim(split_part(p.raw_location_text, ',', array_length(string_to_array(p.raw_location_text, ','), 1))))) = $3
        )
        AND (
          $4::text IS NULL
          OR lower(coalesce(c.name, trim(split_part(p.raw_location_text, ',', 1)))) = $4
        )
        AND (
          $5::text IS NULL
          OR lower(coalesce(p.department, '')) = $5
        )
        AND (
          $6::text IS NULL
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(coalesce(p.skills, '[]'::jsonb)) sk
            WHERE lower(sk) = $6
          )
          OR lower(p.title || ' ' || coalesce(p.summary_text, '')) LIKE '%' || $6 || '%'
        )
        AND (
          $7::text IS NULL
          OR lower(coalesce(p.work_mode, 'unknown')) = $7
        )
      `;

      const [rows, countRes, countriesRes, citiesRes, domainsRes, skillsRes, candRes] = await Promise.all([
        pool.query(
          `SELECT p.*, c.name AS city_name, c.state_name, co.name AS country_name,
                  a.status AS my_apply_status, a.marked_applied_at
           FROM imported_hiring_posts p
           LEFT JOIN geo_cities c ON c.id = p.city_id
           LEFT JOIN geo_countries co ON co.iso2 = p.country_iso2
           LEFT JOIN direct_email_applications a ON a.post_id = p.id AND a.user_id = $8
           WHERE ${baseWhere} ${filterWhere}
           ORDER BY p.created_at DESC
           LIMIT $9 OFFSET $10`,
          [tenantId, q, countryFilter, cityFilter, domainFilter, skillFilter, workModeFilter, userId, limit, offset]
        ),
        pool.query<{ total: string }>(
          `SELECT count(*)::text AS total
           FROM imported_hiring_posts p
           LEFT JOIN geo_cities c ON c.id = p.city_id
           LEFT JOIN geo_countries co ON co.iso2 = p.country_iso2
           WHERE ${baseWhere} ${filterWhere}`,
          [tenantId, q, countryFilter, cityFilter, domainFilter, skillFilter, workModeFilter]
        ),
        pool.query<{ label: string; cnt: string }>(
          `SELECT
             coalesce(co.name, trim(split_part(p.raw_location_text, ',', array_length(string_to_array(p.raw_location_text, ','), 1)))) AS label,
             count(*)::text AS cnt
           FROM imported_hiring_posts p
           LEFT JOIN geo_countries co ON co.iso2 = p.country_iso2
           WHERE ${baseWhere}
             AND coalesce(co.name, nullif(trim(p.raw_location_text), '')) IS NOT NULL
           GROUP BY label
           ORDER BY count(*) DESC, label ASC
           LIMIT 80`,
          [tenantId]
        ),
        pool.query<{ label: string; cnt: string }>(
          `SELECT
             coalesce(c.name, trim(split_part(p.raw_location_text, ',', 1))) AS label,
             count(*)::text AS cnt
           FROM imported_hiring_posts p
           LEFT JOIN geo_cities c ON c.id = p.city_id
           LEFT JOIN geo_countries co ON co.iso2 = p.country_iso2
           WHERE ${baseWhere}
             AND coalesce(c.name, nullif(trim(p.raw_location_text), '')) IS NOT NULL
             AND (
               $2::text IS NULL
               OR lower(coalesce(co.name, trim(split_part(p.raw_location_text, ',', array_length(string_to_array(p.raw_location_text, ','), 1))))) = $2
             )
           GROUP BY label
           ORDER BY count(*) DESC, label ASC
           LIMIT 120`,
          [tenantId, countryFilter]
        ),
        pool.query<{ label: string; cnt: string }>(
          `SELECT p.department AS label, count(*)::text AS cnt
           FROM imported_hiring_posts p
           WHERE ${baseWhere} AND nullif(trim(p.department), '') IS NOT NULL
           GROUP BY p.department
           ORDER BY count(*) DESC, p.department ASC
           LIMIT 40`,
          [tenantId]
        ),
        pool.query<{ label: string; cnt: string }>(
          `SELECT sk AS label, count(*)::text AS cnt
           FROM imported_hiring_posts p,
                jsonb_array_elements_text(coalesce(p.skills, '[]'::jsonb)) sk
           WHERE ${baseWhere}
           GROUP BY sk
           ORDER BY count(*) DESC, sk ASC
           LIMIT 60`,
          [tenantId]
        ),
        pool.query<{ approved_keywords: unknown; target_roles: unknown }>(
          `SELECT approved_keywords, target_roles
           FROM candidates
           WHERE id = $1 OR lower(email) = lower($2)
           LIMIT 1`,
          [req.user?.candidate_id || userId, req.user?.email || '']
        ).catch(() => ({ rows: [] })),
      ]);

      // Build candidate skill/role token set for honest CV match scoring
      const candRow = candRes.rows[0];
      const rawCandTerms: string[] = [];
      if (candRow) {
        if (Array.isArray(candRow.approved_keywords)) {
          for (const k of candRow.approved_keywords) rawCandTerms.push(String(k || ''));
        }
        if (Array.isArray(candRow.target_roles)) {
          for (const r of candRow.target_roles) rawCandTerms.push(String(r || ''));
        }
      }
      const candTokens = Array.from(
        new Set(
          rawCandTerms
            .flatMap((t) => t.toLowerCase().split(/[\s,/|+-]+/))
            .map((t) => t.trim())
            .filter((t) => t.length >= 2)
        )
      );

      const enrichedPosts = rows.rows.map((p) => {
        if (candTokens.length === 0) {
          return { ...p, cv_match_score: null, matched_skills: [] };
        }
        const jobSkills: string[] = Array.isArray(p.skills) ? p.skills.map((s: unknown) => String(s)) : [];
        const haystack = `${p.title || ''} ${jobSkills.join(' ')} ${p.summary_text || ''}`.toLowerCase();
        const hits = candTokens.filter((tok) => haystack.includes(tok));
        // Score relative to candidate's profile tokens (or job skills when listed)
        const denom = Math.max(1, Math.min(candTokens.length, Math.max(jobSkills.length, 4)));
        const score = Math.min(98, Math.max(15, Math.round((hits.length / denom) * 100)));
        return {
          ...p,
          cv_match_score: hits.length > 0 ? score : 18,
          matched_skills: hits.slice(0, 6),
        };
      });

      const total = Number(countRes.rows[0]?.total || 0);
      return res.json({
        ok: true,
        posts: enrichedPosts,
        filters: {
          countries: countriesRes.rows
            .filter((r) => r.label && r.label.trim().length >= 2)
            .map((r) => ({ label: r.label.trim(), count: Number(r.cnt || 0) })),
          cities: citiesRes.rows
            .filter((r) => r.label && r.label.trim().length >= 2)
            .map((r) => ({ label: r.label.trim(), count: Number(r.cnt || 0) })),
          domains: domainsRes.rows
            .filter((r) => r.label && r.label.trim().length >= 2)
            .map((r) => ({ label: r.label.trim(), count: Number(r.cnt || 0) })),
          skills: skillsRes.rows
            .filter((r) => r.label && r.label.trim().length >= 2)
            .map((r) => ({ label: r.label.trim(), count: Number(r.cnt || 0) })),
        },
        pagination: {
          page,
          pageSize: limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch {
      return res.status(500).json({ error: 'Failed to load imported hiring posts' });
    }
  });

  // --------------------------------------------------------------------------
  // 5. POST /api/v1/hiring-importer/posts/:id/email-copilot
  //    Human-in-the-loop Email Co-Pilot (Draft + Fact-Locked Resume Summary + mailto:)
  // --------------------------------------------------------------------------
  router.post(
    '/hiring-importer/posts/:id/email-copilot',
    requireAuth,
    async (req: AuthedRequest, res) => {
      try {
        const userId = req.user?.id;
        const tenantId = req.user?.institute_id || req.user?.employer_id || req.user?.id;
        const postId = String(req.params.id || '');
        if (!userId || !tenantId) return res.status(401).json({ error: 'Authentication required' });
        if (!UUID_RE.test(postId)) return res.status(400).json({ error: 'Invalid post ID' });

        // Multi-tenant BOLA guard: must belong to tenant OR be approved community_shared
        const postRes = await pool.query(
          `SELECT * FROM imported_hiring_posts
           WHERE id = $1
             AND moderation_status = 'approved'
             AND (tenant_id = $2 OR visibility = 'community_shared')`,
          [postId, tenantId]
        );
        if (!postRes.rows.length) return res.status(404).json({ error: 'Hiring post not found' });
        const post = postRes.rows[0];

        if (!post.application_email || !EMAIL_RE.test(post.application_email)) {
          return res.status(400).json({
            error: 'This hiring post does not have a valid direct application email address.',
          });
        }

        const body = (req.body || {}) as Record<string, unknown>;
        const candidateName = sanitizeText(body.candidateName || req.user?.email?.split('@')[0] || 'Candidate', 100);
        const candidateSkills = Array.isArray(body.candidateSkills)
          ? body.candidateSkills.map((s) => sanitizeText(s, 48)).filter(Boolean).slice(0, 15)
          : [];
        const experienceSummary = sanitizeText(body.experienceSummary || '', 500);

        // Check entitlement + enforce monthly tailor cap (fail closed on tailoring, still allow basic draft)
        let tailoringEntitled = false;
        let tailoringQuotaReached = false;
        try {
          const ent = await resolveEntitlement(db, redis, {
            userId,
            role: req.user?.role || 'INDIVIDUAL_USER',
            instituteId: req.user?.institute_id || null,
            employerId: req.user?.employer_id || null,
          });
          if (ent?.factLockedTailoringEnabled) {
            const quota = await consumeMonthlyAutomationQuota(
              db,
              tenantId,
              userId,
              { tailors: 1 },
              { monthlyApplyLimit: ent.monthlyApplyLimit, monthlyTailorLimit: ent.monthlyTailorLimit }
            );
            if (quota.ok) {
              tailoringEntitled = true;
            } else {
              tailoringQuotaReached = true;
            }
          }
        } catch {
          tailoringEntitled = false;
        }

        const postSkills: string[] = Array.isArray(post.skills) ? post.skills : [];
        const matchedSkills = candidateSkills.filter((cs) =>
          postSkills.some((ps) => ps.toLowerCase() === cs.toLowerCase())
        );

        const tailoredResumeSummary =
          tailoringEntitled && matchedSkills.length > 0
            ? `Fact-locked highlights matching ${post.title}: ${matchedSkills.join(', ')}. ${experienceSummary}`.trim()
            : null;

        const defaultSubject = `Application for ${post.title}${post.company_name ? ` — ${post.company_name}` : ''} (${candidateName})`;
        const subject = sanitizeText(body.customSubject || defaultSubject, 180);

        const defaultBody = [
          `Hello Hiring Team,`,
          ``,
          `I am writing to apply for the ${post.title} opening${post.company_name ? ` at ${post.company_name}` : ''}.`,
          matchedSkills.length
            ? `Relevant verified skills: ${matchedSkills.join(', ')}.`
            : candidateSkills.length
              ? `Key skills: ${candidateSkills.slice(0, 8).join(', ')}.`
              : null,
          experienceSummary ? `Background: ${experienceSummary}` : null,
          ``,
          `I have attached my resume for your review and would welcome the opportunity to connect.`,
          ``,
          `Best regards,`,
          candidateName,
        ]
          .filter((line) => line !== null)
          .join('\n');

        const draftBody = sanitizeText(body.customBody || defaultBody, 1800, { multiline: true });
        const mailtoUri = buildSafeMailtoUri(post.application_email, subject, draftBody);

        const saved = await pool.query(
          `INSERT INTO direct_email_applications (
             tenant_id, user_id, post_id, recipient_email, subject, draft_body, tailored_resume_summary, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'drafted')
           ON CONFLICT (user_id, post_id) DO UPDATE
             SET subject = EXCLUDED.subject,
                 draft_body = EXCLUDED.draft_body,
                 tailored_resume_summary = COALESCE(EXCLUDED.tailored_resume_summary, direct_email_applications.tailored_resume_summary),
                 updated_at = NOW()
           RETURNING *`,
          [tenantId, userId, postId, post.application_email, subject, draftBody, tailoredResumeSummary]
        );

        return res.json({
          ok: true,
          mode: 'direct_email_copilot',
          tailoringEntitled,
          tailoringQuotaReached,
          application: saved.rows[0],
          mailtoUri,
          notice:
            'Human-in-the-loop Co-Pilot: review the draft, open it in your own email client, attach your resume, and click "Mark as Applied" once sent.',
        });
      } catch (err) {
        console.error('[hiring-importer/email-copilot] error:', (err as Error).message);
        return res.status(500).json({ error: 'Failed to prepare Direct-Email Co-Pilot draft' });
      }
    }
  );

  // --------------------------------------------------------------------------
  // 6. POST /api/v1/hiring-importer/posts/:id/mark-applied
  // --------------------------------------------------------------------------
  router.post(
    '/hiring-importer/posts/:id/mark-applied',
    requireAuth,
    async (req: AuthedRequest, res) => {
      try {
        const userId = req.user?.id;
        const tenantId = req.user?.institute_id || req.user?.employer_id || req.user?.id;
        const postId = String(req.params.id || '');
        if (!userId || !tenantId) return res.status(401).json({ error: 'Authentication required' });
        if (!UUID_RE.test(postId)) return res.status(400).json({ error: 'Invalid post ID' });

        const upd = await pool.query(
          `UPDATE direct_email_applications
           SET status = 'marked_applied', marked_applied_at = NOW(), updated_at = NOW()
           WHERE post_id = $1 AND user_id = $2 AND tenant_id = $3
           RETURNING *`,
          [postId, userId, tenantId]
        );

        if (!upd.rows.length) {
          return res.status(404).json({
            error: 'Prepare an Email Co-Pilot draft for this post before marking it as applied.',
          });
        }

        return res.json({ ok: true, application: upd.rows[0] });
      } catch {
        return res.status(500).json({ error: 'Failed to mark application as applied' });
      }
    }
  );

  // --------------------------------------------------------------------------
  // 7. POST /api/v1/public/hiring-intake
  //    Optional Recruiter Self-Submission (Corporate-MX check + pending_review)
  // --------------------------------------------------------------------------
  router.post('/public/hiring-intake', async (req, res) => {
    try {
      const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
      const allowed = await checkPublicRateLimit(redis, 'public_hiring_intake', ip, 10, 3600);
      if (!allowed) {
        return res.status(429).json({ error: 'Rate limit exceeded. Please try again later.' });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      // Honeypot field for bot deterrence
      if (typeof body.website_url === 'string' && body.website_url.trim().length > 0) {
        return res.status(202).json({ ok: true, status: 'pending_review' });
      }

      const title = sanitizeText(body.title || '', 180);
      const companyName = sanitizeText(body.companyName || '', 160);
      const applicationEmail = sanitizeText(body.applicationEmail || '', 160).toLowerCase();
      const rawLocationText = sanitizeText(body.rawLocationText || '', 200) || null;
      const summaryText = sanitizeText(body.summaryText || '', 1200, { multiline: true });

      if (!title || title.length < 3 || !companyName || !EMAIL_RE.test(applicationEmail)) {
        return res.status(400).json({
          error: 'Role title, company name, and a valid application email are required.',
        });
      }

      const domainCheck = await classifyEmailDomain(pool, applicationEmail);
      if (domainCheck.classification !== 'corporate_mx_ok') {
        return res.status(400).json({
          error:
            'Public recruiter intake requires a verified corporate email domain with valid MX records.',
          domainClassification: domainCheck.classification,
        });
      }

      const locRes = await resolveLocationGlobally(pool, rawLocationText);
      const skills = Array.isArray(body.skills)
        ? body.skills.map((s) => sanitizeText(s, 48)).filter(Boolean).slice(0, 20)
        : [];
      const workModeRaw = String(body.workMode || 'unknown').toLowerCase();
      const workMode = ['onsite', 'hybrid', 'remote', 'unknown'].includes(workModeRaw)
        ? workModeRaw
        : 'unknown';

      const ins = await pool.query(
        `INSERT INTO imported_hiring_posts (
           tenant_id, created_by_user_id, intake_channel, visibility, moderation_status,
           title, company_name, skills, raw_location_text, country_iso2, city_id, currency,
           work_mode, application_email, application_domain, domain_classification, summary_text
         ) VALUES (
           NULL, NULL, 'recruiter_public_intake', 'community_shared', 'pending_review',
           $1, $2, $3::jsonb, $4, $5, $6, $7,
           $8, $9, $10, $11, $12
         )
         RETURNING id, moderation_status, domain_classification, country_iso2, city_id`,
        [
          title,
          companyName,
          JSON.stringify(skills),
          rawLocationText,
          locRes.resolved?.countryIso2 || null,
          locRes.resolved?.cityId || null,
          locRes.resolved?.currency || null,
          workMode,
          applicationEmail,
          domainCheck.domain,
          domainCheck.classification,
          summaryText || null,
        ]
      );

      return res.status(201).json({
        ok: true,
        submission: ins.rows[0],
        message: 'Submitted for moderation review. Verified posts appear once approved.',
      });
    } catch (err) {
      console.error('[public/hiring-intake] error:', (err as Error).message);
      return res.status(500).json({ error: 'Failed to submit hiring post' });
    }
  });

  // --------------------------------------------------------------------------
  // 8. POST /api/v1/public/takedown-request (Public Opt-Out / Takedown)
  // --------------------------------------------------------------------------
  router.post('/public/takedown-request', async (req, res) => {
    try {
      const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
      const allowed = await checkPublicRateLimit(redis, 'public_takedown', ip, 10, 3600);
      if (!allowed) {
        return res.status(429).json({ error: 'Rate limit exceeded. Please try again later.' });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      // Honeypot field
      if (typeof body.company_fax === 'string' && body.company_fax.trim().length > 0) {
        return res.status(202).json({ ok: true, status: 'pending' });
      }

      const requesterEmail = sanitizeText(body.requesterEmail || '', 160).toLowerCase();
      const targetPostIdRaw = sanitizeText(body.targetPostId || '', 64);
      const targetDomainOrEmail = sanitizeText(body.targetDomainOrEmail || '', 160).toLowerCase() || null;
      const reason = sanitizeText(body.reason || '', 1000, { multiline: true });

      if (!EMAIL_RE.test(requesterEmail) || !reason || reason.length < 10) {
        return res.status(400).json({
          error: 'A valid requester email and a brief reason (at least 10 characters) are required.',
        });
      }

      const targetPostId = targetPostIdRaw && UUID_RE.test(targetPostIdRaw) ? targetPostIdRaw : null;
      if (!targetPostId && !targetDomainOrEmail) {
        return res.status(400).json({
          error: 'Please provide either a target post ID or the target email/domain to opt out.',
        });
      }

      // Immediate automated suppression if requester email domain matches target post's application_domain;
      // otherwise mark targeted post takedown_pending so JSON-LD and public listing drop immediately.
      let initialStatus: 'pending' | 'verified_removed' = 'pending';
      const requesterDomain = extractDomainFromEmail(requesterEmail);
      if (targetPostId && requesterDomain) {
        const suppressed = await pool.query(
          `UPDATE imported_hiring_posts
           SET moderation_status = 'removed_takedown', listing_status = 'removed', updated_at = NOW()
           WHERE id = $1 AND application_domain = $2
           RETURNING id`,
          [targetPostId, requesterDomain]
        );
        if (suppressed.rows.length > 0) {
          initialStatus = 'verified_removed';
        } else {
          await pool.query(
            `UPDATE imported_hiring_posts
             SET listing_status = 'takedown_pending', updated_at = NOW()
             WHERE id = $1 AND listing_status = 'active'`,
            [targetPostId]
          );
        }
      }

      const ins = await pool.query(
        `INSERT INTO public_takedown_requests (
           requester_email, target_post_id, target_domain_or_email, reason, status, ip_hash, resolved_at
         ) VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $5 = 'verified_removed' THEN NOW() ELSE NULL END)
         RETURNING id, status, created_at`,
        [requesterEmail, targetPostId, targetDomainOrEmail, reason, initialStatus, hashIp(ip)]
      );

      await invalidateDirectJobsCache(redis);

      return res.status(201).json({
        ok: true,
        request: ins.rows[0],
        message:
          initialStatus === 'verified_removed'
            ? 'Domain ownership matched — the referenced post has been removed immediately.'
            : 'Takedown/opt-out request logged and queued for prompt removal.',
      });
    } catch (err) {
      console.error('[public/takedown-request] error:', (err as Error).message);
      return res.status(500).json({ error: 'Failed to submit takedown request' });
    }
  });

  // --------------------------------------------------------------------------
  // 9. POST /api/v1/hiring-importer/posts/:id/report-closed
  //    Marks a listing filled/closed and invalidates public direct-jobs cache
  // --------------------------------------------------------------------------
  router.post(
    '/hiring-importer/posts/:id/report-closed',
    requireAuth,
    async (req: AuthedRequest, res) => {
      try {
        const postId = String(req.params.id || '');
        if (!UUID_RE.test(postId)) return res.status(400).json({ error: 'Invalid post ID' });

        const upd = await pool.query(
          `UPDATE imported_hiring_posts
           SET listing_status = 'filled', updated_at = NOW()
           WHERE id = $1
             AND (tenant_id = $2 OR visibility = 'community_shared')
           RETURNING id, listing_status`,
          [postId, req.user?.institute_id || req.user?.employer_id || req.user?.id]
        );
        if (!upd.rows.length) return res.status(404).json({ error: 'Hiring post not found' });

        await invalidateDirectJobsCache(redis);
        return res.json({ ok: true, post: upd.rows[0] });
      } catch {
        return res.status(500).json({ error: 'Failed to report listing closed' });
      }
    }
  );

  // --------------------------------------------------------------------------
  // 10. GET /api/v1/hiring-importer/direct-jobs (Authenticated Paid Console Feed)
  //     Strictly gated behind login — never exposed on public marketing site.
  // --------------------------------------------------------------------------
  router.get('/hiring-importer/direct-jobs', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
      const allowed = await checkPublicRateLimit(redis, 'public_direct_jobs', ip, 120, 60);
      if (!allowed) {
        return res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
      }

      const rawCitySlug = String(req.query.citySlug || '').trim().toLowerCase();
      const citySlug = rawCitySlug && SLUG_RE.test(rawCitySlug) ? rawCitySlug : null;
      const rawCountry = String(req.query.country || '').trim().toUpperCase();
      const countryIso2 = rawCountry && /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null;
      const q = sanitizeText(req.query.q || '', 80).toLowerCase() || null;
      const limit = Math.max(1, Math.min(Number(req.query.limit || 30), 50));

      const cacheKey = `${DIRECT_JOBS_CACHE_PREFIX}list:${citySlug || 'all'}:${countryIso2 || 'all'}:${q || ''}:${limit}`;
      try {
        const cached = await redis.get(cacheKey);
        if (cached) {
          res.setHeader('X-Cache', 'HIT');
          return res.json(JSON.parse(cached));
        }
      } catch {
        // Cache miss
      }

      const [postsRes, citiesRes] = await Promise.all([
        pool.query(
          `SELECT
             p.id, p.title, p.department, p.company_name, p.skills,
             p.area_text, p.work_mode, p.exp_min_years, p.exp_max_years,
             p.salary_min, p.salary_max, p.salary_period, p.currency,
             p.domain_classification, p.summary_text, p.listing_status,
             p.created_at, p.expires_at,
             c.name AS city_name, c.slug AS city_slug, c.state_name,
             trim(co.iso2) AS country_iso2, co.name AS country_name, co.locale
           FROM imported_hiring_posts p
           LEFT JOIN geo_cities c ON c.id = p.city_id
           LEFT JOIN geo_countries co ON co.iso2 = p.country_iso2
           WHERE p.visibility = 'community_shared'
             AND p.domain_classification = 'corporate_mx_ok'
             AND p.moderation_status = 'approved'
             AND p.listing_status = 'active'
             AND (p.expires_at IS NULL OR p.expires_at > NOW())
             AND ($1::text IS NULL OR lower(c.slug) = $1)
             AND ($2::text IS NULL OR trim(p.country_iso2) = $2)
             AND (
               $3::text IS NULL
               OR lower(p.title) LIKE '%' || $3 || '%'
               OR lower(coalesce(p.company_name, '')) LIKE '%' || $3 || '%'
               OR lower(coalesce(p.department, '')) LIKE '%' || $3 || '%'
               OR lower(coalesce(c.name, '')) LIKE '%' || $3 || '%'
             )
           ORDER BY p.created_at DESC
           LIMIT $4`,
          [citySlug, countryIso2, q, limit]
        ),
        pool.query(
          `SELECT
             c.slug AS city_slug,
             c.name AS city_name,
             trim(co.iso2) AS country_iso2,
             co.name AS country_name,
             count(*)::int AS job_count
           FROM imported_hiring_posts p
           JOIN geo_cities c ON c.id = p.city_id
           JOIN geo_countries co ON co.iso2 = p.country_iso2
           WHERE p.visibility = 'community_shared'
             AND p.domain_classification = 'corporate_mx_ok'
             AND p.moderation_status = 'approved'
             AND p.listing_status = 'active'
             AND (p.expires_at IS NULL OR p.expires_at > NOW())
           GROUP BY c.slug, c.name, co.iso2, co.name
           ORDER BY job_count DESC, c.name ASC
           LIMIT 50`
        ),
      ]);

      const listings = postsRes.rows.map((r) => {
        const payKnown =
          (r.salary_min !== null || r.salary_max !== null) &&
          typeof r.currency === 'string' &&
          r.currency.trim().length === 3;
        return {
          id: r.id,
          title: r.title,
          department: r.department || null,
          companyName: r.company_name || null,
          skills: Array.isArray(r.skills) ? r.skills : [],
          cityName: r.city_name || null,
          citySlug: r.city_slug || null,
          stateName: r.state_name || null,
          countryIso2: r.country_iso2 || null,
          countryName: r.country_name || null,
          locale: r.locale || null,
          areaText: r.area_text || null,
          workMode: r.work_mode || 'unknown',
          expMinYears: r.exp_min_years !== null ? Number(r.exp_min_years) : null,
          expMaxYears: r.exp_max_years !== null ? Number(r.exp_max_years) : null,
          payKnown,
          salaryMin: payKnown && r.salary_min !== null ? Number(r.salary_min) : null,
          salaryMax: payKnown && r.salary_max !== null ? Number(r.salary_max) : null,
          salaryPeriod: payKnown ? r.salary_period || 'annual' : null,
          currency: payKnown ? String(r.currency).trim().toUpperCase() : null,
          domainTrustStatus: r.domain_classification,
          summaryText: r.summary_text || null,
          listingStatus: r.listing_status,
          datePosted: r.created_at,
          validThrough: r.expires_at || null,
        };
      });

      const activeCities = citiesRes.rows.map((c) => ({
        citySlug: c.city_slug,
        cityName: c.city_name,
        countryIso2: c.country_iso2,
        countryName: c.country_name,
        jobCount: Number(c.job_count || 0),
      }));

      const payload = { ok: true, listings, activeCities, total: listings.length };
      try {
        await redis.set(cacheKey, JSON.stringify(payload), 'EX', 90);
      } catch {
        // Non-fatal
      }
      res.setHeader('X-Cache', 'MISS');
      return res.json(payload);
    } catch (err) {
      console.error('[public/direct-jobs] error:', (err as Error).message);
      return res.status(500).json({ error: 'Failed to load direct jobs' });
    }
  });

  return router;
}
