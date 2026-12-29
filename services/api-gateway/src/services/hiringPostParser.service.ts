/**
 * ============================================================================
 * Global Hiring-Post Extractor & OCR Service (`hiringPostParser.service.ts`)
 * ============================================================================
 * Extracts structured hiring fields from pasted text or uploaded screenshots.
 * - OCR: Gemini Vision when `GEMINI_API_KEY` is configured, with local offline
 *   `tesseract.js` fallback. Raw image buffers are NEVER persisted to disk/DB.
 * - Zero hardcoding: never hardcodes any city, country, alias, currency list,
 *   salary baseline, or email provider domain. Explicit currency markers are
 *   matched dynamically against PostgreSQL `geo_countries`.
 * ============================================================================
 */

import { Pool } from 'pg';
import { sanitizeText } from '../utils/jobSanitizer';

export interface ParsedHiringPost {
  title: string;
  companyName: string | null;
  skills: string[];
  rawLocationText: string | null;
  areaText: string | null;
  workMode: 'onsite' | 'hybrid' | 'remote' | 'unknown';
  expMinYears: number | null;
  expMaxYears: number | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: 'annual' | 'monthly' | 'hourly' | 'unknown';
  explicitCurrencyCode: string | null;
  applicationEmail: string | null;
  summaryText: string;
  ocrEngine: 'none' | 'gemini_vision' | 'tesseract_local';
}

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/;
const EXP_RANGE_RE = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(?:\+?\s*)?(?:yrs?|years?)\b/i;
const EXP_SINGLE_RE = /(\d+(?:\.\d+)?)\s*\+?\s*(?:yrs?|years?)\s*(?:of\s+)?(?:exp|experience)?\b/i;

/**
 * Extracts plain text from an in-memory image buffer using Gemini Vision (when
 * GEMINI_API_KEY is configured) or local offline `tesseract.js` fallback.
 * Caller must not persist the raw buffer.
 */
export async function extractTextFromScreenshotBuffer(
  buffer: Buffer,
  mimeType: string
): Promise<{ text: string; engine: 'gemini_vision' | 'tesseract_local' }> {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (apiKey) {
    try {
      const model = String(process.env.GEMINI_VISION_MODEL || 'gemini-2.0-flash').trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: 'Transcribe ONLY the job-relevant text from this hiring post screenshot (role title, company, skills, location, work mode, experience, stated pay, and application email). Omit profile photos, likes, comments, and unrelated personal bios. Return plain text only.',
                },
                {
                  inlineData: {
                    mimeType,
                    data: buffer.toString('base64'),
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.1, maxOutputTokens: 1200 },
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const extracted = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim() || '';
        if (extracted.length >= 10) {
          return { text: sanitizeText(extracted, 8000, { multiline: true }), engine: 'gemini_vision' };
        }
      }
    } catch {
      // Fall through cleanly to local tesseract.js OCR
    }
  }

  // Local offline fallback via tesseract.js
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Tesseract = require('tesseract.js');
  const result = await Tesseract.recognize(buffer, 'eng');
  const text = sanitizeText(result?.data?.text || '', 8000, { multiline: true });
  return { text, engine: 'tesseract_local' };
}

/**
 * Resolves any explicit ISO 4217 currency code or unique currency symbol
 * appearing near a salary expression strictly from PostgreSQL `geo_countries`.
 */
async function detectExplicitCurrencyFromDb(pool: Pool, text: string): Promise<string | null> {
  const rows = await pool.query<{ currency: string; currency_symbol: string | null }>(
    `SELECT DISTINCT trim(currency) AS currency, currency_symbol
     FROM geo_countries
     WHERE is_active = TRUE AND currency IS NOT NULL`
  );

  // 1. Check explicit 3-letter ISO currency codes first (e.g., "USD 120,000", "EUR 70k")
  for (const r of rows.rows) {
    const code = r.currency;
    if (!code || code.length !== 3) continue;
    const codeRe = new RegExp(`\\b${code}\\b\\s*[0-9]|[0-9]\\s*\\b${code}\\b`, 'i');
    if (codeRe.test(text)) {
      return code.toUpperCase();
    }
  }

  // 2. Check unambiguous single-country symbols (symbols that map to exactly 1 currency in geo_countries)
  const symbolToCurrencies = new Map<string, Set<string>>();
  for (const r of rows.rows) {
    const sym = String(r.currency_symbol || '').trim();
    if (!sym || sym.length > 4) continue;
    if (!symbolToCurrencies.has(sym)) symbolToCurrencies.set(sym, new Set());
    symbolToCurrencies.get(sym)!.add(r.currency.toUpperCase());
  }

  for (const [sym, currencies] of symbolToCurrencies.entries()) {
    if (currencies.size !== 1) continue;
    const escaped = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const symRe = new RegExp(`${escaped}\\s*[0-9]`);
    if (symRe.test(text)) {
      return Array.from(currencies)[0];
    }
  }

  return null;
}

