/**
 * Modular Enterprise Career Portal Ingestor (Phenom People + plug-and-play registry).
 *
 * Responsibility: reads `config/enterprise_portals.json`, paginates active Phenom People
 * career-site `/widgets` search endpoints with polite ~1 req/sec pacing and HTTP 429
 * stop/backoff, runs every role through the shared department/role classifier and
 * chunked `POST /api/jobs/ingest` (50-row chunks, 60s timeout) with normalized
 * multi-city deduplication, and persists per-company counts/errors for Sync Details.
 *
 * Failure behavior: uses a dedicated Redis lock so concurrent runs never overlap,
 * never wipes existing boards or roles, and records per-company errors without crashing.
 */

import fs from 'fs';
import path from 'path';
import Redis from 'ioredis';
import { classifyDepartmentAndRole } from './atsPoller';
import { sanitizeHttpUrl, sanitizeText } from '../utils/jobSanitizer';

export const ENTERPRISE_SYNC_LOCK_KEY = 'autoshortlist:lock:enterprise_portals_sync';
export const ENTERPRISE_SYNC_STATUS_KEY = 'autoshortlist:enterprise_portals_sync_status';
const LOCK_TTL_SEC = 900;
const CHUNK_SIZE = 50;
const PAGE_PACE_MS = 1000;

export interface EnterprisePortalConfig {
  company: string;
  slug: string;
  portalType: 'phenom_people' | 'eightfold_pcsx' | 'successfactors' | 'pending_adapter' | string;
  source: 'phenom_direct' | 'eightfold_direct' | 'successfactors_direct' | 'enterprise_direct';
  status: 'active' | 'pending_adapter' | 'disabled';
  enabled: boolean;
  industry: string;
  tier: string;
  portalUrl: string;
  widgetsUrl?: string;
  searchUrl?: string;
  domain?: string;
  refererUrl?: string;
  originUrl?: string;
  lang?: string;
  country?: string;
  countryFilter?: string;
  citySlices?: string[];
  pageSize?: number;
  maxPages?: number;
}

export interface EnterpriseCompanySyncResult {
  company: string;
  portalType: string;
  status: string;
  rolesFetched: number;
  added: number;
  updated: number;
  chennaiRoles: number;
  hyderabadRoles: number;
  bengaluruRoles: number;
  sampleErrors: string[];
}

export interface EnterpriseSyncStatusRecord {
  lastSyncedAt: string | null;
  companies: EnterpriseCompanySyncResult[];
}

interface PhenomRawJob {
  jobId?: string;
  reqId?: string;
  jobSeqNo?: string;
  title?: string;
  city?: string;
  state?: string;
  country?: string;
  location?: string;
  cityStateCountry?: string;
  multi_location?: string[];
  postedDate?: string;
  dateCreated?: string;
  category?: string;
  department?: string;
  descriptionTeaser?: string;
  ml_skills?: string[];
  applyUrl?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function loadEnterprisePortals(): EnterprisePortalConfig[] {
  const candidates = [
    path.join(__dirname, '../config/enterprise_portals.json'),
    path.join(__dirname, '../../src/config/enterprise_portals.json'),
    path.join(process.cwd(), 'services/api-gateway/src/config/enterprise_portals.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (Array.isArray(parsed)) return parsed as EnterprisePortalConfig[];
      }
    } catch {
      // try next path
    }
  }
  return [];
}

export async function getEnterpriseSyncStatus(redis: Redis): Promise<EnterpriseSyncStatusRecord> {
  try {
    const raw = await redis.get(ENTERPRISE_SYNC_STATUS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<EnterpriseSyncStatusRecord>;
      return {
        lastSyncedAt: parsed.lastSyncedAt || null,
        companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      };
    }
  } catch {
    // ignore corrupt cache
  }
  return { lastSyncedAt: null, companies: [] };
}

