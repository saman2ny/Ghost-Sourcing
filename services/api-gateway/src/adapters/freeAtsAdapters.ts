/**
 * ============================================================================
 * Free Public ATS API Adapters (No API Keys Required)
 * ============================================================================
 * Covers 8 additional free public ATS platforms alongside Greenhouse, Lever
 * (US + EU), Ashby, SmartRecruiters, Workday, and Oracle Cloud HCM:
 * - workable:   https://apply.workable.com/api/v1/widget/accounts/{slug}?details=true (429 throttle/backoff)
 * - recruitee:  https://{slug}.recruitee.com/api/offers/
 * - personio:   https://{slug}.jobs.personio.de/xml?language=en
 * - teamtailor: https://{slug}.teamtailor.com/jobs.rss
 * - pinpoint:   https://{slug}.pinpointhq.com/postings.json
 * - breezy:     https://{slug}.breezy.hr/json?verbose=true
 * - bamboohr:   https://{slug}.bamboohr.com/careers/list
 * - rippling:   https://api.rippling.com/platform/api/ats/v1/board/{slug}/jobs
 * ============================================================================
 */

import { AtsBoardConfig } from '../config/atsBoards';
import { normalizeIndiaCtc } from '../services/jobEnrichment';

export interface BaseNormalizedAtsItem {
  source: AtsBoardConfig['ats'];
  externalId: string;
  boardSlug: string;
  company: string;
  title: string;
  location: string;
  country: string;
  city: string;
  isRemote: boolean;
  department?: string;
  salaryText?: string | null;
  descriptionText: string;
  descriptionHtml: string;
  applyUrl: string;
  hostedUrl: string;
  postedAt: string | null;
  updatedAt?: string | null;
  lastSeenAt: string;
  status: 'active' | 'closed';
  salaryMinInrLpa: number | null;
  salaryMaxInrLpa: number | null;
  salarySource: 'parsed' | 'estimated' | 'unknown';
  hiringContacts: Array<{ name: string; role: string; profileUrl?: string; source: string }>;
}

