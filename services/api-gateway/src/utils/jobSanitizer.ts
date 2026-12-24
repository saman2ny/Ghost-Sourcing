/**
 * Shared sanitization, SSRF defense, timing-safe secret verification, and
 * strict payload validation helpers for Direct Career Boards and JobSpy ingest.
 *
 * Inputs: raw untrusted strings, URLs, HTML fragments, and API request bodies.
 * Failure behavior: rejected URLs normalize to null; invalid identifiers or
 * malformed request payloads return structured validation errors (HTTP 400).
 */

import crypto from 'crypto';

export const FIELD_LIMITS = {
  title: 250,
  company: 200,
  location: 300,
  city: 120,
  country: 120,
  department: 120,
  industry: 120,
  salaryText: 160,
  description: 50_000,
  shortVaultText: 160,
  coreTechSummary: 1_500,
  coverNote: 2_000,
} as const;

const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9._-]+$/;
const TRACKING_PARAMS_RE = /^(utm_[a-z0-9_]+|fbclid|gclid)$/i;
const ALLOWED_HTML_TAGS = new Set([
  'p',
  'br',
  'ul',
  'ol',
  'li',
  'b',
  'strong',
  'i',
  'em',
  'h3',
  'h4',
]);

const AGGREGATOR_HOSTS = [
  'linkedin.com',
  'indeed.com',
  'glassdoor.com',
  'glassdoor.co.in',
  'naukri.com',
  'seek.com',
  'bayt.com',
  'bdjobs.com',
  'ziprecruiter.com',
];

/**
 * Truncates on a word boundary when possible so sanitized display strings
 * never split mid-word or exceed storage bounds.
 */
export function truncateOnWordBoundary(input: string, maxLen: number): string {
  if (input.length <= maxLen) return input;
  const slice = input.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxLen * 0.7)) {
    return slice.slice(0, lastSpace).trim();
  }
  return slice.trim();
}

/**
 * Strips null bytes and non-printable control characters while preserving
 * single spaces (or newlines when multiline=true).
 */
export function sanitizeText(
  raw: unknown,
  maxLen: number,
  opts: { multiline?: boolean } = {}
): string {
  // Strip active blocks and residual HTML tags even on plain-text fields (title, company, location)
  const str = String(raw ?? '')
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  // Strip NUL (\x00) and ASCII C0/C1 control chars except \n and \t when multiline
  const cleaned = opts.multiline
    ? str
        .replace(/\u0000/g, '')
        .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, '')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
    : str
        .replace(/\u0000/g, '')
        .replace(/[\x01-\x1F\x7F-\x9F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

  return truncateOnWordBoundary(cleaned, maxLen);
}

/**
 * Decodes HTML entities and removes executable blocks (<script>, <style>,
 * <iframe>, <object>, <embed>) before stripping remaining tags to plain text.
 */
export function sanitizeHtmlToPlainText(rawHtml: unknown, maxLen = FIELD_LIMITS.description): string {
  const raw = String(rawHtml ?? '');
  const withoutDangerous = raw
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(script|style|iframe|object|embed)\b[^>]*\/?>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));

  return sanitizeText(withoutDangerous, maxLen, { multiline: true });
}

/**
 * Produces strict allowlisted HTML (no attributes, no event handlers, no active
 * tags) so stored HTML is safe even if rendered outside Angular text bindings.
 */
export function sanitizeAllowlistedHtml(rawHtml: unknown, maxLen = FIELD_LIMITS.description): string {
  const raw = String(rawHtml ?? '')
    .replace(/\u0000/g, '')
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(script|style|iframe|object|embed)\b[^>]*\/?>/gi, ' ');

  // Allowlist only bare structural tags and strip all attributes (including on*, style, href)
  const stripped = raw.replace(/<\/?([a-zA-Z0-9]+)(?:\s[^>]*)?\/?>/g, (match, tagName) => {
    const tag = String(tagName || '').toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(tag)) return ' ';
    const isClosing = match.startsWith('</');
    if (tag === 'br') return '<br>';
    return isClosing ? `</${tag}>` : `<${tag}>`;
  });

  return sanitizeText(stripped, maxLen, { multiline: true });
}

/**
 * Validates and normalizes outbound URLs.
 * Security invariant: only http: and https: schemes are permitted; javascript:,
 * data:, vbscript:, file:, and malformed URLs return null.
 */
