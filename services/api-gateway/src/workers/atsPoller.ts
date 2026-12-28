/**
 * ============================================================================
 * Public Greenhouse & Lever ATS Poller (India High-CTC Track)
 * ============================================================================
 * Polls unauthenticated public JSON feeds with:
 * - Bounded concurrency (default 4 boards at a time)
 * - Per-request AbortController timeout + exponential backoff retry on 429/5xx
 * - India location filtering & clean HTML-to-plain-text normalization
 * - Ghost-job & lifecycle tracking (firstSeenAt, lastSeenAt, closed detection,
 *   and stale/ghost-risk flagging when age > 35 days)
 * ============================================================================
 */

import { SupabaseClient } from '@autoshortlist/shared-core';
import Redis from 'ioredis';
import { ATS_BOARDS, AtsBoardConfig, AtsProvider, getActiveAtsBoards } from '../config/atsBoards';
import {
  ApplicantWindow,
  HiringContact,
  SalarySource,
  buildJobDedupeKey,
  computeApplicantWindow,
} from '../adapters/jobSourceAdapter';
import { fetchAndNormalizeExtendedAtsBoard } from '../adapters/freeAtsAdapters';
import {
  FIELD_LIMITS,
  isAggregatorUrl,
  isAllowedLazyDetailUrl,
  isSafeIdentifier,
  sanitizeAllowlistedHtml,
  sanitizeHtmlToPlainText,
  sanitizeHttpUrl,
  sanitizeText,
} from '../utils/jobSanitizer';
import { normalizeIndiaCtc } from '../services/jobEnrichment';
import { loadActiveAtsBoards, recordBoardPollOutcome } from '../services/atsRegistry';

export type AtsJobStatus = 'active' | 'closed';

export interface NormalizedAtsJob {
  id?: string;
  source: AtsProvider;
  ats?: AtsProvider;
  externalId: string;
  boardSlug: string;
  company: string;
  title: string;
  location: string;
  country: string;
  city: string;
  isRemote: boolean;
  industry?: string;
  companyTier?: string;
  department?: string;
  roleCategory?: string;
  salaryText?: string | null;
  description?: string;
  descriptionText: string;
  descriptionHtml: string;
  applyUrl: string;
  directApplyUrl?: string | null;
  hostedUrl: string;
  publishedAt?: string | null;
  updatedAt?: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  status: AtsJobStatus;
  isClosed?: boolean;
  ageHours?: number;
  ageDays: number;
  applicantWindow?: ApplicantWindow;
  isStaleGhostRisk: boolean;
  dedupeKey?: string;
  salaryMinInrLpa: number | null;
  salaryMaxInrLpa: number | null;
  salarySource: SalarySource;
  hiringContacts: HiringContact[];
}

export interface BoardPollSummary {
  company: string;
  ats: AtsProvider;
  slug: string;
  ok: boolean;
  fetchedTotal: number;
  indiaMatched: number;
  newlyAdded: number;
  markedClosed: number;
  staleGhostRiskCount: number;
  durationMs: number;
  error?: string;
}

export interface AtsPollRunResult {
  startedAt: string;
  finishedAt: string;
  boardsPolled: number;
  boardsSucceeded: number;
  boardsFailed: number;
  totalActiveIndiaJobs: number;
  totalClosedThisRun: number;
  totalStaleGhostRisk: number;
  boards: BoardPollSummary[];
  activeJobs: NormalizedAtsJob[];
}

export interface AtsPollerOptions {
  boards?: AtsBoardConfig[];
  supabase?: SupabaseClient | null;
  redis?: Redis | null;
  concurrency?: number;
  timeoutMs?: number;
  maxRetries?: number;
  staleGhostDays?: number;
  /** When true, preserves cached jobs from boards not included in `boards` (incremental sync). */
  preserveExistingBoards?: boolean;
}

interface GreenhouseJobRaw {
  id: number | string;
  title?: string;
  absolute_url?: string;
  updated_at?: string;
  first_published?: string;
  content?: string;
  location?: { name?: string };
  offices?: Array<{ name?: string; location?: string }>;
}

interface LeverPostingRaw {
  id: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  createdAt?: number;
  country?: string;
  description?: string;
  descriptionPlain?: string;
  additional?: string;
  additionalPlain?: string;
  categories?: {
    location?: string;
    allLocations?: string[];
  };
}

interface AshbyJobRaw {
  id: string;
  title?: string;
  location?: string;
  secondaryLocations?: Array<{ location?: string }>;
  isListed?: boolean;
  isRemote?: boolean;
  workplaceType?: string;
  publishedAt?: string;
  jobUrl?: string;
  applyUrl?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
  address?: {
    postalAddress?: {
      addressCountry?: string;
      addressLocality?: string;
      addressRegion?: string;
    };
  };
  compensation?: {
    compensationTierSummary?: string;
    scrapeableCompensationSalarySummary?: string;
  };
}

const INDIA_LOCATION_PATTERNS = [
  /\bindia\b/i,
  /\bbengaluru\b/i,
  /\bbangalore\b/i,
  /\bhyderabad\b/i,
  /\bchennai\b/i,
  /\bpune\b/i,
  /\bmumbai\b/i,
  /\bnavi\s+mumbai\b/i,
  /\bgurugram\b/i,
  /\bgurgaon\b/i,
  /\bnoida\b/i,
  /\bnew\s+delhi\b/i,
  /\bdelhi(\s*ncr)?\b/i,
  /\bkolkata\b/i,
  /\bahmedabad\b/i,
  /\bkochi\b/i,
  /\bcoimbatore\b/i,
  /\bjaipur\b/i,
  /\bindore\b/i,
  /\bchandigarh\b/i,
  /\bthiruvananthapuram\b/i,
  /\btrivandrum\b/i,
  /\bvadodara\b/i,
  /\bnagpur\b/i,
  /\bvisakhapatnam\b/i,
  /\bmysuru\b/i,
  /\bmysore\b/i,
  /\bmadurai\b/i,
  /\btrichy\b/i,
  /\btamil\s+nadu\b/i,
  /\bkarnataka\b/i,
  /\bmaharashtra\b/i,
  /\btelangana\b/i,
  /\bkerala\b/i,
  /\bgujarat\b/i,
  /\bharyana\b/i,
  /\buttar\s+pradesh\b/i,
  /\bwest\s+bengal\b/i,
  /\bremote\s*[-–—,/]?\s*india\b/i,
];

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_STALE_GHOST_DAYS = 35;

export const ATS_BOARD_REDIS_PREFIX = 'autoshortlist:ats_jobs:board:';
export const ATS_ACTIVE_INDEX_KEY = 'autoshortlist:ats_jobs:active_india';
// Separate lightweight Redis index for JobSpy-ingested roles so ingest chunks never
// re-parse/re-serialize the 23k+ ATS board index on every POST /api/jobs/ingest batch.
export const JOBSPY_ACTIVE_INDEX_KEY = 'autoshortlist:jobspy_jobs:active';

/**
 * Loads ATS board roles and JobSpy-ingested roles in parallel and merges them by
 * normalized dedupeKey, preserving direct employer/ATS apply URLs over aggregator URLs.
 */
export async function loadMergedActiveJobs(redis: Redis): Promise<NormalizedAtsJob[]> {
  const [rawAts, rawJobSpy] = await Promise.all([
    redis.get(ATS_ACTIVE_INDEX_KEY),
    redis.get(JOBSPY_ACTIVE_INDEX_KEY),
  ]);
  const atsJobs: NormalizedAtsJob[] = rawAts ? (JSON.parse(rawAts) as NormalizedAtsJob[]) : [];
  const jobSpyJobs: NormalizedAtsJob[] = rawJobSpy ? (JSON.parse(rawJobSpy) as NormalizedAtsJob[]) : [];
  if (jobSpyJobs.length === 0) return atsJobs;
  if (atsJobs.length === 0) return jobSpyJobs;

  const byKey = new Map<string, NormalizedAtsJob>();
  for (const j of atsJobs) {
    const dk = buildJobDedupeKey(j.company, j.title, j.location);
    const prev = byKey.get(dk);
    byKey.set(dk, prev ? mergeDuplicateJob(prev, { ...j, dedupeKey: dk }) : { ...j, dedupeKey: dk });
  }
  for (const j of jobSpyJobs) {
    const dk = buildJobDedupeKey(j.company, j.title, j.location);
    const prev = byKey.get(dk);
    byKey.set(dk, prev ? mergeDuplicateJob(prev, { ...j, dedupeKey: dk }) : { ...j, dedupeKey: dk });
  }
  return Array.from(byKey.values()).sort(
    (a, b) => (a.ageHours ?? a.ageDays * 24) - (b.ageHours ?? b.ageDays * 24)
  );
}

export function isIndiaLocation(location: string, countryCode?: string | null): boolean {
  if (String(countryCode || '').trim().toUpperCase() === 'IN') return true;
  const normalized = String(location || '').trim();
  if (!normalized) return false;
  return INDIA_LOCATION_PATTERNS.some((rx) => rx.test(normalized));
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function stripHtmlToText(html: string): string {
  const decoded = decodeHtmlEntities(String(html || ''));
  return decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function computeAgeHours(
  publishedAt: string | null | undefined,
  updatedAt: string | null | undefined,
  firstSeenAt: string,
  nowMs: number
): number {
  const ref = publishedAt || updatedAt || firstSeenAt;
  const ts = Date.parse(ref);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.round(((nowMs - ts) / (60 * 60 * 1000)) * 10) / 10);
}

function computeAgeDays(postedAt: string | null, firstSeenAt: string, nowMs: number): number {
  const hours = computeAgeHours(postedAt, null, firstSeenAt, nowMs);
  return Math.floor(hours / 24);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry<T>(
  url: string,
  timeoutMs: number,
  maxRetries: number
): Promise<T> {
  let lastErr: Error = new Error('Unknown fetch error');

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AutoShortlist-ATS-Poller/2.0',
        },
        signal: controller.signal,
      });

      if (res.ok) {
        return (await res.json()) as T;
      }

      const retryable = res.status === 429 || res.status >= 500;
      const errMsg = `HTTP ${res.status} ${res.statusText}`;
      lastErr = new Error(errMsg);
      if (!retryable || attempt === maxRetries) {
        throw lastErr;
      }

      const retryAfterSec = Number(res.headers.get('retry-after') || '0');
      const backoffMs =
        retryAfterSec > 0
          ? Math.min(15_000, retryAfterSec * 1000)
          : Math.min(8_000, 600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250));
      await sleep(backoffMs);
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      const isAbort = lastErr.name === 'AbortError';
      if (attempt === maxRetries) {
        throw new Error(isAbort ? `Timeout after ${timeoutMs}ms` : lastErr.message);
      }
      await sleep(Math.min(6_000, 500 * Math.pow(2, attempt - 1)));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr;
}

async function fetchJsonPostWithRetry<T>(
  url: string,
  body: Record<string, unknown>,
  timeoutMs: number,
  maxRetries: number
): Promise<T> {
  let lastErr: Error = new Error('Unknown fetch error');

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'en-US,en;q=0.9',
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (res.ok) {
        return (await res.json()) as T;
      }

      const retryable = res.status === 429 || res.status >= 500;
      lastErr = new Error(`HTTP ${res.status} ${res.statusText}`);
      if (!retryable || attempt === maxRetries) throw lastErr;
      await sleep(Math.min(6_000, 600 * Math.pow(2, attempt - 1)));
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === maxRetries) throw lastErr;
      await sleep(Math.min(6_000, 500 * Math.pow(2, attempt - 1)));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr;
}