export interface AdapterHelpers {
  maxJobsPerBoard: number;
  timeoutMs: number;
  maxRetries: number;
  nowIso: string;
  stripHtmlToText: (html: string) => string;
  decodeHtmlEntities: (raw: string) => string;
  parseLocationMeta: (
    rawLocation: string,
    countryHint?: string | null,
    remoteHint?: boolean
  ) => { country: string; city: string; isRemote: boolean };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchTextWithBackoff(
  url: string,
  timeoutMs: number,
  maxRetries: number,
  accept = 'application/json',
  extraThrottle429Ms = 0
): Promise<string> {
  let lastErr: Error = new Error('Fetch failed');
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: accept,
          'User-Agent': 'AutoShortlist-ATS-Aggregator/2.0',
        },
        signal: controller.signal,
      });
      if (res.ok) return await res.text();
      const retryable = res.status === 429 || res.status >= 500;
      lastErr = new Error(`HTTP ${res.status} ${res.statusText}`);
      if (!retryable || attempt === maxRetries) throw lastErr;
      const retryAfter = Number(res.headers.get('retry-after') || '0');
      const baseMs =
        res.status === 429 && extraThrottle429Ms > 0
          ? extraThrottle429Ms * attempt
          : 700 * Math.pow(2, attempt - 1);
      await sleep(retryAfter > 0 ? Math.min(20_000, retryAfter * 1000) : Math.min(15_000, baseMs));
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === maxRetries) throw lastErr;
      await sleep(600 * attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function extractXmlTag(block: string, tag: string): string {
  const rx = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(rx);
  if (!m) return '';
  return m[1].replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
}

export async function fetchAndNormalizeExtendedAtsBoard(
  board: AtsBoardConfig,
  h: AdapterHelpers
): Promise<{ fetchedTotal: number; jobs: BaseNormalizedAtsItem[] }> {
  const slug = encodeURIComponent(board.slug.trim());
  const out: BaseNormalizedAtsItem[] = [];

  if (board.ats === 'workable') {
    const url = `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`;
    // Workable aggressively rate-limits bursts -> dedicated 429 backoff (2.5s base)
    const raw = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries, 'application/json', 2500);
    const data = JSON.parse(raw) as {
      jobs?: Array<{
        shortcode?: string;
        title?: string;
        department?: string;
        url?: string;
        application_url?: string;
        shortlink?: string;
        city?: string;
        state?: string;
        country?: string;
        telecommuting?: boolean;
        published_on?: string;
        created_at?: string;
        description?: string;
        requirements?: string;
        benefits?: string;
      }>;
    };
    const list = Array.isArray(data?.jobs) ? data.jobs : [];
    for (const j of list.slice(0, h.maxJobsPerBoard)) {
      const location =
        [j.city, j.state, j.country].filter(Boolean).join(', ') || (j.telecommuting ? 'Remote' : 'Global');
      const meta = h.parseLocationMeta(location, j.country, Boolean(j.telecommuting));
      const html = [j.description || '', j.requirements || '', j.benefits || ''].filter(Boolean).join('\n');
      const text = h.stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${j.title || ''} ${text}`);
      const applyUrl = String(j.application_url || j.url || j.shortlink || '').trim();
      out.push({
        source: 'workable',
        externalId: String(j.shortcode || Math.random().toString(36).slice(2)),
        boardSlug: board.slug,
        company: board.company,
        title: String(j.title || 'Open Role').trim(),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: j.department || undefined,
        salaryText: salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl,
        hostedUrl: String(j.url || applyUrl),
        postedAt: j.published_on || j.created_at || null,
        updatedAt: j.created_at || j.published_on || null,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: list.length, jobs: out };
  }

  if (board.ats === 'recruitee') {
    const url = `https://${slug}.recruitee.com/api/offers/`;
    const raw = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries);
    const data = JSON.parse(raw) as {
      offers?: Array<{
        id?: number | string;
        slug?: string;
        title?: string;
        department?: string;
        location?: string;
        city?: string;
        country?: string;
        remote?: boolean;
        description?: string;
        requirements?: string;
        careers_url?: string;
        careers_apply_url?: string;
        published_at?: string;
        updated_at?: string;
      }>;
    };
    const list = Array.isArray(data?.offers) ? data.offers : [];
    for (const j of list.slice(0, h.maxJobsPerBoard)) {
      const location =
        String(j.location || '').trim() ||
        [j.city, j.country].filter(Boolean).join(', ') ||
        (j.remote ? 'Remote' : 'Global');
      const meta = h.parseLocationMeta(location, j.country, Boolean(j.remote));
      const html = [j.description || '', j.requirements || ''].filter(Boolean).join('\n');
      const text = h.stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${j.title || ''} ${text}`);
      const hostedUrl = String(j.careers_url || j.careers_apply_url || '').trim();
      out.push({
        source: 'recruitee',
        externalId: String(j.id || j.slug || Math.random().toString(36).slice(2)),
        boardSlug: board.slug,
        company: board.company,
        title: String(j.title || 'Open Role').trim(),
        location,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: j.department || undefined,
        salaryText: salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(j.careers_apply_url || hostedUrl),
        hostedUrl,
        postedAt: j.published_at || null,
        updatedAt: j.updated_at || j.published_at || null,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: list.length, jobs: out };
  }

  if (board.ats === 'personio') {
    const url = `https://${slug}.jobs.personio.de/xml?language=en`;
    const xml = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries, 'application/xml, text/xml');
    const blocks = xml.match(/<position>[\s\S]*?<\/position>/gi) || [];
    for (const block of blocks.slice(0, h.maxJobsPerBoard)) {
      const id = extractXmlTag(block, 'id') || Math.random().toString(36).slice(2);
      const title = h.decodeHtmlEntities(extractXmlTag(block, 'name') || 'Open Role');
      const office = h.decodeHtmlEntities(extractXmlTag(block, 'office') || 'Europe');
      const dept = h.decodeHtmlEntities(extractXmlTag(block, 'department') || '');
      const createdAt = extractXmlTag(block, 'createdAt') || null;
      const htmlParts = Array.from(block.matchAll(/<value>([\s\S]*?)<\/value>/gi)).map((m) =>
        m[1].replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '')
      );
      const html = htmlParts.join('\n');
      const text = h.stripHtmlToText(html);
      const meta = h.parseLocationMeta(office);
      const salary = normalizeIndiaCtc(`${title} ${text}`);
      const applyUrl = `https://${slug}.jobs.personio.de/job/${encodeURIComponent(id)}`;
      out.push({
        source: 'personio',
        externalId: id,
        boardSlug: board.slug,
        company: board.company,
        title,
        location: office,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: dept || undefined,
        salaryText: salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl,
        hostedUrl: applyUrl,
        postedAt: createdAt,
        updatedAt: createdAt,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: blocks.length, jobs: out };
  }

  if (board.ats === 'teamtailor') {
    const url = `https://${slug}.teamtailor.com/jobs.rss`;
    const xml = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries, 'application/rss+xml, application/xml, text/xml');
    const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    for (const item of items.slice(0, h.maxJobsPerBoard)) {
      const title = h.decodeHtmlEntities(extractXmlTag(item, 'title') || 'Open Role');
      const link = extractXmlTag(item, 'link');
      const guid = extractXmlTag(item, 'guid') || link || Math.random().toString(36).slice(2);
      const pubDateRaw = extractXmlTag(item, 'pubDate');
      const postedAt = pubDateRaw && Number.isFinite(Date.parse(pubDateRaw)) ? new Date(pubDateRaw).toISOString() : null;
      const html = extractXmlTag(item, 'description');
      const text = h.stripHtmlToText(html);
      const loc = h.decodeHtmlEntities(extractXmlTag(item, 'tt:location') || extractXmlTag(item, 'location') || 'Global');
      const dept = h.decodeHtmlEntities(extractXmlTag(item, 'tt:department') || '');
      const meta = h.parseLocationMeta(loc);
      const salary = normalizeIndiaCtc(`${title} ${text}`);
      out.push({
        source: 'teamtailor',
        externalId: guid,
        boardSlug: board.slug,
        company: board.company,
        title,
        location: loc,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: dept || undefined,
        salaryText: salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: link,
        hostedUrl: link,
        postedAt,
        updatedAt: postedAt,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: items.length, jobs: out };
  }

  if (board.ats === 'pinpoint') {
    const url = `https://${slug}.pinpointhq.com/postings.json`;
    const raw = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries);
    const data = JSON.parse(raw) as {
      data?: Array<{
        id?: string | number;
        title?: string;
        description?: string;
        url?: string;
        workplace_type?: string;
        location?: { name?: string; city?: string; country?: string };
        job?: { department?: { name?: string } };
        compensation?: string;
        created_at?: string;
        updated_at?: string;
      }>;
    };
    const list = Array.isArray(data?.data) ? data.data : [];
    for (const j of list.slice(0, h.maxJobsPerBoard)) {
      const loc =
        j.location?.name ||
        [j.location?.city, j.location?.country].filter(Boolean).join(', ') ||
        (j.workplace_type === 'remote' ? 'Remote' : 'Global');
      const meta = h.parseLocationMeta(loc, j.location?.country, j.workplace_type === 'remote');
      const html = String(j.description || '');
      const text = h.stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${j.compensation || ''} ${j.title || ''} ${text}`);
      out.push({
        source: 'pinpoint',
        externalId: String(j.id || Math.random().toString(36).slice(2)),
        boardSlug: board.slug,
        company: board.company,
        title: String(j.title || 'Open Role').trim(),
        location: loc,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: j.job?.department?.name || undefined,
        salaryText: j.compensation || salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(j.url || ''),
        hostedUrl: String(j.url || ''),
        postedAt: j.created_at || null,
        updatedAt: j.updated_at || j.created_at || null,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: list.length, jobs: out };
  }

  if (board.ats === 'breezy') {
    const url = `https://${slug}.breezy.hr/json?verbose=true`;
    const raw = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries);
    const list = JSON.parse(raw) as Array<{
      id?: string;
      name?: string;
      department?: string;
      url?: string;
      published_date?: string;
      description?: string;
      salary?: string;
      location?: { name?: string; city?: string; country?: { name?: string; id?: string }; is_remote?: boolean };
    }>;
    const arr = Array.isArray(list) ? list : [];
    for (const j of arr.slice(0, h.maxJobsPerBoard)) {
      const loc =
        j.location?.name ||
        [j.location?.city, j.location?.country?.name].filter(Boolean).join(', ') ||
        (j.location?.is_remote ? 'Remote' : 'Global');
      const meta = h.parseLocationMeta(loc, j.location?.country?.id, Boolean(j.location?.is_remote));
      const html = String(j.description || '');
      const text = h.stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${j.salary || ''} ${j.name || ''} ${text}`);
      out.push({
        source: 'breezy',
        externalId: String(j.id || Math.random().toString(36).slice(2)),
        boardSlug: board.slug,
        company: board.company,
        title: String(j.name || 'Open Role').trim(),
        location: loc,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: j.department || undefined,
        salaryText: j.salary || salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl: String(j.url || ''),
        hostedUrl: String(j.url || ''),
        postedAt: j.published_date || null,
        updatedAt: j.published_date || null,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: arr.length, jobs: out };
  }

  if (board.ats === 'bamboohr') {
    const url = `https://${slug}.bamboohr.com/careers/list`;
    const raw = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries);
    const data = JSON.parse(raw) as {
      result?: Array<{
        id?: string | number;
        jobOpeningName?: string;
        departmentLabel?: string;
        location?: { city?: string; state?: string; country?: string };
        isRemote?: boolean;
      }>;
    };
    const list = Array.isArray(data?.result) ? data.result : [];
    for (const j of list.slice(0, h.maxJobsPerBoard)) {
      const loc =
        [j.location?.city, j.location?.state, j.location?.country].filter(Boolean).join(', ') ||
        (j.isRemote ? 'Remote' : 'Global');
      const meta = h.parseLocationMeta(loc, j.location?.country, Boolean(j.isRemote));
      const title = String(j.jobOpeningName || 'Open Role').trim();
      const applyUrl = `https://${slug}.bamboohr.com/careers/${encodeURIComponent(String(j.id || ''))}`;
      const summary = `${title} at ${board.company} (${loc})${j.departmentLabel ? ` — ${j.departmentLabel}` : ''}.`;
      out.push({
        source: 'bamboohr',
        externalId: String(j.id || Math.random().toString(36).slice(2)),
        boardSlug: board.slug,
        company: board.company,
        title,
        location: loc,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: j.departmentLabel || undefined,
        salaryText: null,
        descriptionHtml: `<p>${summary}</p>`,
        descriptionText: summary,
        applyUrl,
        hostedUrl: applyUrl,
        postedAt: null,
        updatedAt: null,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: null,
        salaryMaxInrLpa: null,
        salarySource: 'unknown',
        hiringContacts: [],
      });
    }
    return { fetchedTotal: list.length, jobs: out };
  }

  if (board.ats === 'rippling') {
    const url = `https://api.rippling.com/platform/api/ats/v1/board/${slug}/jobs`;
    const raw = await fetchTextWithBackoff(url, h.timeoutMs, h.maxRetries);
    const parsed = JSON.parse(raw) as
      | Array<{
          uuid?: string;
          id?: string;
          name?: string;
          title?: string;
          url?: string;
          department?: { label?: string; name?: string } | string;
          workLocation?: { label?: string; city?: string; country?: string };
          location?: string;
          description?: string;
          createdAt?: string;
          updatedAt?: string;
        }>
      | { jobs?: Array<any> };
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.jobs) ? parsed.jobs : [];
    for (const j of list.slice(0, h.maxJobsPerBoard)) {
      const loc =
        j.workLocation?.label ||
        [j.workLocation?.city, j.workLocation?.country].filter(Boolean).join(', ') ||
        j.location ||
        'Global';
      const meta = h.parseLocationMeta(loc, j.workLocation?.country);
      const title = String(j.name || j.title || 'Open Role').trim();
      const dept = typeof j.department === 'string' ? j.department : j.department?.label || j.department?.name;
      const html = String(j.description || `<p>${title} at ${board.company} (${loc}).</p>`);
      const text = h.stripHtmlToText(html);
      const salary = normalizeIndiaCtc(`${title} ${text}`);
      const applyUrl = String(j.url || `https://ats.rippling.com/${slug}/jobs/${j.uuid || j.id || ''}`);
      out.push({
        source: 'rippling',
        externalId: String(j.uuid || j.id || Math.random().toString(36).slice(2)),
        boardSlug: board.slug,
        company: board.company,
        title,
        location: loc,
        country: meta.country,
        city: meta.city,
        isRemote: meta.isRemote,
        department: dept || undefined,
        salaryText: salary.rawMatched || null,
        descriptionHtml: html,
        descriptionText: text,
        applyUrl,
        hostedUrl: applyUrl,
        postedAt: j.createdAt || null,
        updatedAt: j.updatedAt || j.createdAt || null,
        lastSeenAt: h.nowIso,
        status: 'active',
        salaryMinInrLpa: salary.salaryMinInrLpa,
        salaryMaxInrLpa: salary.salaryMaxInrLpa,
        salarySource: salary.salarySource,
        hiringContacts: [],
      });
    }
    return { fetchedTotal: list.length, jobs: out };
  }

  return { fetchedTotal: 0, jobs: [] };
}