function normalizePhenomLocation(job: PhenomRawJob, defaultCountry: string): { location: string; city: string } {
  const multi = Array.isArray(job.multi_location)
    ? job.multi_location.map((s) => sanitizeText(s, 120)).filter(Boolean)
    : [];
  const primaryCity = sanitizeText(job.city || '', 80);
  const loc =
    multi.length > 1
      ? multi.join('; ')
      : sanitizeText(job.cityStateCountry || job.location || [job.city, job.state, job.country || defaultCountry].filter(Boolean).join(', '), 260) ||
        defaultCountry;
  const city = primaryCity || (loc.split(',')[0] || '').trim();
  return { location: loc, city };
}

async function fetchPhenomPortalJobs(
  portal: EnterprisePortalConfig
): Promise<{ jobs: Array<Record<string, unknown>>; errors: string[] }> {
  const widgetsUrl = portal.widgetsUrl;
  if (!widgetsUrl) {
    return { jobs: [], errors: ['Missing widgetsUrl in enterprise_portals.json'] };
  }

  const pageSize = Math.max(10, Math.min(portal.pageSize || 50, 100));
  const envMaxPages = Number(process.env.PHENOM_MAX_PAGES || 0);
  const maxPages = envMaxPages > 0 ? envMaxPages : portal.maxPages || 10;
  const countryFilter = portal.countryFilter || 'India';
  const ua =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

  const byId = new Map<string, Record<string, unknown>>();
  const errors: string[] = [];

  // Run city-targeted slices first (e.g., Chennai) so high-priority hubs are fully captured
  // before paginating the broader country catalog.
  const slices: Array<{ city?: string; limitPages: number }> = [
    ...(portal.citySlices || []).map((c) => ({ city: c, limitPages: 6 })),
    { limitPages: maxPages },
  ];

  for (const slice of slices) {
    let totalHits = Number.POSITIVE_INFINITY;
    for (let page = 0; page < slice.limitPages; page++) {
      const from = page * pageSize;
      if (from >= totalHits) break;
      // Polite pacing (~1 req/sec) between paginated requests to avoid HTTP 429 blocks.
      if (page > 0 || byId.size > 0) await sleep(PAGE_PACE_MS);

      const selectedFields: Record<string, string[]> = { country: [countryFilter] };
      if (slice.city) selectedFields.city = [slice.city];

      const payload = {
        lang: portal.lang || 'en_global',
        deviceType: 'desktop',
        country: portal.country || 'global',
        pageName: 'search-results',
        ddoKey: 'refineSearch',
        sortBy: '',
        subsearch: '',
        from,
        jobs: true,
        counts: page === 0,
        all_fields: ['category', 'country', 'state', 'city', 'type'],
        size: pageSize,
        clearAll: false,
        jdsource: 'facets',
        isSliderEnable: false,
        pageId: 'page11',
        siteType: 'external',
        keywords: '',
        global: true,
        selected_fields: selectedFields,
        locationData: {},
      };

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const res = await fetch(widgetsUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': ua,
            ...(portal.originUrl ? { Origin: portal.originUrl } : {}),
            ...(portal.refererUrl ? { Referer: portal.refererUrl } : {}),
          },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        });

        if (res.status === 429) {
          errors.push(`HTTP 429 rate-limited at offset ${from}; stopped pagination cleanly`);
          break;
        }
        if (!res.ok) {
          errors.push(`HTTP ${res.status} at offset ${from}`);
          break;
        }

        const data = (await res.json()) as {
          refineSearch?: { totalHits?: number; data?: { jobs?: PhenomRawJob[] } };
        };
        const rs = data?.refineSearch;
        if (typeof rs?.totalHits === 'number') totalHits = rs.totalHits;
        const batch = Array.isArray(rs?.data?.jobs) ? rs!.data!.jobs! : [];
        if (batch.length === 0) break;

        for (const raw of batch) {
          const title = sanitizeText(raw.title || '', 250);
          if (!title) continue;
          const externalId = sanitizeText(raw.jobId || raw.reqId || raw.jobSeqNo || '', 120);
          if (!externalId || byId.has(externalId)) continue;

          const { location, city } = normalizePhenomLocation(raw, countryFilter);
          const { department, roleCategory } = classifyDepartmentAndRole(title, raw.category || raw.department);
          const skillsLine =
            Array.isArray(raw.ml_skills) && raw.ml_skills.length
              ? `\nSkills: ${raw.ml_skills.slice(0, 15).join(', ')}`
              : '';
          const description = sanitizeText(`${raw.descriptionTeaser || ''}${skillsLine}`, 12_000);
          const safeApplyUrl = sanitizeHttpUrl(raw.applyUrl) || sanitizeHttpUrl(portal.portalUrl);

          byId.set(externalId, {
            externalId: `${portal.slug}:${externalId}`,
            source: portal.source || 'phenom_direct',
            ats: portal.source || 'phenom_direct',
            boardSlug: portal.slug,
            company: portal.company,
            title,
            location,
            city,
            country: countryFilter,
            industry: portal.industry,
            companyTier: portal.tier,
            department,
            roleCategory,
            description,
            applyUrl: safeApplyUrl,
            directApplyUrl: safeApplyUrl,
            hostedUrl: safeApplyUrl,
            publishedAt: raw.postedDate || raw.dateCreated || null,
            updatedAt: raw.postedDate || raw.dateCreated || null,
            isRemote: /\b(remote|work\s+from\s+home|wfh)\b/i.test(`${title} ${location}`),
          });
        }

        if (batch.length < pageSize) break;
      } catch (err) {
        errors.push(`Fetch error at offset ${from}: ${err instanceof Error ? err.name : 'Error'}`);
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return { jobs: Array.from(byId.values()), errors };
}