interface WorkdayJobRaw {
  title?: string;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
}

interface OracleHcmJobRaw {
  Id?: string | number;
  Title?: string;
  PrimaryLocation?: string;
  PrimaryLocationCountry?: string;
  PostedDate?: string;
  ShortDescriptionStr?: string;
  WorkplaceType?: string;
  WorkLocation?: Array<{ Country?: string; TownOrCity?: string }>;
}

interface SmartRecruitersPostingRaw {
  id: string;
  name?: string;
  releasedDate?: string;
  ref?: string;
  location?: {
    city?: string;
    region?: string;
    country?: string;
    remote?: boolean;
    fullLocation?: string;
  };
  department?: { label?: string };
}

export function parseLocationMeta(
  rawLocation: string,
  countryHint?: string | null,
  remoteHint?: boolean
): { country: string; city: string; isRemote: boolean } {
  const loc = String(rawLocation || '').trim();
  const low = `${loc} ${countryHint || ''}`.toLowerCase();
  const isRemote = Boolean(remoteHint) || /\b(remote|work from home|wfh|distributed|anywhere)\b/i.test(low);

  const code = String(countryHint || '').trim().toUpperCase();
  let country = 'Other / Global';
  if (code === 'IN' || isIndiaLocation(loc, code)) country = 'India';
  else if (code === 'US' || /\b(united states|usa|u\.s\.a?\.|california|new york|san francisco|seattle|austin|boston|chicago|texas|atlanta|denver)\b/i.test(low)) country = 'USA';
  else if (code === 'GB' || code === 'UK' || /\b(united kingdom|uk|london|manchester|edinburgh|bristol|england)\b/i.test(low)) country = 'UK';
  else if (code === 'CA' || /\b(canada|toronto|vancouver|montreal|ottawa)\b/i.test(low)) country = 'Canada';
  else if (code === 'DE' || /\b(germany|berlin|munich|frankfurt|hamburg|stuttgart)\b/i.test(low)) country = 'Germany';
  else if (code === 'FR' || /\b(france|paris|lyon)\b/i.test(low)) country = 'France';
  else if (code === 'NL' || /\b(netherlands|amsterdam|rotterdam)\b/i.test(low)) country = 'Netherlands';
  else if (code === 'IE' || /\b(ireland|dublin)\b/i.test(low)) country = 'Ireland';
  else if (code === 'PL' || /\b(poland|warsaw|krakow|wroclaw)\b/i.test(low)) country = 'Poland';
  else if (code === 'SG' || /\b(singapore)\b/i.test(low)) country = 'Singapore';
  else if (code === 'AE' || /\b(uae|dubai|abu dhabi|united arab emirates)\b/i.test(low)) country = 'UAE';
  else if (code === 'AU' || /\b(australia|sydney|melbourne|brisbane)\b/i.test(low)) country = 'Australia';
  else if (code === 'JP' || /\b(japan|tokyo)\b/i.test(low)) country = 'Japan';
  else if (/\b(emea|europe|spain|madrid|barcelona|italy|milan|switzerland|zurich|sweden|stockholm|romania|bucharest)\b/i.test(low)) country = 'Europe';
  else if (isRemote) country = 'Worldwide Remote';

  // Extract clean primary city name
  const firstSegment = loc
    .split(/[;|]/)[0]
    .split(',')[0]
    .replace(/\b(remote\s*[-–—]?\s*|hybrid\s*[-–—]?\s*)/gi, '')
    .replace(/\([^)]*\)/g, '')
    .trim();

  let city = firstSegment && firstSegment.length <= 36 ? firstSegment : isRemote ? 'Remote' : country;
  if (/^bangalore$/i.test(city)) city = 'Bengaluru';
  if (/^gurgaon$/i.test(city)) city = 'Gurugram';
  if (!city || /^(india|usa|united states|uk|united kingdom|canada|germany|singapore|australia|emea|amer|apac)$/i.test(city)) {
    city = isRemote ? 'Remote' : 'Multiple Cities';
  }

  return { country, city, isRemote };
}

const MAX_JOBS_PER_BOARD = 120;

function normalizeGreenhouseJobs(
  board: AtsBoardConfig,
  rawJobs: GreenhouseJobRaw[],
  nowIso: string
): Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> {
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

  for (const job of rawJobs.slice(0, MAX_JOBS_PER_BOARD)) {
    const locParts = [
      job.location?.name || '',
      ...(job.offices || []).map((o) => `${o.name || ''} ${o.location || ''}`.trim()),
    ].filter(Boolean);
    const location = (job.location?.name || locParts[0] || 'Remote').trim();
    const meta = parseLocationMeta(locParts.join(' | ') || location);

    const rawHtml = decodeHtmlEntities(String(job.content || ''));
    const descriptionText = stripHtmlToText(rawHtml);
    const salary = normalizeIndiaCtc(`${job.title || ''} ${descriptionText}`);
    const hostedUrl = String(job.absolute_url || '').trim();
    const applyUrl = hostedUrl ? `${hostedUrl.replace(/#.*$/, '')}#app` : '';
    const postedAt = job.first_published || job.updated_at || null;

    results.push({
      source: 'greenhouse',
      externalId: String(job.id),
      boardSlug: board.slug,
      company: board.company,
      title: String(job.title || 'Open Role').trim(),
      location,
      country: meta.country,
      city: meta.city,
      isRemote: meta.isRemote,
      descriptionHtml: rawHtml,
      descriptionText,
      applyUrl,
      hostedUrl,
      postedAt,
      lastSeenAt: nowIso,
      status: 'active',
      salaryMinInrLpa: salary.salaryMinInrLpa,
      salaryMaxInrLpa: salary.salaryMaxInrLpa,
      salarySource: salary.salarySource,
      hiringContacts: [],
    });
  }

  return results;
}

function normalizeLeverPostings(
  board: AtsBoardConfig,
  rawPostings: LeverPostingRaw[],
  nowIso: string
): Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> {
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

  for (const post of rawPostings.slice(0, MAX_JOBS_PER_BOARD)) {
    const allLocs = [
      post.categories?.location || '',
      ...(post.categories?.allLocations || []),
    ].filter(Boolean);
    const location = (post.categories?.location || allLocs[0] || 'Remote').trim();
    const meta = parseLocationMeta(allLocs.join(' | ') || location, post.country);

    const descriptionHtml = [post.description || '', post.additional || ''].filter(Boolean).join('\n');
    const descriptionText =
      [post.descriptionPlain || '', post.additionalPlain || ''].filter(Boolean).join('\n').trim() ||
      stripHtmlToText(descriptionHtml);
    const salary = normalizeIndiaCtc(`${post.text || ''} ${descriptionText}`);
    const postedAt =
      typeof post.createdAt === 'number' && Number.isFinite(post.createdAt)
        ? new Date(post.createdAt).toISOString()
        : null;

    results.push({
      source: 'lever',
      externalId: String(post.id),
      boardSlug: board.slug,
      company: board.company,
      title: String(post.text || 'Open Role').trim(),
      location,
      country: meta.country,
      city: meta.city,
      isRemote: meta.isRemote,
      descriptionHtml,
      descriptionText,
      applyUrl: String(post.applyUrl || post.hostedUrl || '').trim(),
      hostedUrl: String(post.hostedUrl || post.applyUrl || '').trim(),
      postedAt,
      lastSeenAt: nowIso,
      status: 'active',
      salaryMinInrLpa: salary.salaryMinInrLpa,
      salaryMaxInrLpa: salary.salaryMaxInrLpa,
      salarySource: salary.salarySource,
      hiringContacts: [],
    });
  }

  return results;
}

function normalizeAshbyJobs(
  board: AtsBoardConfig,
  rawJobs: AshbyJobRaw[],
  nowIso: string
): Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> {
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

  for (const job of rawJobs.slice(0, MAX_JOBS_PER_BOARD)) {
    if (job.isListed === false) continue;

    const postal = job.address?.postalAddress;
    const countryHint = String(postal?.addressCountry || '').trim();
    const locParts = [
      job.location || '',
      postal?.addressLocality || '',
      postal?.addressRegion || '',
      countryHint,
      ...(job.secondaryLocations || []).map((s) => s.location || ''),
    ].filter(Boolean);
    const isRemoteHint = job.isRemote === true || String(job.workplaceType || '').toLowerCase() === 'remote';
    const location = (job.location || locParts[0] || (isRemoteHint ? 'Remote' : 'Global')).trim();
    const meta = parseLocationMeta(locParts.join(' | ') || location, countryHint, isRemoteHint);

    const descriptionHtml = String(job.descriptionHtml || '');
    const descriptionText =
      String(job.descriptionPlain || '').trim() || stripHtmlToText(descriptionHtml);
    const compHint = [
      job.compensation?.compensationTierSummary || '',
      job.compensation?.scrapeableCompensationSalarySummary || '',
    ]
      .filter(Boolean)
      .join(' ');
    const salary = normalizeIndiaCtc(`${compHint} ${job.title || ''} ${descriptionText}`);
    const hostedUrl = String(job.jobUrl || job.applyUrl || '').trim();
    const applyUrl = String(job.applyUrl || hostedUrl).trim();

    results.push({
      source: 'ashby',
      externalId: String(job.id),
      boardSlug: board.slug,
      company: board.company,
      title: String(job.title || 'Open Role').trim(),
      location,
      country: meta.country,
      city: meta.city,
      isRemote: meta.isRemote,
      descriptionHtml,
      descriptionText,
      applyUrl,
      hostedUrl,
      postedAt: job.publishedAt || null,
      lastSeenAt: nowIso,
      status: 'active',
      salaryMinInrLpa: salary.salaryMinInrLpa,
      salaryMaxInrLpa: salary.salaryMaxInrLpa,
      salarySource: salary.salarySource,
      hiringContacts: [],
    });
  }

  return results;
}

function normalizeSmartRecruitersJobs(
  board: AtsBoardConfig,
  rawPostings: SmartRecruitersPostingRaw[],
  nowIso: string
): Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> {
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

  for (const post of rawPostings.slice(0, MAX_JOBS_PER_BOARD)) {
    const locObj = post.location || {};
    const location =
      locObj.fullLocation ||
      [locObj.city, locObj.region, locObj.country].filter(Boolean).join(', ') ||
      (locObj.remote ? 'Remote' : 'Global');
    const meta = parseLocationMeta(location, locObj.country, locObj.remote);
    const hostedUrl = `https://jobs.smartrecruiters.com/${encodeURIComponent(board.slug)}/${encodeURIComponent(post.id)}`;
    const title = String(post.name || 'Open Role').trim();
    const dept = post.department?.label ? `Department: ${post.department.label}. ` : '';

    results.push({
      source: 'smartrecruiters',
      externalId: String(post.id),
      boardSlug: board.slug,
      company: board.company,
      title,
      location,
      country: meta.country,
      city: meta.city,
      isRemote: meta.isRemote,
      descriptionHtml: `<p>${dept}${title} at ${board.company} (${location}).</p>`,
      descriptionText: `${dept}${title} at ${board.company} (${location}).`,
      applyUrl: hostedUrl,
      hostedUrl,
      postedAt: post.releasedDate || null,
      lastSeenAt: nowIso,
      status: 'active',
      salaryMinInrLpa: null,
      salaryMaxInrLpa: null,
      salarySource: 'unknown',
      hiringContacts: [],
    });
  }

  return results;
}