function detectWorkMode(text: string): 'onsite' | 'hybrid' | 'remote' | 'unknown' {
  const lower = text.toLowerCase();
  if (/\bhybrid\b/.test(lower)) return 'hybrid';
  if (/\b(remote|work from home|wfh)\b/.test(lower)) return 'remote';
  if (/\b(on-?site|in-?office|work from office|wfo)\b/.test(lower)) return 'onsite';
  return 'unknown';
}

function extractLabeledValue(lines: string[], labelPattern: RegExp): string | null {
  for (const line of lines) {
    const m = line.match(labelPattern);
    if (m && m[1]) {
      const cleaned = sanitizeText(m[1], 200);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

function parseExplicitSalary(text: string): {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: 'annual' | 'monthly' | 'hourly' | 'unknown';
} {
  // Match explicit numeric compensation ranges with optional k/K multiplier
  const rangeRe = /(?:salary|ctc|compensation|pay|package|budget)[^\n]{0,30}?(\d{1,3}(?:,\d{2,3})*(?:\.\d+)?)\s*(k)?\s*(?:-|–|to)\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d+)?)\s*(k)?\s*(?:\/\s*(yr|year|annum|mo|month|hr|hour)|per\s+(year|annum|month|hour))?/i;
  const m = text.match(rangeRe);
  if (!m) {
    return { salaryMin: null, salaryMax: null, salaryPeriod: 'unknown' };
  }
  const toNum = (val: string, hasK?: string) => {
    const n = Number(val.replace(/,/g, ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    return hasK ? n * 1000 : n;
  };
  const minVal = toNum(m[1], m[2]);
  const maxVal = toNum(m[3], m[4]);
  const periodToken = String(m[5] || m[6] || '').toLowerCase();
  let salaryPeriod: 'annual' | 'monthly' | 'hourly' | 'unknown' = 'unknown';
  if (['yr', 'year', 'annum'].includes(periodToken)) salaryPeriod = 'annual';
  else if (['mo', 'month'].includes(periodToken)) salaryPeriod = 'monthly';
  else if (['hr', 'hour'].includes(periodToken)) salaryPeriod = 'hourly';

  return { salaryMin: minVal, salaryMax: maxVal, salaryPeriod };
}

/**
 * Parses unstructured hiring post text into minimal job-relevant fields.
 * Never fabricates missing pay, location, or company names.
 */
export async function parseHiringPostText(
  pool: Pool,
  rawText: string,
  ocrEngine: 'none' | 'gemini_vision' | 'tesseract_local' = 'none'
): Promise<ParsedHiringPost> {
  const cleaned = sanitizeText(rawText, 8000, { multiline: true });
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const emailMatch = cleaned.match(EMAIL_RE);
  const applicationEmail = emailMatch ? emailMatch[0].toLowerCase() : null;

  const title =
    extractLabeledValue(lines, /^(?:role|position|job title|title|hiring for|opening for|we are hiring)\s*[:\-–—]\s*(.+)$/i) ||
    sanitizeText(lines[0] || 'Untitled Role', 160);

  const companyName = extractLabeledValue(lines, /^(?:company|organization|employer|org)\s*[:\-–—]\s*(.+)$/i);
  const rawLocationText = extractLabeledValue(lines, /^(?:location|city|work location|office|based in)\s*[:\-–—]\s*(.+)$/i);
  const areaText = extractLabeledValue(lines, /^(?:area|neighborhood|locality|district)\s*[:\-–—]\s*(.+)$/i);

  const rawSkillsLine = extractLabeledValue(
    lines,
    /^(?:skills|tech stack|stack|requirements|must have|key skills)\s*[:\-–—]\s*(.+)$/i
  );
  const skills = rawSkillsLine
    ? Array.from(
        new Set(
          rawSkillsLine
            .split(/[,|•;/]+/)
            .map((s) => sanitizeText(s, 48))
            .filter((s) => s.length >= 2)
        )
      ).slice(0, 20)
    : [];

  let expMinYears: number | null = null;
  let expMaxYears: number | null = null;
  const expRange = cleaned.match(EXP_RANGE_RE);
  if (expRange) {
    expMinYears = Number(expRange[1]);
    expMaxYears = Number(expRange[2]);
  } else {
    const expSingle = cleaned.match(EXP_SINGLE_RE);
    if (expSingle) {
      expMinYears = Number(expSingle[1]);
    }
  }

  const { salaryMin, salaryMax, salaryPeriod } = parseExplicitSalary(cleaned);
  const explicitCurrencyCode =
    salaryMin !== null || salaryMax !== null ? await detectExplicitCurrencyFromDb(pool, cleaned) : null;

  return {
    title,
    companyName,
    skills,
    rawLocationText,
    areaText,
    workMode: detectWorkMode(cleaned),
    expMinYears: expMinYears !== null && Number.isFinite(expMinYears) ? expMinYears : null,
    expMaxYears: expMaxYears !== null && Number.isFinite(expMaxYears) ? expMaxYears : null,
    salaryMin,
    salaryMax,
    salaryPeriod,
    explicitCurrencyCode,
    applicationEmail,
    summaryText: sanitizeText(cleaned, 1200, { multiline: true }),
    ocrEngine,
  };
}