export function sanitizeHttpUrl(raw: unknown): string | null {
  const input = String(raw ?? '')
    .replace(/\u0000/g, '')
    .trim();
  if (!input || input.length > 2_048) return null;

  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    // Strip tracking noise while keeping ATS / job query identifiers intact
    const keys = Array.from(parsed.searchParams.keys());
    for (const k of keys) {
      if (TRACKING_PARAMS_RE.test(k)) {
        parsed.searchParams.delete(k);
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates ATS path tokens (slug, jobId, uuid) before URL interpolation to
 * prevent path traversal and SSRF host confusion.
 */
export function isSafeIdentifier(raw: unknown, maxLen = 120): boolean {
  const s = String(raw ?? '').trim();
  return s.length > 0 && s.length <= maxLen && SAFE_IDENTIFIER_RE.test(s);
}

/**
 * Enforces an explicit outbound hostname allowlist for lazy JD detail fetches
 * so attacker-controlled board metadata cannot pivot into internal networks.
 */
export function isAllowedLazyDetailUrl(urlStr: string, ats: 'bamboohr' | 'rippling'): boolean {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (ats === 'bamboohr') {
      return host.endsWith('.bamboohr.com') && host.split('.').length === 3;
    }
    if (ats === 'rippling') {
      return host === 'api.rippling.com';
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Constant-time secret verification (length-checked first because
 * crypto.timingSafeEqual throws on mismatched buffer lengths).
 */
export function verifyTimingSafeSecret(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function escapeRegex(raw: string): string {
  return String(raw || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isAggregatorUrl(urlStr: string | null | undefined): boolean {
  if (!urlStr) return false;
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return AGGREGATOR_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export interface CandidateApplyDefaults {
  noticePeriod: string;
  currentCtc: string;
  expectedCtc: string;
  preferredLocation: string;
  willingToRelocate: boolean;
  workAuthorization: string;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  coreTechSummary: string;
}

/**
 * Strict runtime validator for PUT /api/candidates/:id/apply-defaults.
 * Strips all unknown fields and rejects invalid URL schemes with a 400 error.
 */
export function validateApplyDefaultsPayload(
  raw: unknown
): { ok: true; value: CandidateApplyDefaults } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }
  const b = raw as Record<string, unknown>;

  const checkOptionalUrl = (field: string): { ok: true; url: string | null } | { ok: false; error: string } => {
    const v = b[field];
    if (v === undefined || v === null || String(v).trim() === '') return { ok: true, url: null };
    const safe = sanitizeHttpUrl(v);
    if (!safe) return { ok: false, error: `${field} must be a valid http(s) URL` };
    return { ok: true, url: safe };
  };

  const li = checkOptionalUrl('linkedinUrl');
  if (!li.ok) return li;
  const gh = checkOptionalUrl('githubUrl');
  if (!gh.ok) return gh;
  const pf = checkOptionalUrl('portfolioUrl');
  if (!pf.ok) return pf;

  return {
    ok: true,
    value: {
      noticePeriod: sanitizeText(b.noticePeriod, FIELD_LIMITS.shortVaultText),
      currentCtc: sanitizeText(b.currentCtc, FIELD_LIMITS.shortVaultText),
      expectedCtc: sanitizeText(b.expectedCtc, FIELD_LIMITS.shortVaultText),
      preferredLocation: sanitizeText(b.preferredLocation, FIELD_LIMITS.location),
      willingToRelocate: Boolean(b.willingToRelocate),
      workAuthorization: sanitizeText(b.workAuthorization, FIELD_LIMITS.shortVaultText),
      linkedinUrl: li.url,
      githubUrl: gh.url,
      portfolioUrl: pf.url,
      coreTechSummary: sanitizeText(b.coreTechSummary, FIELD_LIMITS.coreTechSummary, { multiline: true }),
    },
  };
}

export interface AtsApplyPayload {
  candidateId: string;
  cvVersionUsed: 'existing' | 'tailored';
  tailoredKeywords: string[];
  coverNote: string;
  overrideDuplicate: boolean;
}

export function validateAtsApplyPayload(
  raw: unknown
): { ok: true; value: AtsApplyPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }
  const b = raw as Record<string, unknown>;
  const candidateId = String(b.candidateId ?? '').trim();
  if (!candidateId || !isSafeIdentifier(candidateId, 80)) {
    return { ok: false, error: 'Valid candidateId is required' };
  }
  const cvVersionUsed = b.cvVersionUsed === 'tailored' ? 'tailored' : 'existing';
  const tailoredKeywords = Array.isArray(b.tailoredKeywords)
    ? b.tailoredKeywords
        .map((k) => sanitizeText(k, 80))
        .filter(Boolean)
        .slice(0, 30)
    : [];

  return {
    ok: true,
    value: {
      candidateId,
      cvVersionUsed,
      tailoredKeywords,
      coverNote: sanitizeText(b.coverNote, FIELD_LIMITS.coverNote, { multiline: true }),
      overrideDuplicate: Boolean(b.overrideDuplicate),
    },
  };
}