function normalizeWorkdayJobs(
  board: AtsBoardConfig,
  rawPostings: WorkdayJobRaw[],
  nowIso: string
): Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> {
  const [host, _tenant, site] = board.slug.split('|').map((s) => s.trim());
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

  for (const post of rawPostings.slice(0, MAX_JOBS_PER_BOARD)) {
    const extPath = String(post.externalPath || '').trim();
    if (!extPath) continue;
    const location = String(post.locationsText || 'Global').trim();
    const meta = parseLocationMeta(location);
    const title = String(post.title || 'Open Role').trim();
    const hostedUrl = `https://${host}/en-US/${site}${extPath}`;
    const reqId = (post.bulletFields && post.bulletFields[0]) || extPath;

    results.push({
      source: 'workday',
      externalId: extPath,
      boardSlug: board.slug,
      company: board.company,
      title,
      location,
      country: meta.country,
      city: meta.city,
      isRemote: meta.isRemote,
      descriptionHtml: `<p>${title} at ${board.company} (${location}). Req: ${reqId}.</p>`,
      descriptionText: `${title} at ${board.company} (${location}). Req: ${reqId}.`,
      applyUrl: hostedUrl,
      hostedUrl,
      postedAt: null,
      lastSeenAt: nowIso,
      status: 'active',
      salaryMinInrLpa: null,
      salaryMaxInrLpa: null,
      salarySource: 'unknown',
      hiringContacts: [],
    });
  }

  return results;
}

function normalizeOracleHcmJobs(
  board: AtsBoardConfig,
  rawReqs: OracleHcmJobRaw[],
  nowIso: string
): Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> {
  const [host, siteNumber] = board.slug.split('|').map((s) => s.trim());
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

  for (const req of rawReqs.slice(0, MAX_JOBS_PER_BOARD)) {
    const id = String(req.Id || '').trim();
    if (!id) continue;
    const location = String(req.PrimaryLocation || 'Global').trim();
    const countryHint = req.PrimaryLocationCountry || req.WorkLocation?.[0]?.Country || null;
    const remoteHint = /remote/i.test(String(req.WorkplaceType || ''));
    const meta = parseLocationMeta(location, countryHint, remoteHint);
    const title = String(req.Title || 'Open Role').trim();
    const shortDesc = stripHtmlToText(req.ShortDescriptionStr || '');
    const hostedUrl = `https://${host}/hcmUI/CandidateExperience/en/sites/${encodeURIComponent(siteNumber || 'CX_1')}/job/${encodeURIComponent(id)}`;

    results.push({
      source: 'oraclehcm',
      externalId: id,
      boardSlug: board.slug,
      company: board.company,
      title,
      location,
      country: meta.country,
      city: meta.city,
      isRemote: meta.isRemote,
      descriptionHtml: req.ShortDescriptionStr || `<p>${title} at ${board.company} (${location}).</p>`,
      descriptionText: shortDesc || `${title} at ${board.company} (${location}).`,
      applyUrl: hostedUrl,
      hostedUrl,
      postedAt: req.PostedDate || null,
      lastSeenAt: nowIso,
      status: 'active',
      salaryMinInrLpa: null,
      salaryMaxInrLpa: null,
      salarySource: 'unknown',
      hiringContacts: [],
    });
  }

  return results;
}

/**
 * On-demand full JD hydrator for list-summary boards (SmartRecruiters, Workday, Oracle HCM).
 */