/**
 * Reusable Eightfold.ai PCSX public search adapter (`/api/pcsx/search`).
 * Unlocks PayPal, Ericsson, and other enterprise GCCs on Eightfold with polite 1 req/sec pacing.
 */
async function fetchEightfoldPcsxJobs(
  portal: EnterprisePortalConfig
): Promise<{ jobs: Array<Record<string, unknown>>; errors: string[] }> {
  const origin = (portal.originUrl || '').replace(/\/+$/, '');
  const domain = portal.domain || '';
  if (!origin || !domain) {
    return { jobs: [], errors: ['Missing originUrl or domain for eightfold_pcsx portal'] };
  }

  const pageSize = Math.max(10, Math.min(portal.pageSize || 25, 50));
  const maxPages = portal.maxPages || 5;
  const countryFilter = portal.countryFilter || 'India';
  const ua =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

  const byId = new Map<string, Record<string, unknown>>();
  const errors: string[] = [];
  let totalCount = Number.POSITIVE_INFINITY;

  for (let page = 0; page < maxPages; page++) {
    const start = page * pageSize;
    if (start >= totalCount) break;
    if (page > 0) await sleep(PAGE_PACE_MS);

    const url = `${origin}/api/pcsx/search?domain=${encodeURIComponent(domain)}&location=${encodeURIComponent(countryFilter)}&start=${start}&num=${pageSize}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': ua },
        signal: ctrl.signal,
      });
      if (res.status === 429) {
        errors.push(`HTTP 429 rate-limited at start=${start}`);
        break;
      }
      if (!res.ok) {
        errors.push(`HTTP ${res.status} at start=${start}`);
        break;
      }

      const payload = (await res.json()) as {
        data?: {
          count?: number;
          positions?: Array<{
            id?: number | string;
            displayJobId?: string;
            name?: string;
            locations?: string[];
            postedTs?: number;
            creationTs?: number;
            department?: string;
            workLocationOption?: string;
            positionUrl?: string;
          }>;
        };
      };
      if (typeof payload?.data?.count === 'number') totalCount = payload.data.count;
      const positions = Array.isArray(payload?.data?.positions) ? payload!.data!.positions! : [];
      if (positions.length === 0) break;

      for (const pos of positions) {
        const title = sanitizeText(pos.name || '', 250);
        const externalId = sanitizeText(String(pos.id || pos.displayJobId || ''), 120);
        if (!title || !externalId || byId.has(externalId)) continue;

        const locs = Array.isArray(pos.locations) ? pos.locations.map((l) => sanitizeText(l, 120)).filter(Boolean) : [];
        const location = locs.length ? locs.join('; ') : countryFilter;
        const city = (locs[0] || '').split(',')[0].trim();
        const tsSec = Number(pos.postedTs || pos.creationTs || 0);
        const postedIso = tsSec > 0 ? new Date(tsSec * 1000).toISOString() : null;
        const { department, roleCategory } = classifyDepartmentAndRole(title, pos.department);
        const rawUrl = pos.positionUrl
          ? pos.positionUrl.startsWith('http')
            ? pos.positionUrl
            : `${origin}${pos.positionUrl}`
          : portal.portalUrl;
        const safeUrl = sanitizeHttpUrl(rawUrl) || sanitizeHttpUrl(portal.portalUrl);

        byId.set(externalId, {
          externalId: `${portal.slug}:${externalId}`,
          source: portal.source || 'eightfold_direct',
          ats: portal.source || 'eightfold_direct',
          boardSlug: portal.slug,
          company: portal.company,
          title,
          location,
          city,
          country: countryFilter,
          industry: portal.industry,
          companyTier: portal.tier,
          department,
          roleCategory,
          description: sanitizeText(`${title} at ${portal.company} (${location}). Department: ${pos.department || department}.`, 2000),
          applyUrl: safeUrl,
          directApplyUrl: safeUrl,
          hostedUrl: safeUrl,
          publishedAt: postedIso,
          updatedAt: postedIso,
          isRemote:
            String(pos.workLocationOption || '').toLowerCase() === 'remote' ||
            /\b(remote|wfh)\b/i.test(`${title} ${location}`),
        });
      }

      if (positions.length < pageSize) break;
    } catch (err) {
      errors.push(`Fetch error at start=${start}: ${err instanceof Error ? err.name : 'Error'}`);
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  return { jobs: Array.from(byId.values()), errors };
}

/**
 * Reusable SAP SuccessFactors (Jobs2Web) public search adapter.
 * Parses standard `<tr class="data-row">` HTML listings with polite 1 req/sec pacing.
 */
async function fetchSuccessFactorsJobs(
  portal: EnterprisePortalConfig
): Promise<{ jobs: Array<Record<string, unknown>>; errors: string[] }> {
  const searchUrl = portal.searchUrl || portal.portalUrl;
  const origin = (portal.originUrl || '').replace(/\/+$/, '');
  if (!searchUrl || !origin) {
    return { jobs: [], errors: ['Missing searchUrl or originUrl for successfactors portal'] };
  }

  const pageSize = Math.max(10, Math.min(portal.pageSize || 25, 50));
  const maxPages = portal.maxPages || 8;
  const countryFilter = portal.countryFilter || 'India';
  const ua =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

  const byId = new Map<string, Record<string, unknown>>();
  const errors: string[] = [];

  for (let page = 0; page < maxPages; page++) {
    const startrow = page * pageSize;
    if (page > 0) await sleep(PAGE_PACE_MS);

    const sep = searchUrl.includes('?') ? '&' : '?';
    const url = `${searchUrl}${sep}q=&locationsearch=${encodeURIComponent(countryFilter)}&startrow=${startrow}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'text/html', 'User-Agent': ua },
        signal: ctrl.signal,
      });
      if (res.status === 429) {
        errors.push(`HTTP 429 rate-limited at startrow=${startrow}`);
        break;
      }
      if (!res.ok) {
        errors.push(`HTTP ${res.status} at startrow=${startrow}`);
        break;
      }

      const html = await res.text();
      const rows = html.match(/<tr[^>]*class="[^"]*data-row[^"]*"[\s\S]*?<\/tr>/gi) || [];
      if (rows.length === 0) break;

      let addedThisPage = 0;
      for (const row of rows) {
        const linkMatch = row.match(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
          || row.match(/<a[^>]*class="[^"]*jobTitle-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!linkMatch) continue;
        const href = linkMatch[1].trim();
        const title = sanitizeText(linkMatch[2].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&'), 250);
        if (!title) continue;

        const idMatch = href.match(/\/(\d+)\/?$/);
        const externalId = idMatch ? idMatch[1] : href.replace(/[^a-zA-Z0-9_-]+/g, '').slice(-32);
        if (!externalId || byId.has(externalId)) continue;

        const locMatch = row.match(/<span[^>]*class="[^"]*jobLocation[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        const location = sanitizeText(
          (locMatch ? locMatch[1] : countryFilter).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&'),
          260
        ) || countryFilter;
        const city = (location.split(',')[0] || '').trim();

        const dateMatch = row.match(/<span[^>]*class="[^"]*jobDate[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        const rawDate = dateMatch ? dateMatch[1].replace(/<[^>]+>/g, ' ').trim() : '';
        const postedIso = rawDate && Number.isFinite(Date.parse(rawDate)) ? new Date(rawDate).toISOString() : null;

        const { department, roleCategory } = classifyDepartmentAndRole(title);
        const fullUrl = href.startsWith('http') ? href : `${origin}${href.startsWith('/') ? '' : '/'}${href}`;
        const safeUrl = sanitizeHttpUrl(fullUrl) || sanitizeHttpUrl(portal.portalUrl);

        byId.set(externalId, {
          externalId: `${portal.slug}:${externalId}`,
          source: portal.source || 'successfactors_direct',
          ats: portal.source || 'successfactors_direct',
          boardSlug: portal.slug,
          company: portal.company,
          title,
          location,
          city,
          country: countryFilter,
          industry: portal.industry,
          companyTier: portal.tier,
          department,
          roleCategory,
          description: sanitizeText(`${title} at ${portal.company} (${location}).`, 2000),
          applyUrl: safeUrl,
          directApplyUrl: safeUrl,
          hostedUrl: safeUrl,
          publishedAt: postedIso,
          updatedAt: postedIso,
          isRemote: /\b(remote|wfh)\b/i.test(`${title} ${location}`),
        });
        addedThisPage += 1;
      }

      if (addedThisPage === 0 || rows.length < pageSize) break;
    } catch (err) {
      errors.push(`Fetch error at startrow=${startrow}: ${err instanceof Error ? err.name : 'Error'}`);
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  return { jobs: Array.from(byId.values()), errors };
}

async function postChunksToIngest(
  jobs: Array<Record<string, unknown>>
): Promise<{ added: number; updated: number; errors: string[] }> {
  const secret = String(process.env.JOB_INGEST_SECRET || '').trim();
  if (!secret) {
    return { added: 0, updated: 0, errors: ['JOB_INGEST_SECRET is not configured'] };
  }
  const port = Number(process.env.PORT || 3001);
  const url = `http://127.0.0.1:${port}/api/jobs/ingest`;

  let added = 0;
  let updated = 0;
  const errors: string[] = [];

  for (let i = 0; i < jobs.length; i += CHUNK_SIZE) {
    const chunk = jobs.slice(i, i + CHUNK_SIZE);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Ingest-Secret': secret,
        },
        body: JSON.stringify({
          source: 'phenom_direct',
          jobs: chunk,
          preserveSyncStatus: true,
        }),
        signal: ctrl.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as { added?: number; updated?: number };
        added += Number(data.added || 0);
        updated += Number(data.updated || 0);
      } else {
        errors.push(`Ingest chunk ${Math.floor(i / CHUNK_SIZE) + 1} HTTP ${res.status}`);
      }
    } catch (err) {
      errors.push(`Ingest chunk ${Math.floor(i / CHUNK_SIZE) + 1} failed: ${err instanceof Error ? err.name : 'Error'}`);
    } finally {
      clearTimeout(timer);
    }
  }

  return { added, updated, errors };
}

