/**
 * ============================================================================
 * Data-Driven Email Domain Classifier (`emailDomainCheck.service.ts`)
 * ============================================================================
 * Zero hardcoding: populates `email_domain_classifications` from the open
 * `disposable-email-domains` and `freemail` npm datasets and resolves unknown
 * domains dynamically via Node `dns.promises.resolveMx()` cached in PostgreSQL.
 * ============================================================================
 */

import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';

export type DomainClassification =
  | 'free_or_disposable'
  | 'corporate_mx_ok'
  | 'invalid_or_no_mx'
  | 'unknown';

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const MX_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function loadOpenDomainLists(): { domain: string; source: string }[] {
  const out = new Map<string, string>();

  // 1. disposable-email-domains package (JSON array)
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const disposable: unknown = require('disposable-email-domains');
    if (Array.isArray(disposable)) {
      for (const item of disposable) {
        const d = String(item || '').trim().toLowerCase();
        if (d && DOMAIN_RE.test(d)) {
          out.set(d, 'disposable-email-domains');
        }
      }
    }
  } catch {
    // Optional if not installed in a minimal test environment
  }

  // 2. freemail package (data/free.txt + data/disposable.txt)
  try {
    const freemailPkg = require.resolve('freemail/package.json');
    const dataDir = path.join(path.dirname(freemailPkg), 'data');
    for (const fileName of ['free.txt', 'disposable.txt']) {
      const fullPath = path.join(dataDir, fileName);
      if (fs.existsSync(fullPath)) {
        const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
        for (const line of lines) {
          const d = line.trim().toLowerCase();
          if (d && !d.startsWith('#') && DOMAIN_RE.test(d) && !out.has(d)) {
            out.set(d, `freemail:${fileName}`);
          }
        }
      }
    }
  } catch {
    // Optional fallback
  }

  return Array.from(out.entries()).map(([domain, source]) => ({ domain, source }));
}

/**
 * Idempotently seeds `email_domain_classifications` from open npm datasets.
 */
export async function ensureEmailDomainListsSeeded(pool: Pool): Promise<{ seeded: number; skipped?: boolean }> {
  const existingRes = await pool.query(
    `SELECT count(*)::int AS cnt FROM email_domain_classifications WHERE classification = 'free_or_disposable'`
  );
  const existing = Number(existingRes.rows[0]?.cnt || 0);
  if (existing >= 1000) {
    return { seeded: existing, skipped: true };
  }

  const entries = loadOpenDomainLists();
  const CHUNK = 1000;
  let inserted = 0;
  for (let i = 0; i < entries.length; i += CHUNK) {
    const slice = entries.slice(i, i + CHUNK);
    const vals: unknown[] = [];
    const ph: string[] = [];
    let p = 1;
    for (const entry of slice) {
      ph.push(`($${p++}, 'free_or_disposable', $${p++})`);
      vals.push(entry.domain, entry.source);
    }
    if (ph.length) {
      const res = await pool.query(
        `INSERT INTO email_domain_classifications (domain, classification, list_source)
         VALUES ${ph.join(',')}
         ON CONFLICT (domain) DO NOTHING`,
        vals
      );
      inserted += res.rowCount || 0;
    }
  }
  return { seeded: existing + inserted };
}

export function extractDomainFromEmail(email: string | null | undefined): string | null {
  const cleaned = String(email || '').trim().toLowerCase();
  const atIdx = cleaned.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === cleaned.length - 1) return null;
  const domain = cleaned.slice(atIdx + 1).trim();
  return DOMAIN_RE.test(domain) ? domain : null;
}

/**
 * Classifies an email domain strictly via PostgreSQL cache + live DNS MX check.
 */
export async function classifyEmailDomain(
  pool: Pool,
  emailOrDomain: string | null | undefined
): Promise<{ domain: string | null; classification: DomainClassification; mxCheckedAt: string | null }> {
  const raw = String(emailOrDomain || '').trim().toLowerCase();
  const domain = raw.includes('@') ? extractDomainFromEmail(raw) : DOMAIN_RE.test(raw) ? raw : null;
  if (!domain) {
    return { domain: null, classification: 'unknown', mxCheckedAt: null };
  }

  // 1. Check PostgreSQL cache first
  const cached = await pool.query<{
    classification: DomainClassification;
    mx_checked_at: Date | null;
  }>(
    `SELECT classification, mx_checked_at FROM email_domain_classifications WHERE domain = $1`,
    [domain]
  );

  if (cached.rows.length > 0) {
    const row = cached.rows[0];
    if (row.classification === 'free_or_disposable') {
      return {
        domain,
        classification: 'free_or_disposable',
        mxCheckedAt: row.mx_checked_at ? row.mx_checked_at.toISOString() : null,
      };
    }
    if (row.mx_checked_at && Date.now() - row.mx_checked_at.getTime() < MX_TTL_MS) {
      return {
        domain,
        classification: row.classification,
        mxCheckedAt: row.mx_checked_at.toISOString(),
      };
    }
  }

  // 2. Live DNS MX lookup with strict timeout
  let classification: DomainClassification = 'unknown';
  try {
    const mxRecords = await Promise.race([
      dns.promises.resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('mx_timeout')), 3500)),
    ]);
    classification = Array.isArray(mxRecords) && mxRecords.length > 0 ? 'corporate_mx_ok' : 'invalid_or_no_mx';
  } catch (err: unknown) {
    const code = String((err as { code?: string })?.code || '');
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN') {
      classification = 'invalid_or_no_mx';
    } else {
      classification = 'unknown';
    }
  }

  const now = new Date();
  await pool.query(
    `INSERT INTO email_domain_classifications (domain, classification, mx_checked_at, list_source, updated_at)
     VALUES ($1, $2, $3, 'dns_mx_live', NOW())
     ON CONFLICT (domain) DO UPDATE
       SET classification = EXCLUDED.classification,
           mx_checked_at = EXCLUDED.mx_checked_at,
           updated_at = NOW()`,
    [domain, classification, now]
  );

  return { domain, classification, mxCheckedAt: now.toISOString() };
}