export async function fetchFullJobDescription(
  job: Pick<NormalizedAtsJob, 'source' | 'boardSlug' | 'externalId' | 'descriptionText' | 'descriptionHtml'>,
  timeoutMs = 10_000
): Promise<{ descriptionText: string; descriptionHtml: string }> {
  if ((job.descriptionText || '').length > 350) {
    return {
      descriptionText: job.descriptionText,
      descriptionHtml: job.descriptionHtml || '',
    };
  }

  try {
    if (job.source === 'smartrecruiters') {
      const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(job.boardSlug)}/postings/${encodeURIComponent(job.externalId)}`;
      const data = await fetchJsonWithRetry<{
        jobAd?: { sections?: Record<string, { title?: string; text?: string }> };
      }>(url, timeoutMs, 2);
      const sections = data?.jobAd?.sections || {};
      const parts = ['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation']
        .map((k) => {
          const s = sections[k];
          if (!s?.text) return '';
          return `${s.title ? `<h4>${s.title}</h4>` : ''}${s.text}`;
        })
        .filter(Boolean);
      if (parts.length) {
        const html = parts.join('\n');
        return { descriptionHtml: html, descriptionText: stripHtmlToText(html) };
      }
    } else if (job.source === 'workday') {
      const [host, tenant, site] = job.boardSlug.split('|').map((s) => s.trim());
      const url = `https://${host}/wday/cxs/${encodeURIComponent(tenant || '')}/${encodeURIComponent(site || '')}${job.externalId}`;
      const data = await fetchJsonWithRetry<{ jobPostingInfo?: { jobDescription?: string } }>(
        url,
        timeoutMs,
        2
      );
      const html = String(data?.jobPostingInfo?.jobDescription || '');
      if (html) {
        return { descriptionHtml: html, descriptionText: stripHtmlToText(html) };
      }
    } else if (job.source === 'oraclehcm') {
      const [host, siteNumber] = job.boardSlug.split('|').map((s) => s.trim());
      const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${encodeURIComponent(job.externalId)}%22,siteNumber=${encodeURIComponent(siteNumber || 'CX_1')}`;
      const data = await fetchJsonWithRetry<{
        items?: Array<{
          ExternalDescriptionStr?: string;
          ExternalResponsibilitiesStr?: string;
          ExternalQualificationsStr?: string;
        }>;
      }>(url, timeoutMs, 2);
      const item = data?.items?.[0];
      const parts = [
        item?.ExternalDescriptionStr || '',
        item?.ExternalResponsibilitiesStr ? `<h4>Responsibilities</h4>${item.ExternalResponsibilitiesStr}` : '',
        item?.ExternalQualificationsStr ? `<h4>Qualifications</h4>${item.ExternalQualificationsStr}` : '',
      ].filter(Boolean);
      if (parts.length) {
        const html = parts.join('\n');
        return { descriptionHtml: html, descriptionText: stripHtmlToText(html) };
      }
    }
  } catch {
    // keep existing summary text on network error
  }

  return {
    descriptionText: job.descriptionText || '',
    descriptionHtml: job.descriptionHtml || '',
  };
}

export function classifyDepartmentAndRole(
  title: string,
  deptHint?: string | null
): { department: string; roleCategory: string } {
  const t = `${title || ''} ${deptHint || ''}`.toLowerCase();

  // Order matters: match non-engineering domains (HR, Finance/R2R, BPO/Voice, Education,
  // Healthcare, Supply Chain/Logistics, Sales/Marketing) BEFORE falling back to Engineering
  // so roles like "Record To Report Team Lead", "Assistant Professor", "L1 Technical Voice
  // Process", and "Hiring For IT Recruiters" are never misclassified as Software & IT.
  let roleCategory = 'Operations & General Specialist';
  let department = 'General & Corporate';

  // 1. HR & Recruitment (includes plural "recruiters", staffing, HRBP, payroll/L&D;
  // deliberately excludes generic "Hiring For ..." prefixes so BPO/tech posts aren't misclassified)
  if (
    /\b(talent\s+acquisition|recruiter(?:s)?|recruiting|recruitment|talent\s+sourcing|sourcer(?:s)?|campus\s+hiring|hiring\s+(?:coordinator|specialist|manager|lead|partner)|staffing|headhunter)\b/.test(
      t
    )
  ) {
    roleCategory = 'Talent Acquisition / Recruiter';
    department = 'Human Resources & Recruitment';
  } else if (
    /\b(hr|hrbp|human\s+resource(?:s)?|people\s+ops|people\s+partner|people\s+operations|payroll|compensation\s+&\s+benefits|employee\s+relations|l&d|learning\s+&\s+development|workforce\s+management)\b/.test(
      t
    )
  ) {
    roleCategory = 'HR / People Operations / HRBP';
    department = 'Human Resources & Recruitment';
  }
  // 2. Education & Academia
  else if (
    /\b(professor|assistant\s+professor|associate\s+professor|lecturer|teacher|faculty|academic\s+(?:counselor|coordinator|advisor)|tutor|dean|school\s+principal|curriculum|subject\s+matter\s+expert)\b/.test(
      t
    )
  ) {
    roleCategory = 'Education / Faculty / Training';
    department = 'Education & Training';
  }
  // 3. Finance, Accounting, R2R / O2C / P2P, Audit, Tax & Banking
  else if (
    /\b(record\s+to\s+report|r2r|order\s+to\s+cash|o2c|procure\s+to\s+pay|p2p|accounts?\s+payable|accounts?\s+receivable|general\s+ledger|fp&a|reconciliation|finance|financial|accountant(?:s)?|accounting|chartered\s+accountant|audit(?:or)?|tax(?:ation)?|treasury|billing|bookkeep(?:er|ing)|costing|underwrit(?:er|ing)|credit\s+analyst|investment\s+banking|fund\s+accounting)\b/.test(
      t
    )
  ) {
    roleCategory = 'Finance / Accounting / R2R';
    department = 'Finance & Accounting';
  }
  // 4. BPO, Voice / Non-Voice Process & Customer Support
  else if (
    /\b(voice\s+process|non[\s-]?voice|bpo|kpo|call\s+center|call\s+centre|contact\s+center|customer\s+care|customer\s+service|customer\s+support|chat\s+process|email\s+support|telecaller|tele[\s-]?sales|process\s+associate|back\s+office|data\s+entry|l1\s+technical|l1\s+support|l2\s+support|service\s+desk|help\s+desk|technical\s+support)\b/.test(
      t
    )
  ) {
    roleCategory = 'BPO / Voice / Customer Support';
    department = 'BPO & Customer Support';
  }
  // 5. Healthcare, Pharma & Clinical
  else if (
    /\b(nurse|nursing|doctor|physician|pharmacist|clinical\s+(?:research|data|trial)|medical\s+(?:coder|coding|writer|officer|representative)|biotech|lab\s+technician|healthcare|pharmacovigilance)\b/.test(
      t
    )
  ) {
    roleCategory = 'Healthcare / Clinical / Pharma';
    department = 'Healthcare & Life Sciences';
  }
  // 6. Legal, Compliance & Marketing
  else if (
    /\b(legal|counsel|advocate|attorney|company\s+secretary|paralegal|compliance|marketing|digital\s+marketing|seo|sem|social\s+media|content\s+writer|copywriter|brand\s+manager|communications|public\s+relations)\b/.test(
      t
    )
  ) {
    roleCategory = 'Marketing / Legal / Compliance';
    department = 'Marketing, Legal & Compliance';
  }
  // 7. Sales, Business Development & Customer Success
  else if (
    /\b(sales|account\s+executive|account\s+manager|business\s+development|bdr|sdr|pre[\s-]?sales|solutions\s+consultant|customer\s+success|partnerships|inside\s+sales|field\s+sales|territory\s+manager)\b/.test(
      t
    )
  ) {
    roleCategory = 'Sales / Pre-Sales / Customer Success';
    department = 'Sales, Pre-Sales & Solutions';
  }
  // 8. Supply Chain, Logistics & Procurement
  else if (
    /\b(supply\s+chain|logistics|procurement|purchasing|buyer|warehouse|inventory|shipping|freight|fleet|dispatch|vendor\s+management|import|export)\b/.test(
      t
    )
  ) {
    roleCategory = 'Supply Chain / Logistics / Procurement';
    department = 'Supply Chain & Operations';
  }
  // 9. Delivery, Program & Project Management
  else if (
    /\b(delivery\s+manager|service\s+delivery|program\s+manager|project\s+manager|scrum\s+master|agile\s+coach|pmo|release\s+manager)\b/.test(
      t
    )
  ) {
    roleCategory = 'Delivery / Program / Project Manager';
    department = 'Delivery & Program Management';
  }
  // 10. Data, AI, ML & Analytics
  else if (
    /\b(data\s+scientist|data\s+engineer|data\s+analyst|machine\s+learning|ml\s+engineer|ai\s+engineer|llm|genai|analytics|bi\s+developer|business\s+intelligence|power\s+bi|tableau|etl)\b/.test(
      t
    )
  ) {
    roleCategory = 'Data / AI / ML / Analytics';
    department = 'Data, AI & Analytics';
  }
  // 11. Cloud, DevOps, SRE & Security
  else if (
    /\b(devops|sre|site\s+reliability|cloud\s+engineer|platform\s+engineer|infrastructure|kubernetes|aws|azure|gcp|security|cyber|infosec|soc|iam)\b/.test(
      t
    )
  ) {
    roleCategory = 'Cloud / DevOps / SRE / Security';
    department = 'Cloud, DevOps & Security';
  }
  // 12. QA, SDET & Testing
  else if (/\b(qa|quality\s+assurance|sdet|test\s+engineer|automation\s+test|manual\s+test|tester)\b/.test(t)) {
    roleCategory = 'QA / SDET / Testing';
    department = 'QA & Testing';
  }
  // 13. Product & UX Design
  else if (/\b(product\s+manager|product\s+owner|ux|ui\/ux|product\s+design|graphic\s+design|designer)\b/.test(t)) {
    roleCategory = 'Product Manager / UX Design';
    department = 'Product & Design';
  }
  // 14. Engineering & Software (explicit matches only)
  else if (
    /\b(architect|principal\s+engineer|distinguished|staff\s+engineer|tech\s+lead|engineering\s+manager|vp\s+engineering|director.*engineering|cto)\b/.test(
      t
    )
  ) {
    roleCategory = 'Architect / Tech Lead / Eng Manager';
    department = 'Engineering & Software';
  } else if (
    /\b(frontend|front[\s-]?end|react|angular|vue|ui\s+developer|mobile|ios|android|flutter|react\s+native)\b/.test(t)
  ) {
    roleCategory = 'Frontend / UI / Mobile';
    department = 'Engineering & Software';
  } else if (
    /\b(backend|back[\s-]?end|java|spring|golang|rust|node\.?js|python\s+dev|\.net|c#|ruby|php|api\s+engineer)\b/.test(
      t
    )
  ) {
    roleCategory = 'Backend Engineer';
    department = 'Engineering & Software';
  } else if (
    /\b(full[\s-]?stack|software\s+engineer|software\s+developer|sde|developer|programmer|embedded|firmware|application\s+engineer)\b/.test(
      t
    )
  ) {
    roleCategory = 'Software / Full-Stack Engineer';
    department = 'Engineering & Software';
  }
  // 15. IT Systems, ERP & Operations
  else if (
    /\b(it\s+ops|system\s+admin|network\s+engineer|database\s+admin|dba|erp|sap|salesforce\s+admin|operations|admin(?:istration)?|facilities)\b/.test(
      t
    )
  ) {
    roleCategory = 'IT Systems & Operations';
    department = 'IT Support & Operations';
  }
  // 16. Consulting & Business Analysis
  else if (/\b(business\s+analyst|consultant|advisory|functional\s+consultant)\b/.test(t)) {
    roleCategory = 'Business Analyst / Consulting';
    department = 'Consulting & Advisory';
  }
  // 17. Campus, Interns & Freshers (checked after domain-specific roles)
  else if (/\b(intern|internship|fresher|trainee|graduate|entry[\s-]?level|apprentice)\b/.test(t)) {
    roleCategory = 'Fresher / Intern / Trainee';
    department = 'Campus, Interns & Freshers';
  }

  return { department, roleCategory };
}

export interface LiveSearchOptions {
  keyword: string;
  location?: string;
  country?: string;
  industry?: string;
  department?: string;
  datePosted?: 'all' | 'today' | 'week' | 'month';
  timeoutMs?: number;
}

export interface LiveSearchResult {
  jobs: NormalizedAtsJob[];
  providersUsed: string[];
}

function inferIndustryFromJob(company: string, title: string, desc: string, requested?: string): string {
  if (requested && requested.trim()) return requested.trim();
  const hay = `${company} ${title} ${desc.slice(0, 600)}`.toLowerCase();
  if (/\b(tcs|tata consultancy|infosys|wipro|hcl|cognizant|accenture|capgemini|tech mahindra|ltimindtree|lti|mphasis|hexaware|virtusa|persistent|coforge|deloitte|pwc|ey|kpmg|epam|nagarro|sutherland|genpact|wns|consulting|it services)\b/.test(hay)) {
    return 'IT Services & Consulting';
  }
  if (/\b(bank|fintech|payment|insurance|capital|wealth|credit|jpmorgan|goldman|morgan stanley|citi|barclays|hsbc|visa|mastercard|razorpay|paytm|phonepe)\b/.test(hay)) {
    return 'FinTech & Banking';
  }
  if (/\b(pharma|healthcare|hospital|biotech|clinical|medical|life sciences|abbvie|eurofins|pfizer|novartis)\b/.test(hay)) {
    return 'Healthcare & Life Sciences';
  }
  if (/\b(ecommerce|e-commerce|retail|grocery|delivery|swiggy|zomato|flipkart|amazon|meesho|walmart|myntra)\b/.test(hay)) {
    return 'E-Commerce & Consumer';
  }
  if (/\b(ai|machine learning|llm|genai|data science|analytics|databricks|openai)\b/.test(hay)) {
    return 'AI & Data';
  }
  return 'Mid-Market & Startups';
}

function cleanSearchPhrase(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const map: Record<string, string> = {
    'Human Resources & Recruitment': 'HR Talent Acquisition',
    'IT Services & Consulting': 'IT Services',
    'Product & Cloud SaaS': 'Software Cloud',
    'FinTech & Banking': 'FinTech Banking',
    'AI & Data': 'AI Data',
    'E-Commerce & Consumer': 'Ecommerce',
    'Healthcare & Life Sciences': 'Healthcare Pharma',
    'Enterprise GCC': 'Enterprise',
    'Mid-Market & Startups': 'Startup',
    'Engineering & Software': 'Software Engineer',
    'Delivery & Program Management': 'Delivery Manager',
    'Data, AI & Analytics': 'Data Engineer Analytics',
    'Cloud, DevOps & Security': 'DevOps Cloud Security',
    'QA & Testing': 'QA Automation Testing',
    'Product & Design': 'Product Manager',
    'Sales, Pre-Sales & Solutions': 'Sales Pre-Sales',
    'IT Support & Operations': 'IT Support Operations',
    'Consulting & Advisory': 'Business Analyst Consultant',
    'Finance, Legal & Marketing': 'Finance Marketing',
    'Campus, Interns & Freshers': 'Fresher Intern',
  };
  return map[s] || s.replace(/[&/]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Real-time live keyword search across free public direct career boards
 * (SmartRecruiters, Oracle Cloud HCM, Workday, Remotive — zero paid API keys).
 */
export async function searchLiveJobsByKeyword(
  input: string | LiveSearchOptions,
  timeoutMsArg = 10_000
): Promise<LiveSearchResult> {
  const opts: LiveSearchOptions =
    typeof input === 'string' ? { keyword: input, timeoutMs: timeoutMsArg } : input;
  const q = cleanSearchPhrase(opts.keyword || '');
  if (!q) return { jobs: [], providersUsed: [] };

  const timeoutMs = opts.timeoutMs ?? timeoutMsArg;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const activeBoards = getActiveAtsBoards(ATS_BOARDS);
  const providersUsed: string[] = ['Direct Career Boards'];

  const tasks: Array<Promise<NormalizedAtsJob[]>> = [];

  // 1. SmartRecruiters live `?q=` search across all IT Consulting & GCC boards
  for (const board of activeBoards.filter((b) => b.ats === 'smartrecruiters')) {
    tasks.push(
      (async () => {
        try {
          const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board.slug)}/postings?q=${encodeURIComponent(q)}&limit=40`;
          const payload = await fetchJsonWithRetry<{ content?: SmartRecruitersPostingRaw[] }>(url, timeoutMs, 1);
          const base = normalizeSmartRecruitersJobs(board, Array.isArray(payload?.content) ? payload.content : [], nowIso);
          return base.map((item) => {
            const ageDays = computeAgeDays(item.postedAt, nowIso, nowMs);
            const { department, roleCategory } = classifyDepartmentAndRole(item.title);
            return {
              ...item,
              industry: board.industry || 'IT Services & Consulting',
              companyTier: board.tier || 'Tier-2 (Growth / GCC)',
              department,
              roleCategory,
              firstSeenAt: nowIso,
              ageDays,
              isStaleGhostRisk: ageDays > DEFAULT_STALE_GHOST_DAYS,
              status: 'active' as const,
            };
          });
        } catch {
          return [];
        }
      })()
    );
  }

  // 2. Oracle Cloud HCM live `keyword=` search (JPMorgan, Oracle, HCLTech)
  for (const board of activeBoards.filter((b) => b.ats === 'oraclehcm')) {
    tasks.push(
      (async () => {
        try {
          const [host, siteNumber] = board.slug.split('|').map((s) => s.trim());
          const url = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=${encodeURIComponent(siteNumber || 'CX_1')},keyword=%22${encodeURIComponent(q)}%22,limit=25,offset=0`;
          const payload = await fetchJsonWithRetry<{ items?: Array<{ requisitionList?: OracleHcmJobRaw[] }> }>(url, timeoutMs, 1);
          const reqs = payload?.items?.[0]?.requisitionList || [];
          const base = normalizeOracleHcmJobs(board, reqs, nowIso);
          return base.map((item) => {
            const ageDays = computeAgeDays(item.postedAt, nowIso, nowMs);
            const { department, roleCategory } = classifyDepartmentAndRole(item.title);
            return {
              ...item,
              industry: board.industry || 'Enterprise GCC',
              companyTier: board.tier || 'Tier-1 (Enterprise / Big Tech)',
              department,
              roleCategory,
              firstSeenAt: nowIso,
              ageDays,
              isStaleGhostRisk: ageDays > DEFAULT_STALE_GHOST_DAYS,
              status: 'active' as const,
            };
          });
        } catch {
          return [];
        }
      })()
    );
  }

  // 3. Workday live `searchText` search (Salesforce)
  for (const board of activeBoards.filter((b) => b.ats === 'workday')) {
    tasks.push(
      (async () => {
        try {
          const [host, tenant, site] = board.slug.split('|').map((s) => s.trim());
          const url = `https://${host}/wday/cxs/${encodeURIComponent(tenant || '')}/${encodeURIComponent(site || '')}/jobs`;
          const payload = await fetchJsonPostWithRetry<{ jobPostings?: WorkdayJobRaw[] }>(
            url,
            { appliedFacets: {}, limit: 20, offset: 0, searchText: q },
            timeoutMs,
            1
          );
          const base = normalizeWorkdayJobs(board, Array.isArray(payload?.jobPostings) ? payload.jobPostings : [], nowIso);
          return base.map((item) => {
            const ageDays = computeAgeDays(item.postedAt, nowIso, nowMs);
            const { department, roleCategory } = classifyDepartmentAndRole(item.title);
            return {
              ...item,
              industry: board.industry || 'Product & Cloud SaaS',
              companyTier: board.tier || 'Tier-1 (Enterprise / Big Tech)',
              department,
              roleCategory,
              firstSeenAt: nowIso,
              ageDays,
              isStaleGhostRisk: ageDays > DEFAULT_STALE_GHOST_DAYS,
              status: 'active' as const,
            };
          });
        } catch {
          return [];
        }
      })()
    );
  }

  // 4. Remotive live keyword search (Tier-3/4/5 SMB & Startups)
  tasks.push(
    (async () => {
      try {
        const data = await fetchJsonWithRetry<{
          jobs?: Array<{
            id?: number | string;
            url?: string;
            title?: string;
            company_name?: string;
            candidate_required_location?: string;
            description?: string;
            publication_date?: string;
            salary?: string;
          }>;
        }>(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}&limit=40`, timeoutMs, 1);
        const list = Array.isArray(data?.jobs) ? data.jobs : [];
        return list.map((item) => {
          const location = String(item.candidate_required_location || 'Worldwide Remote').trim();
          const meta = parseLocationMeta(location, null, true);
          const html = String(item.description || '');
          const text = stripHtmlToText(html);
          const ageDays = computeAgeDays(item.publication_date || null, nowIso, nowMs);
          const { department, roleCategory } = classifyDepartmentAndRole(item.title || '');
          const salary = normalizeIndiaCtc(`${item.salary || ''} ${item.title || ''} ${text}`);
          return {
            source: 'aggregator' as const,
            externalId: `remotive:${item.id || Math.random().toString(36).slice(2)}`,
            boardSlug: 'remotive',
            company: String(item.company_name || 'Startup Employer').trim(),
            title: String(item.title || 'Open Role').trim(),
            location,
            country: meta.country,
            city: meta.city,
            isRemote: true,
            industry: 'Mid-Market & Startups',
            companyTier: 'Tier-3 / SMB & Startups',
            department,
            roleCategory,
            descriptionHtml: html,
            descriptionText: text,
            applyUrl: String(item.url || ''),
            hostedUrl: String(item.url || ''),
            postedAt: item.publication_date || null,
            firstSeenAt: nowIso,
            lastSeenAt: nowIso,
            status: 'active' as const,
            ageDays,
            isStaleGhostRisk: ageDays > DEFAULT_STALE_GHOST_DAYS,
            salaryMinInrLpa: salary.salaryMinInrLpa,
            salaryMaxInrLpa: salary.salaryMaxInrLpa,
            salarySource: salary.salarySource,
            hiringContacts: [],
          };
        });
      } catch {
        return [];
      }
    })()
  );

  const chunks = await Promise.all(tasks);
  const dedup = new Map<string, NormalizedAtsJob>();
  for (const job of chunks.flat()) {
    const ageHours =
      typeof job.ageHours === 'number'
        ? job.ageHours
        : computeAgeHours(job.publishedAt || job.postedAt, job.updatedAt, job.firstSeenAt, nowMs);
    const applicantWindow = computeApplicantWindow(ageHours);
    const dedupeKey = buildJobDedupeKey(job.company, job.title, job.location);
    const enriched: NormalizedAtsJob = {
      ...job,
      id: job.id || `${job.source}:${job.externalId}`,
      ats: job.ats || job.source,
      description: job.description || job.descriptionText,
      publishedAt: job.publishedAt || job.postedAt || job.firstSeenAt,
      updatedAt: job.updatedAt || job.lastSeenAt,
      ageHours,
      ageDays: Math.floor(ageHours / 24),
      applicantWindow,
      isStaleGhostRisk: applicantWindow === 'STALE',
      dedupeKey,
    };
    const existing = dedup.get(dedupeKey);
    dedup.set(dedupeKey, existing ? mergeDuplicateJob(existing, enriched) : enriched);
  }
  return {
    jobs: Array.from(dedup.values()).sort((a, b) => (a.ageHours ?? a.ageDays * 24) - (b.ageHours ?? b.ageDays * 24)),
    providersUsed,
  };
}

/**
 * Dedupe merge invariant:
 * - Always preserve a direct employer/ATS applyUrl over an aggregator URL
 *   (LinkedIn, Indeed, Glassdoor, Naukri, etc.) so candidates land directly
 *   on the company's ATS without third-party redirects.
 * - Fill empty description or salaryText when the incoming record is richer.
 * - Never reset an older genuine publishedAt timestamp during re-syncs so
 *   Early Applicant vs STALE classification stays accurate.
 */
export function mergeDuplicateJob(
  existing: NormalizedAtsJob,
  incoming: NormalizedAtsJob
): NormalizedAtsJob {
  const existingApply = sanitizeHttpUrl(existing.applyUrl) || '';
  const incomingApply = sanitizeHttpUrl(incoming.applyUrl) || '';
  const existingDirect = sanitizeHttpUrl(existing.directApplyUrl) || (!isAggregatorUrl(existingApply) ? existingApply : null);
  const incomingDirect = sanitizeHttpUrl(incoming.directApplyUrl) || (!isAggregatorUrl(incomingApply) ? incomingApply : null);

  const chosenDirect = existingDirect || incomingDirect || null;
  const chosenApply =
    chosenDirect ||
    (!isAggregatorUrl(existingApply) && existingApply) ||
    (!isAggregatorUrl(incomingApply) && incomingApply) ||
    existingApply ||
    incomingApply;

  const existingDescLen = (existing.descriptionText || '').trim().length;
  const incomingDescLen = (incoming.descriptionText || '').trim().length;
  const useIncomingDesc = existingDescLen < 80 && incomingDescLen > existingDescLen;

  // Keep the older genuine publishedAt so re-ingestion never artificially resets age to 0h
  const exPubMs = Date.parse(existing.publishedAt || existing.postedAt || '');
  const inPubMs = Date.parse(incoming.publishedAt || incoming.postedAt || '');
  let publishedAt = existing.publishedAt || existing.postedAt || incoming.publishedAt || incoming.postedAt || existing.firstSeenAt;
  if (Number.isFinite(exPubMs) && Number.isFinite(inPubMs)) {
    publishedAt = exPubMs <= inPubMs ? (existing.publishedAt || existing.postedAt)! : (incoming.publishedAt || incoming.postedAt)!;
  } else if (!Number.isFinite(exPubMs) && Number.isFinite(inPubMs)) {
    publishedAt = (incoming.publishedAt || incoming.postedAt)!;
  }

  const nowMs = Date.now();
  const updatedAt = incoming.updatedAt || new Date(nowMs).toISOString();
  const ageHours = computeAgeHours(publishedAt, updatedAt, existing.firstSeenAt, nowMs);
  const applicantWindow = computeApplicantWindow(ageHours);

  return {
    ...existing,
    applyUrl: chosenApply,
    directApplyUrl: chosenDirect,
    hostedUrl: chosenApply || existing.hostedUrl || incoming.hostedUrl,
    description: useIncomingDesc ? incoming.descriptionText : (existing.description || existing.descriptionText),
    descriptionText: useIncomingDesc ? incoming.descriptionText : existing.descriptionText,
    descriptionHtml: useIncomingDesc ? incoming.descriptionHtml : existing.descriptionHtml,
    salaryText: existing.salaryText || incoming.salaryText || null,
    salaryMinInrLpa: existing.salaryMinInrLpa ?? incoming.salaryMinInrLpa,
    salaryMaxInrLpa: existing.salaryMaxInrLpa ?? incoming.salaryMaxInrLpa,
    salarySource: existing.salarySource !== 'unknown' ? existing.salarySource : incoming.salarySource,
    publishedAt,
    postedAt: publishedAt,
    updatedAt,
    lastSeenAt: incoming.lastSeenAt || updatedAt,
    ageHours,
    ageDays: Math.floor(ageHours / 24),
    applicantWindow,
    isStaleGhostRisk: applicantWindow === 'STALE',
  };
}

/**
 * Lazy JD detail hydrator for BambooHR and Rippling (whose list endpoints omit
 * full descriptions so the 60-board periodic cron stays fast and avoids 429s).
 * Validates slug/jobId/uuid against strict regex + explicit host allowlist before
 * any outbound request (SSRF defense).
 */
export async function hydrateLazyAtsJobDetail(
  job: NormalizedAtsJob,
  timeoutMs = 8_000
): Promise<{
  hydrated: boolean;
  job: NormalizedAtsJob;
  warning?: string;
}> {
  const existingText = (job.descriptionText || '').trim();
  const needsLiveFetch =
    job.source === 'bamboohr' ||
    job.source === 'rippling' ||
    job.source === 'workday' ||
    job.source === 'oraclehcm' ||
    job.source === 'smartrecruiters';
  if (existingText.length > 450 || (!needsLiveFetch && existingText.length > 250)) {
    return { hydrated: false, job };
  }

  if (job.source === 'bamboohr' || job.source === 'rippling') {
    if (!isSafeIdentifier(job.boardSlug) || !isSafeIdentifier(job.externalId)) {
      throw new Error('INVALID_IDENTIFIER');
    }

    const detailUrl =
      job.source === 'bamboohr'
        ? `https://${job.boardSlug}.bamboohr.com/careers/${job.externalId}/detail`
        : `https://api.rippling.com/platform/api/ats/v1/board/${job.boardSlug}/jobs/${job.externalId}`;

    if (!isAllowedLazyDetailUrl(detailUrl, job.source)) {
      throw new Error('DISALLOWED_DETAIL_HOST');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // Disable automatic redirect following to prevent SSRF redirect pivots
      const res = await fetch(detailUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AutoShortlist-ATS-Detail/2.0',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        return { hydrated: false, job, warning: `Upstream returned HTTP ${res.status}` };
      }

      const data = (await res.json()) as Record<string, any>;
      let rawHtml = '';
      let fetchedPublishedAt: string | null = null;

      if (job.source === 'bamboohr') {
        const result = data?.result?.jobOpening || data?.result || data;
        rawHtml = String(result?.description || '');
        fetchedPublishedAt = result?.datePosted || result?.createdDate || null;
      } else {
        rawHtml = String(data?.description?.company || '') + '\n' + String(data?.description?.role || data?.description || '');
        fetchedPublishedAt = data?.createdAt || data?.publishedAt || null;
      }

      const cleanText = sanitizeHtmlToPlainText(rawHtml, FIELD_LIMITS.description);
      const cleanHtml = sanitizeAllowlistedHtml(rawHtml, FIELD_LIMITS.description);
      if (!cleanText) {
        return { hydrated: false, job, warning: 'Upstream detail response contained empty description' };
      }

      const nowMs = Date.now();
      const publishedAt =
        fetchedPublishedAt && Number.isFinite(Date.parse(fetchedPublishedAt))
          ? new Date(fetchedPublishedAt).toISOString()
          : job.publishedAt || job.postedAt || job.firstSeenAt;
      const ageHours = computeAgeHours(publishedAt, job.updatedAt, job.firstSeenAt, nowMs);
      const applicantWindow = computeApplicantWindow(ageHours);

      const updated: NormalizedAtsJob = {
        ...job,
        description: cleanText,
        descriptionText: cleanText,
        descriptionHtml: cleanHtml,
        publishedAt,
        postedAt: publishedAt,
        ageHours,
        ageDays: Math.floor(ageHours / 24),
        applicantWindow,
        isStaleGhostRisk: applicantWindow === 'STALE',
      };
      return { hydrated: true, job: updated };
    } catch (err) {
      return {
        hydrated: false,
        job,
        warning: err instanceof Error ? err.message : 'Detail fetch failed',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // Fallback for SmartRecruiters / Workday / Oracle HCM
  const fallback = await fetchFullJobDescription(job, timeoutMs);
  const cleanText = sanitizeHtmlToPlainText(fallback.descriptionHtml || fallback.descriptionText, FIELD_LIMITS.description);
  const cleanHtml = sanitizeAllowlistedHtml(fallback.descriptionHtml || fallback.descriptionText, FIELD_LIMITS.description);
  if (cleanText.length > existingText.length) {
    return {
      hydrated: true,
      job: {
        ...job,
        description: cleanText,
        descriptionText: cleanText,
        descriptionHtml: cleanHtml,
      },
    };
  }
  return { hydrated: false, job };
}

/**
 * Normalizes and sanitizes a raw job pushed by JobSpy or an external ingest worker.
 * Security invariant: strips null bytes/control chars, rejects unsafe URL schemes,
 * and enforces strict field length caps via jobSanitizer.
 */
export function normalizeExternalIngestedJob(raw: Record<string, unknown>): NormalizedAtsJob | null {
  const title = sanitizeText(raw.title, FIELD_LIMITS.title);
  const company = sanitizeText(raw.company || raw.company_name, FIELD_LIMITS.company);
  if (!title || !company) return null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const rawSite = sanitizeText(raw.site || raw.source || raw.ats || 'jobspy', 40).toLowerCase();
  const source = (rawSite || 'jobspy') as AtsProvider;
  const location = sanitizeText(
    raw.location || (raw.isRemote || raw.is_remote ? 'Remote' : 'India'),
    FIELD_LIMITS.location
  );
  const meta = parseLocationMeta(
    location,
    raw.country ? sanitizeText(raw.country, FIELD_LIMITS.country) : null,
    Boolean(raw.isRemote || raw.is_remote)
  );
  const rawDesc = String(raw.description || raw.descriptionText || raw.description_text || '');
  const text = sanitizeHtmlToPlainText(rawDesc, FIELD_LIMITS.description);
  const html = sanitizeAllowlistedHtml(rawDesc, FIELD_LIMITS.description);
  const publishedRaw = raw.publishedAt || raw.postedAt || raw.date_posted || null;
  const publishedIso =
    publishedRaw && Number.isFinite(Date.parse(String(publishedRaw)))
      ? new Date(String(publishedRaw)).toISOString()
      : nowIso;
  const updatedIso =
    raw.updatedAt && Number.isFinite(Date.parse(String(raw.updatedAt)))
      ? new Date(String(raw.updatedAt)).toISOString()
      : publishedIso;
  const ageHours = computeAgeHours(publishedIso, updatedIso, nowIso, nowMs);
  const applicantWindow = computeApplicantWindow(ageHours);
  const rawDept = raw.department ? sanitizeText(raw.department, FIELD_LIMITS.department) : '';
  const classified = classifyDepartmentAndRole(title, rawDept || null);
  const salaryText = raw.salaryText ? sanitizeText(raw.salaryText, FIELD_LIMITS.salaryText) : null;
  const salary = normalizeIndiaCtc(`${salaryText || ''} ${title} ${text}`);

  const safeDirect = sanitizeHttpUrl(raw.directApplyUrl || raw.job_url_direct);
  const safeApply = sanitizeHttpUrl(raw.applyUrl || raw.job_url || raw.url) || safeDirect || '';
  const externalId = sanitizeText(
    raw.externalId || raw.id || safeApply || `${company}-${title}-${location}`,
    140
  );
  const dedupeKey = buildJobDedupeKey(company, title, location);

  return {
    id: `${source}:${externalId}`,
    source,
    ats: source,
    externalId,
    boardSlug: sanitizeText(raw.boardSlug || source, 80) || source,
    company,
    title,
    industry: sanitizeText(raw.industry, FIELD_LIMITS.industry) || inferIndustryFromJob(company, title, text),
    companyTier: sanitizeText(raw.companyTier, 60) || 'Tier-3 / SMB & Startups',
    department: rawDept || classified.department,
    roleCategory: classified.roleCategory,
    location,
    country: sanitizeText(raw.country, FIELD_LIMITS.country) || meta.country,
    city: sanitizeText(raw.city, FIELD_LIMITS.city) || meta.city,
    isRemote: Boolean(raw.isRemote || raw.is_remote || meta.isRemote),
    salaryText: salaryText || salary.rawMatched || null,
    description: text,
    descriptionText: text,
    descriptionHtml: html,
    applyUrl: safeDirect || safeApply,
    directApplyUrl: safeDirect,
    hostedUrl: safeApply || safeDirect || '',
    publishedAt: publishedIso,
    updatedAt: updatedIso,
    postedAt: publishedIso,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    status: 'active',
    isClosed: false,
    ageHours,
    ageDays: Math.floor(ageHours / 24),
    applicantWindow,
    isStaleGhostRisk: applicantWindow === 'STALE',
    dedupeKey,
    salaryMinInrLpa: salary.salaryMinInrLpa,
    salaryMaxInrLpa: salary.salaryMaxInrLpa,
    salarySource: salary.salarySource,
    hiringContacts: [],
  };
}

async function fetchAggregatorJobs(
  board: AtsBoardConfig,
  nowIso: string,
  timeoutMs: number,
  maxRetries: number
): Promise<{
  fetchedTotal: number;
  jobs: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>>;
}> {
  const results: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];
  let fetchedTotal = 0;

  if (board.slug === 'arbeitnow') {
    const data = await fetchJsonWithRetry<{
      data?: Array<{
        slug?: string;
        company_name?: string;
        title?: string;
        description?: string;
        remote?: boolean;
        url?: string;
        location?: string;
        created_at?: number;
      }>;
    }>('https://www.arbeitnow.com/api/job-board-api', timeoutMs, maxRetries);
    const list = Array.isArray(data?.data) ? data.data : [];
    fetchedTotal = list.length;
    for (const item of list.slice(0, 120)) {
      const location = String(item.location || (item.remote ? 'Remote' : 'Europe')).trim();
      const meta = parseLocationMeta(location, null, Boolean(item.remote));
      const html = String(item.description || '');
      const text = stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${item.title || ''} ${text}`);
      results.push({
        source: 'aggregator',
        externalId: `arbeitnow:${item.slug || Math.random().toString(36).slice(2)}`,
        boardSlug: 'arbeitnow',
        company: String(item.company_name || 'SMB Employer').trim(),
        title: String(item.title || 'Open Role').trim(),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(item.url || ''),
        hostedUrl: String(item.url || ''),
        postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : null,
        lastSeenAt: nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
  } else if (board.slug === 'jobicy') {
    const data = await fetchJsonWithRetry<{
      jobs?: Array<{
        id?: number | string;
        url?: string;
        jobTitle?: string;
        companyName?: string;
        jobGeo?: string;
        jobDescription?: string;
        jobExcerpt?: string;
        pubDate?: string;
      }>;
    }>('https://jobicy.com/api/v2/remote-jobs?count=50', timeoutMs, maxRetries);
    const list = Array.isArray(data?.jobs) ? data.jobs : [];
    fetchedTotal = list.length;
    for (const item of list) {
      const location = String(item.jobGeo || 'Worldwide Remote').trim();
      const meta = parseLocationMeta(location, null, true);
      const html = String(item.jobDescription || item.jobExcerpt || '');
      const text = stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${item.jobTitle || ''} ${text}`);
      results.push({
        source: 'aggregator',
        externalId: `jobicy:${item.id || Math.random().toString(36).slice(2)}`,
        boardSlug: 'jobicy',
        company: String(item.companyName || 'Remote Employer').trim(),
        title: decodeHtmlEntities(String(item.jobTitle || 'Open Role').trim()),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: true,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(item.url || ''),
        hostedUrl: String(item.url || ''),
        postedAt: item.pubDate || null,
        lastSeenAt: nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
  } else if (board.slug === 'remotive') {
    const data = await fetchJsonWithRetry<{
      jobs?: Array<{
        id?: number | string;
        url?: string;
        title?: string;
        company_name?: string;
        candidate_required_location?: string;
        description?: string;
        publication_date?: string;
        salary?: string;
      }>;
    }>('https://remotive.com/api/remote-jobs?limit=100', timeoutMs, maxRetries);
    const list = Array.isArray(data?.jobs) ? data.jobs : [];
    fetchedTotal = list.length;
    for (const item of list) {
      const location = String(item.candidate_required_location || 'Worldwide Remote').trim();
      const meta = parseLocationMeta(location, null, true);
      const html = String(item.description || '');
      const text = stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${item.salary || ''} ${item.title || ''} ${text}`);
      results.push({
        source: 'aggregator',
        externalId: `remotive:${item.id || Math.random().toString(36).slice(2)}`,
        boardSlug: 'remotive',
        company: String(item.company_name || 'Startup Employer').trim(),
        title: String(item.title || 'Open Role').trim(),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: true,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(item.url || ''),
        hostedUrl: String(item.url || ''),
        postedAt: item.publication_date || null,
        lastSeenAt: nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
  } else if (board.slug === 'himalayas') {
    const data = await fetchJsonWithRetry<{
      jobs?: Array<{
        guid?: string;
        title?: string;
        companyName?: string;
        locationRestrictions?: string[];
        description?: string;
        excerpt?: string;
        applicationLink?: string;
        pubDate?: number;
      }>;
    }>('https://himalayas.app/jobs/api?limit=50', timeoutMs, maxRetries);
    const list = Array.isArray(data?.jobs) ? data.jobs : [];
    fetchedTotal = list.length;
    for (const item of list) {
      const location = Array.isArray(item.locationRestrictions) && item.locationRestrictions.length
        ? item.locationRestrictions.join(', ')
        : 'Worldwide Remote';
      const meta = parseLocationMeta(location, null, true);
      const html = String(item.description || item.excerpt || '');
      const text = stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${item.title || ''} ${text}`);
      results.push({
        source: 'aggregator',
        externalId: `himalayas:${item.guid || Math.random().toString(36).slice(2)}`,
        boardSlug: 'himalayas',
        company: String(item.companyName || 'Startup Employer').trim(),
        title: String(item.title || 'Open Role').trim(),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: true,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(item.applicationLink || ''),
        hostedUrl: String(item.applicationLink || ''),
        postedAt: item.pubDate ? new Date(item.pubDate * 1000).toISOString() : null,
        lastSeenAt: nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
  } else if (board.slug === 'weworkremotely') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch('https://weworkremotely.com/remote-jobs.rss', {
        headers: { 'User-Agent': 'JobScoutBot/1.0 (+https://jobscout.ai)' },
        signal: controller.signal,
      });
      if (resp.ok) {
        const xml = await resp.text();
        const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
        fetchedTotal = itemMatches.length;
        const extractTag = (block: string, tag: string): string => {
          const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
          return (m?.[1] || '').replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1').trim();
        };
        for (const block of itemMatches) {
          const rawTitle = extractTag(block, 'title');
          const link = extractTag(block, 'link');
          const guid = extractTag(block, 'guid') || link;
          const pubDate = extractTag(block, 'pubDate');
          const region = extractTag(block, 'region') || 'Worldwide Remote';
          const descHtml = extractTag(block, 'description');
          if (!rawTitle || !link) continue;
          const colonIdx = rawTitle.indexOf(':');
          const company = colonIdx > 0 ? rawTitle.slice(0, colonIdx).trim() : 'WeWorkRemotely Employer';
          const title = colonIdx > 0 ? rawTitle.slice(colonIdx + 1).trim() : rawTitle;
          const meta = parseLocationMeta(region, null, true);
          const text = stripHtmlToText(descHtml);
          const salary = normalizeIndiaCtc(`${title} ${text}`);
          results.push({
            source: 'aggregator',
            externalId: `weworkremotely:${guid}`,
            boardSlug: 'weworkremotely',
            company,
            title,
            location: region,
            country: meta.country,
            city: meta.city,
            isRemote: true,
            descriptionHtml: descHtml,
            descriptionText: text,
            applyUrl: link,
            hostedUrl: link,
            postedAt: pubDate && !Number.isNaN(Date.parse(pubDate)) ? new Date(pubDate).toISOString() : null,
            lastSeenAt: nowIso,
            status: 'active',
            salaryMinInrLpa: salary.salaryMinInrLpa,
            salaryMaxInrLpa: salary.salaryMaxInrLpa,
            salarySource: salary.salarySource,
            hiringContacts: [],
          });
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } else if (board.slug === 'remoteok') {
    const data = await fetchJsonWithRetry<Array<{
      id?: string | number;
      slug?: string;
      company?: string;
      position?: string;
      location?: string;
      description?: string;
      url?: string;
      apply_url?: string;
      date?: string;
    }>>('https://remoteok.com/api', timeoutMs, maxRetries);
    const list = Array.isArray(data) ? data.filter((item) => item && item.position && item.company) : [];
    fetchedTotal = list.length;
    for (const item of list) {
      const location = String(item.location || 'Worldwide Remote').trim() || 'Worldwide Remote';
      const meta = parseLocationMeta(location, null, true);
      const html = String(item.description || '');
      const text = stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${item.position || ''} ${text}`);
      const jobUrl = String(item.apply_url || item.url || '');
      if (!jobUrl) continue;
      results.push({
        source: 'aggregator',
        externalId: `remoteok:${item.id || item.slug || Math.random().toString(36).slice(2)}`,
        boardSlug: 'remoteok',
        company: String(item.company || 'RemoteOK Startup').trim(),
        title: String(item.position || 'Open Role').trim(),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: true,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: jobUrl,
        hostedUrl: jobUrl,
        postedAt: item.date && !Number.isNaN(Date.parse(item.date)) ? new Date(item.date).toISOString() : null,
        lastSeenAt: nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
  }

  return { fetchedTotal, jobs: results };
}

async function loadPreviousBoardJobs(
  redis: Redis | null | undefined,
  board: AtsBoardConfig
): Promise<Map<string, NormalizedAtsJob>> {
  const map = new Map<string, NormalizedAtsJob>();
  if (!redis) return map;
  try {
    const raw = await redis.get(`${ATS_BOARD_REDIS_PREFIX}${board.ats}:${board.slug}`);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as NormalizedAtsJob[];
    for (const job of parsed) {
      map.set(`${job.source}:${job.externalId}`, job);
    }
  } catch {
    // ignore corrupt cache
  }
  return map;
}

async function saveBoardJobs(
  redis: Redis | null | undefined,
  board: AtsBoardConfig,
  jobs: NormalizedAtsJob[]
): Promise<void> {
  if (!redis) return;
  await redis.set(
    `${ATS_BOARD_REDIS_PREFIX}${board.ats}:${board.slug}`,
    JSON.stringify(jobs),
    'EX',
    60 * 60 * 24 * 14
  );
}

async function pollSingleBoard(
  board: AtsBoardConfig,
  opts: Required<Pick<AtsPollerOptions, 'timeoutMs' | 'maxRetries' | 'staleGhostDays'>> & {
    redis?: Redis | null;
  }
): Promise<{ summary: BoardPollSummary; jobs: NormalizedAtsJob[] }> {
  const startedMs = Date.now();
  const nowIso = new Date(startedMs).toISOString();
  const prevMap = await loadPreviousBoardJobs(opts.redis, board);

  const url =
    board.ats === 'greenhouse'
      ? `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}/jobs?content=true`
      : board.ats === 'ashby'
        ? `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}?includeCompensation=true`
        : board.ats === 'smartrecruiters'
          ? `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board.slug)}/postings?limit=100`
          : `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;

  try {
    let fetchedTotal = 0;
    let normalizedBase: Array<Omit<NormalizedAtsJob, 'firstSeenAt' | 'ageDays' | 'isStaleGhostRisk'>> = [];

    if (board.ats === 'greenhouse') {
      const payload = await fetchJsonWithRetry<{ jobs?: GreenhouseJobRaw[] }>(
        url,
        opts.timeoutMs,
        opts.maxRetries
      );
      const rawList = Array.isArray(payload?.jobs) ? payload.jobs : [];
      fetchedTotal = rawList.length;
      normalizedBase = normalizeGreenhouseJobs(board, rawList, nowIso);
    } else if (board.ats === 'ashby') {
      const payload = await fetchJsonWithRetry<{ jobs?: AshbyJobRaw[] }>(
        url,
        opts.timeoutMs,
        opts.maxRetries
      );
      const rawList = Array.isArray(payload?.jobs) ? payload.jobs : [];
      fetchedTotal = rawList.length;
      normalizedBase = normalizeAshbyJobs(board, rawList, nowIso);
    } else if (board.ats === 'smartrecruiters') {
      const collected: SmartRecruitersPostingRaw[] = [];
      const seenIds = new Set<string>();
      const maxPages = 10; // up to 1,000 roles per enterprise SmartRecruiters board
      for (let page = 0; page < maxPages; page++) {
        if (page > 0) await sleep(250);
        const srUrl = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board.slug)}/postings?limit=100&offset=${page * 100}`;
        const payload = await fetchJsonWithRetry<{ content?: SmartRecruitersPostingRaw[]; totalFound?: number }>(
          srUrl,
          opts.timeoutMs,
          opts.maxRetries
        );
        const batch = Array.isArray(payload?.content) ? payload.content : [];
        if (page === 0) fetchedTotal = Number(payload?.totalFound || batch.length);
        for (const item of batch) {
          const id = String(item.id || '').trim();
          if (id && !seenIds.has(id)) {
            seenIds.add(id);
            collected.push(item);
          }
        }
        if (batch.length < 100 || collected.length >= fetchedTotal) break;
      }
      normalizedBase = normalizeSmartRecruitersJobs(board, collected, nowIso);
    } else if (board.ats === 'workday') {
      const [host, tenant, site] = board.slug.split('|').map((s) => s.trim());
      const wdUrl = `https://${host}/wday/cxs/${encodeURIComponent(tenant || '')}/${encodeURIComponent(site || '')}/jobs`;
      const byPath = new Map<string, WorkdayJobRaw>();
      // Query global pages (up to 160 roles) plus India & Chennai targeted slices with 400ms pacing.
      const wdQueries: Array<{ searchText: string; offset: number }> = [
        { searchText: 'India', offset: 0 },
        { searchText: 'India', offset: 20 },
        { searchText: 'Chennai', offset: 0 },
        { searchText: '', offset: 0 },
        { searchText: '', offset: 20 },
        { searchText: '', offset: 40 },
        { searchText: '', offset: 60 },
        { searchText: '', offset: 80 },
        { searchText: '', offset: 100 },
        { searchText: '', offset: 120 },
      ];
      for (const q of wdQueries) {
        if (byPath.size > 0) await sleep(450);
        try {
          const payload = await fetchJsonPostWithRetry<{ total?: number; jobPostings?: WorkdayJobRaw[] }>(
            wdUrl,
            { appliedFacets: {}, limit: 20, offset: q.offset, searchText: q.searchText },
            opts.timeoutMs,
            opts.maxRetries
          );
          if (q.searchText === '' && q.offset === 0) fetchedTotal = Number(payload?.total || fetchedTotal);
          else if (!fetchedTotal) fetchedTotal = Number(payload?.total || 0);
          const page = Array.isArray(payload?.jobPostings) ? payload.jobPostings : [];
          for (const item of page) {
            const k = String(item.externalPath || item.bulletFields?.[0] || item.title || '').trim();
            if (k && !byPath.has(k)) byPath.set(k, item);
          }
        } catch (err) {
          // If the very first request fails and we have 0 results, propagate; otherwise keep collected slices.
          if (byPath.size === 0 && q === wdQueries[wdQueries.length - 1]) throw err;
        }
      }
      if (byPath.size === 0) throw new Error('HTTP 429 Too Many Requests');
      normalizedBase = normalizeWorkdayJobs(board, Array.from(byPath.values()), nowIso);
    } else if (board.ats === 'oraclehcm') {
      const [host, siteNumber] = board.slug.split('|').map((s) => s.trim());
      const byId = new Map<string, OracleHcmJobRaw>();
      const ohQueries: Array<{ keyword?: string; offset: number }> = [
        { keyword: 'India', offset: 0 },
        { keyword: 'Chennai', offset: 0 },
        { offset: 0 },
        { offset: 25 },
      ];
      for (const q of ohQueries) {
        const kwPart = q.keyword ? `,keyword=${encodeURIComponent(q.keyword)}` : '';
        const ohUrl = `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=${encodeURIComponent(siteNumber || 'CX_1')},limit=25,offset=${q.offset}${kwPart}`;
        const payload = await fetchJsonWithRetry<{
          items?: Array<{ TotalJobsCount?: number; requisitionList?: OracleHcmJobRaw[] }>;
        }>(ohUrl, opts.timeoutMs, opts.maxRetries);
        const first = payload?.items?.[0];
        if (!q.keyword && q.offset === 0) fetchedTotal = Number(first?.TotalJobsCount || fetchedTotal);
        else if (!fetchedTotal) fetchedTotal = Number(first?.TotalJobsCount || 0);
        const page = Array.isArray(first?.requisitionList) ? first.requisitionList : [];
        for (const req of page) {
          const id = String(req.Id || '').trim();
          if (id && !byId.has(id)) byId.set(id, req);
        }
      }
      normalizedBase = normalizeOracleHcmJobs(board, Array.from(byId.values()), nowIso);
    } else if (board.ats === 'aggregator') {
      const agg = await fetchAggregatorJobs(board, nowIso, opts.timeoutMs, opts.maxRetries);
      fetchedTotal = agg.fetchedTotal;
      normalizedBase = agg.jobs;
    } else if (
      board.ats === 'workable' ||
      board.ats === 'recruitee' ||
      board.ats === 'personio' ||
      board.ats === 'teamtailor' ||
      board.ats === 'pinpoint' ||
      board.ats === 'breezy' ||
      board.ats === 'bamboohr' ||
      board.ats === 'rippling'
    ) {
      const ext = await fetchAndNormalizeExtendedAtsBoard(board, {
        maxJobsPerBoard: MAX_JOBS_PER_BOARD,
        timeoutMs: opts.timeoutMs,
        maxRetries: opts.maxRetries,
        nowIso,
        stripHtmlToText,
        decodeHtmlEntities,
        parseLocationMeta,
      });
      fetchedTotal = ext.fetchedTotal;
      // Normalize raw upstream department strings (e.g. "HQ_Operations", "Gesundheitswesen")
      // into our standardized department/role taxonomy so the Department dropdown stays clean.
      normalizedBase = ext.jobs.map((j) => ({
        ...j,
        ...classifyDepartmentAndRole(j.title, j.department),
      }));
    } else {
      // Lever: try US endpoint first, fall back to EU (`api.eu.lever.co`) on 404
      let payload: LeverPostingRaw[];
      try {
        payload = await fetchJsonWithRetry<LeverPostingRaw[]>(url, opts.timeoutMs, opts.maxRetries);
      } catch (usErr) {
        const msg = usErr instanceof Error ? usErr.message : '';
        if (msg.includes('404')) {
          const euUrl = `https://api.eu.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;
          payload = await fetchJsonWithRetry<LeverPostingRaw[]>(euUrl, opts.timeoutMs, opts.maxRetries);
        } else {
          throw usErr;
        }
      }
      const rawList = Array.isArray(payload) ? payload : [];
      fetchedTotal = rawList.length;
      normalizedBase = normalizeLeverPostings(board, rawList, nowIso);
    }

    const seenKeys = new Set<string>();
    const nextJobs: NormalizedAtsJob[] = [];
    let newlyAdded = 0;
    let staleGhostRiskCount = 0;

    for (const item of normalizedBase) {
      const key = `${item.source}:${item.externalId}`;
      seenKeys.add(key);
      const prev = prevMap.get(key);
      if (!prev) newlyAdded += 1;

      const firstSeenAt = prev?.firstSeenAt || nowIso;
      const ageHours = computeAgeHours(item.postedAt, item.updatedAt, firstSeenAt, startedMs);
      const ageDays = Math.floor(ageHours / 24);
      const applicantWindow = computeApplicantWindow(ageHours);
      const isStaleGhostRisk = applicantWindow === 'STALE' || ageDays > opts.staleGhostDays;
      if (isStaleGhostRisk) staleGhostRiskCount += 1;

      const { department, roleCategory } = classifyDepartmentAndRole(item.title, item.department);
      const dedupeKey = buildJobDedupeKey(item.company, item.title, item.location);
      const inferredIndustry =
        !board.industry || board.industry === 'Mid-Market & Startups'
          ? inferIndustryFromJob(item.company, item.title, item.descriptionText)
          : board.industry;
      nextJobs.push({
        ...item,
        id: `${item.source}:${item.externalId}`,
        ats: item.source,
        industry: item.industry || inferredIndustry,
        companyTier: item.companyTier || board.tier || 'Tier-2 (Growth / GCC)',
        department: item.department || department,
        roleCategory: item.roleCategory || roleCategory,
        description: item.description || item.descriptionText,
        publishedAt: item.publishedAt || item.postedAt || firstSeenAt,
        updatedAt: item.updatedAt || nowIso,
        firstSeenAt,
        ageHours,
        ageDays,
        applicantWindow,
        isStaleGhostRisk,
        dedupeKey,
        status: 'active',
      });
    }

    // Lifecycle tracking: mark previously active jobs absent from this live feed as closed.
    let markedClosed = 0;
    for (const [key, prev] of prevMap.entries()) {
      if (!seenKeys.has(key)) {
        if (prev.status === 'active') markedClosed += 1;
        nextJobs.push({
          ...prev,
          status: 'closed',
        });
      }
    }

    await saveBoardJobs(opts.redis, board, nextJobs);

    const summary: BoardPollSummary = {
      company: board.company,
      ats: board.ats,
      slug: board.slug,
      ok: true,
      fetchedTotal,
      indiaMatched: normalizedBase.length,
      newlyAdded,
      markedClosed,
      staleGhostRiskCount,
      durationMs: Date.now() - startedMs,
    };

    console.log(
      JSON.stringify({
        event: 'ats_poll_board_ok',
        ...summary,
      })
    );

    return { summary, jobs: nextJobs.filter((j) => j.status === 'active') };
  } catch (err) {
    // On HTTP failure/timeout: do NOT mark previously active jobs closed.
    const errorMsg = err instanceof Error ? err.message : String(err);
    const preservedActive = Array.from(prevMap.values()).filter((j) => j.status === 'active');

    const summary: BoardPollSummary = {
      company: board.company,
      ats: board.ats,
      slug: board.slug,
      ok: false,
      fetchedTotal: 0,
      indiaMatched: 0,
      newlyAdded: 0,
      markedClosed: 0,
      staleGhostRiskCount: preservedActive.filter((j) => j.isStaleGhostRisk).length,
      durationMs: Date.now() - startedMs,
      error: errorMsg,
    };

    console.warn(
      JSON.stringify({
        event: 'ats_poll_board_failed',
        ...summary,
      })
    );

    return { summary, jobs: preservedActive };
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function lane(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  }

  const lanes = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => lane());
  await Promise.all(lanes);
  return results;
}

export async function runAtsPollerOnce(options: AtsPollerOptions = {}): Promise<AtsPollRunResult> {
  const startedAt = new Date().toISOString();
  const boards = options.boards
    ? getActiveAtsBoards(options.boards)
    : await loadActiveAtsBoards({ supabase: options.supabase, redis: options.redis }).catch(() =>
        getActiveAtsBoards(ATS_BOARDS)
      );
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const staleGhostDays = options.staleGhostDays ?? DEFAULT_STALE_GHOST_DAYS;

  const outcomes: Array<{ summary: BoardPollSummary; jobs: NormalizedAtsJob[] }> = [];
  const batchSize = 60;
  for (let start = 0; start < boards.length; start += batchSize) {
    const batch = boards.slice(start, start + batchSize);
    const batchOutcomes = await runWithConcurrency(batch, concurrency, async (board) => {
      const res = await pollSingleBoard(board, {
        redis: options.redis,
        timeoutMs,
        maxRetries,
        staleGhostDays,
      });
      if (options.supabase || options.redis) {
        await recordBoardPollOutcome(
          { supabase: options.supabase, redis: options.redis },
          {
            ats: board.ats,
            slug: board.slug,
            ok: res.summary.ok,
            activeJobCount: res.summary.indiaMatched,
            error: res.summary.error,
          }
        ).catch(() => {});
      }
      return res;
    });
    outcomes.push(...batchOutcomes);
    if (start + batchSize < boards.length) {
      await sleep(400);
    }
  }

  const summaries = outcomes.map((o) => o.summary);
  // Stale (>35d) roles are intentionally retained with applicantWindow='STALE' so
  // operators can inspect long-running requisitions unless Hide Stale (>35d) is enabled;
  // only roles that disappear completely from the live ATS response are marked closed.
  // firstSeenAt anchors age calculation for boards whose feeds omit publishedAt.
  const dedupedMap = new Map<string, NormalizedAtsJob>();
  // Preserve externally ingested JobSpy rows across full cron polls, and preserve all
  // unpolled boards when running an incremental sync (`preserveExistingBoards: true`).
  const polledBoardKeys = new Set(
    boards.map((b) => `${b.ats}:${b.slug.trim().toLowerCase()}`)
  );
  if (options.redis) {
    try {
      const prevRaw = await options.redis.get(ATS_ACTIVE_INDEX_KEY);
      if (prevRaw) {
        const prevJobs = JSON.parse(prevRaw) as NormalizedAtsJob[];
        for (const pj of prevJobs) {
          const src = String(pj.source || '').toLowerCase();
          const bKey = `${src}:${String(pj.boardSlug || '').trim().toLowerCase()}`;
          const isExternal =
            src === 'jobspy' || src.endsWith('_jobspy') || src === 'seek' || src === 'bayt';
          if (isExternal || (options.preserveExistingBoards && !polledBoardKeys.has(bKey))) {
            const dk = pj.dedupeKey || buildJobDedupeKey(pj.company, pj.title, pj.location);
            dedupedMap.set(dk, pj);
          }
        }
      }
    } catch {
      // ignore corrupt cache
    }
  }
  for (const job of outcomes.flatMap((o) => o.jobs)) {
    const dk = job.dedupeKey || buildJobDedupeKey(job.company, job.title, job.location);
    const existing = dedupedMap.get(dk);
    dedupedMap.set(dk, existing ? mergeDuplicateJob(existing, job) : job);
  }
  const activeJobs = Array.from(dedupedMap.values());
  // Sort newest first so EARLY_24H appears at top and STALE appears at bottom
  activeJobs.sort((a, b) => (a.ageHours ?? a.ageDays * 24) - (b.ageHours ?? b.ageDays * 24));

  if (options.redis) {
    await options.redis.set(
      ATS_ACTIVE_INDEX_KEY,
      JSON.stringify(activeJobs),
      'EX',
      60 * 60 * 24 * 7
    );
  }

  const result: AtsPollRunResult = {
    startedAt,
    finishedAt: new Date().toISOString(),
    boardsPolled: summaries.length,
    boardsSucceeded: summaries.filter((s) => s.ok).length,
    boardsFailed: summaries.filter((s) => !s.ok).length,
    totalActiveIndiaJobs: activeJobs.length,
    totalClosedThisRun: summaries.reduce((acc, s) => acc + s.markedClosed, 0),
    totalStaleGhostRisk: activeJobs.filter((j) => j.isStaleGhostRisk).length,
    boards: summaries,
    activeJobs,
  };

  console.log(
    JSON.stringify({
      event: 'ats_poll_run_complete',
      boardsPolled: result.boardsPolled,
      boardsSucceeded: result.boardsSucceeded,
      boardsFailed: result.boardsFailed,
      totalActiveIndiaJobs: result.totalActiveIndiaJobs,
      totalClosedThisRun: result.totalClosedThisRun,
      totalStaleGhostRisk: result.totalStaleGhostRisk,
    })
  );

  return result;
}

// Allow running directly as a one-shot CLI: `node dist/workers/atsPoller.js`
if (require.main === module) {
  (async () => {
    let redis: Redis | null = null;
    if (process.env.REDIS_URL) {
      try {
        redis = new Redis(process.env.REDIS_URL, {
          maxRetriesPerRequest: 1,
          connectTimeout: 3000,
        });
        await redis.ping();
      } catch {
        redis = null;
      }
    }

    try {
      await runAtsPollerOnce({ redis });
    } finally {
      if (redis) {
        await redis.quit().catch(() => {});
      }
    }
  })().catch((err) => {
    console.error('[atsPoller] Fatal error:', err);
    process.exit(1);
  });
}