export async function runEnterprisePortalsSync(deps: {
  redis: Redis;
}): Promise<EnterpriseSyncStatusRecord> {
  // Own Redis lock prevents overlapping 2h cron & manual enterprise portal syncs.
  const acquired = await deps.redis
    .set(ENTERPRISE_SYNC_LOCK_KEY, new Date().toISOString(), 'EX', LOCK_TTL_SEC, 'NX')
    .catch(() => null);
  if (acquired !== 'OK') {
    return getEnterpriseSyncStatus(deps.redis);
  }

  try {
    const portals = loadEnterprisePortals();
    const results: EnterpriseCompanySyncResult[] = [];

    for (const portal of portals) {
      if (!portal.enabled || portal.status !== 'active') {
        results.push({
          company: portal.company,
          portalType: portal.portalType,
          status: portal.status,
          rolesFetched: 0,
          added: 0,
          updated: 0,
          chennaiRoles: 0,
          hyderabadRoles: 0,
          bengaluruRoles: 0,
          sampleErrors: [],
        });
        continue;
      }

      let fetched: { jobs: Array<Record<string, unknown>>; errors: string[] } | null = null;
      if (portal.portalType === 'phenom_people') {
        fetched = await fetchPhenomPortalJobs(portal);
      } else if (portal.portalType === 'eightfold_pcsx') {
        fetched = await fetchEightfoldPcsxJobs(portal);
      } else if (portal.portalType === 'successfactors') {
        fetched = await fetchSuccessFactorsJobs(portal);
      }

      if (fetched) {
        const { jobs, errors } = fetched;
        const ingestRes = jobs.length > 0 ? await postChunksToIngest(jobs) : { added: 0, updated: 0, errors: [] };
        const allErrors = [...errors, ...ingestRes.errors].slice(0, 5);

        const chennaiRoles = jobs.filter((j) =>
          /chennai|tamil nadu/i.test(`${j.city || ''} ${j.location || ''}`)
        ).length;
        const hyderabadRoles = jobs.filter((j) =>
          /hyderabad|telangana/i.test(`${j.city || ''} ${j.location || ''}`)
        ).length;
        const bengaluruRoles = jobs.filter((j) =>
          /bengaluru|bangalore|karnataka/i.test(`${j.city || ''} ${j.location || ''}`)
        ).length;

        results.push({
          company: portal.company,
          portalType: portal.portalType,
          status: allErrors.length && jobs.length === 0 ? 'error' : 'active',
          rolesFetched: jobs.length,
          added: ingestRes.added,
          updated: ingestRes.updated,
          chennaiRoles,
          hyderabadRoles,
          bengaluruRoles,
          sampleErrors: allErrors,
        });
      }
    }

    const record: EnterpriseSyncStatusRecord = {
      lastSyncedAt: new Date().toISOString(),
      companies: results,
    };
    await deps.redis.set(ENTERPRISE_SYNC_STATUS_KEY, JSON.stringify(record)).catch(() => {});
    console.log(
      JSON.stringify({
        event: 'enterprise_portals_sync_complete',
        companies: results.map((r) => ({
          company: r.company,
          status: r.status,
          rolesFetched: r.rolesFetched,
          added: r.added,
          chennaiRoles: r.chennaiRoles,
          errors: r.sampleErrors.length,
        })),
      })
    );
    return record;
  } finally {
    await deps.redis.del(ENTERPRISE_SYNC_LOCK_KEY).catch(() => {});
  }
}
