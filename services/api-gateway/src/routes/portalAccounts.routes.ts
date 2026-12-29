/**
 * ============================================================================
 * Portal Account Quota & Soft-Delete Audit Routes (`portalAccounts.routes.ts`)
 * ============================================================================
 * Enforces a strict lifetime limit of 3 accounts per portal (`naukri`, `indeed`,
 * `shine`) per candidate (both B2B Institute and B2C Direct).
 * - Deleting an account soft-deletes (`status = 'DELETED'`), NEVER reducing the
 *   lifetime creation count.
 * - Any attempt to create a 4th account is blocked (`HTTP 403`) and logged as
 *   `BLOCKED_LIMIT` in `public.portal_quota_audit_logs` for full traceability.
 * ============================================================================
 */

import { Router, Response } from 'express';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

export const MAX_ACCOUNTS_PER_PORTAL = 3;
const VALID_PORTALS = new Set(['naukri', 'indeed', 'shine']);

export interface PortalQuotaSummary {
  portal: string;
  maxAllowed: number;
  totalCreated: number;
  activeCount: number;
  deletedCount: number;
  remaining: number;
  blockedAttempts: number;
  limitReached: boolean;
}

export async function getPortalQuotaAndAccounts(
  supabase: SupabaseClient,
  candidateId: string,
  portal: string
) {
  const [accRes, auditRes] = await Promise.all([
    supabase
      .from('candidate_portal_accounts')
      .select('id, candidate_id, portal, account_email, account_phone, status, created_at, deleted_at')
      .eq('candidate_id', candidateId)
      .eq('portal', portal)
      .order('created_at', { ascending: false }),
    supabase
      .from('portal_quota_audit_logs')
      .select('id, action, account_email, created_at')
      .eq('candidate_id', candidateId)
      .eq('portal', portal)
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  const accounts = (accRes.data || []) as Array<{
    id: string;
    candidate_id: string;
    portal: string;
    account_email: string;
    account_phone: string | null;
    status: 'ACTIVE' | 'DELETED';
    created_at: string;
    deleted_at: string | null;
  }>;
  const auditLogs = (auditRes.data || []) as Array<{
    id: string;
    action: 'CREATED' | 'DELETED' | 'BLOCKED_LIMIT';
    account_email: string | null;
    created_at: string;
  }>;

  const totalCreated = accounts.length;
  const activeCount = accounts.filter((a) => a.status === 'ACTIVE').length;
  const deletedCount = accounts.filter((a) => a.status === 'DELETED').length;
  const blockedAttempts = auditLogs.filter((l) => l.action === 'BLOCKED_LIMIT').length;
  const remaining = Math.max(0, MAX_ACCOUNTS_PER_PORTAL - totalCreated);

  const quota: PortalQuotaSummary = {
    portal,
    maxAllowed: MAX_ACCOUNTS_PER_PORTAL,
    totalCreated,
    activeCount,
    deletedCount,
    remaining,
    blockedAttempts,
    limitReached: totalCreated >= MAX_ACCOUNTS_PER_PORTAL,
  };

  return { accounts, auditLogs, quota };
}

/**
 * Shared atomic guard called by Naukri, Indeed, and Shine onboarding submit endpoints.
 * - Idempotent if the exact same `(candidateId, portal, email)` is already ACTIVE for this candidate.
 * - Rejects cross-candidate active email/phone duplicates (`status: 409`) and >3 lifetime cap (`status: 403`).
 * - Inserts into `candidate_portal_accounts` + `portal_quota_audit_logs` atomically (protected by PG trigger & partial unique indexes).
 */
export async function reservePortalAccountSlot(
  supabase: SupabaseClient,
  opts: {
    candidateId: string;
    portal: 'naukri' | 'indeed' | 'shine';
    email: string;
    phone?: string | null;
    actorUserId?: string | null;
  }
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const email = opts.email.trim().toLowerCase();
  const phone = (opts.phone || '').trim();
  const phoneNorm = phone.replace(/[^0-9]/g, '') || null;
  const label = opts.portal === 'indeed' ? 'Indeed' : opts.portal === 'shine' ? 'Shine' : 'Naukri';

  // Idempotent reconnect / multi-step save for the SAME candidate's already-active account
  const { data: sameActive } = await supabase
    .from('candidate_portal_accounts')
    .select('id')
    .eq('candidate_id', opts.candidateId)
    .eq('portal', opts.portal)
    .eq('status', 'ACTIVE')
    .eq('account_email', email)
    .limit(1);
  if (sameActive && sameActive.length > 0) {
    return { ok: true };
  }

  // Enforce 3-account lifetime cap (active + deleted)
  const current = await getPortalQuotaAndAccounts(supabase, opts.candidateId, opts.portal);
  if (current.quota.totalCreated >= MAX_ACCOUNTS_PER_PORTAL) {
    await supabase.from('portal_quota_audit_logs').insert({
      candidate_id: opts.candidateId,
      portal: opts.portal,
      action: 'BLOCKED_LIMIT',
      account_email: email,
      account_phone: phone || null,
      actor_user_id: opts.actorUserId || null,
    });
    return {
      ok: false,
      status: 403,
      error: `Lifetime limit reached: maximum ${MAX_ACCOUNTS_PER_PORTAL} ${label} accounts allowed per candidate (${current.quota.activeCount} active, ${current.quota.deletedCount} deleted).`,
    };
  }

  // Enforce global active email/phone uniqueness per portal
  const { data: dupEmail } = await supabase
    .from('candidate_portal_accounts')
    .select('id')
    .eq('portal', opts.portal)
    .eq('status', 'ACTIVE')
    .eq('account_email', email)
    .limit(1);
  if (dupEmail && dupEmail.length > 0) {
    return {
      ok: false,
      status: 409,
      error: `An account with email ${email} already exists on ${label} in JobScout.`,
    };
  }

  if (phoneNorm && phoneNorm.length >= 7) {
    const { data: dupPhone } = await supabase
      .from('candidate_portal_accounts')
      .select('id')
      .eq('portal', opts.portal)
      .eq('status', 'ACTIVE')
      .eq('account_phone_norm', phoneNorm)
      .limit(1);
    if (dupPhone && dupPhone.length > 0) {
      return {
        ok: false,
        status: 409,
        error: `Mobile number ${phone} is already active on ${label} in JobScout.`,
      };
    }
  }

  const { data: created, error } = await supabase
    .from('candidate_portal_accounts')
    .insert({
      candidate_id: opts.candidateId,
      portal: opts.portal,
      account_email: email,
      account_phone: phone || null,
      account_phone_norm: phoneNorm,
      status: 'ACTIVE',
    })
    .select('id')
    .single();

  if (error || !created) {
    const msg = error?.message || 'Failed to reserve portal account slot';
    if (msg.includes('PORTAL_LIMIT_3_EXCEEDED')) {
      await supabase.from('portal_quota_audit_logs').insert({
        candidate_id: opts.candidateId,
        portal: opts.portal,
        action: 'BLOCKED_LIMIT',
        account_email: email,
        account_phone: phone || null,
        actor_user_id: opts.actorUserId || null,
      });
      return {
        ok: false,
        status: 403,
        error: `Lifetime limit reached: maximum ${MAX_ACCOUNTS_PER_PORTAL} ${label} accounts allowed per candidate.`,
      };
    }
    if (msg.includes('uq_cpa_active_portal_email') || msg.includes('uq_cpa_active_portal_phone') || msg.includes('duplicate key')) {
      return {
        ok: false,
        status: 409,
        error: `Duplicate or parallel registration detected: this email or mobile is already active on ${label}.`,
      };
    }
    return { ok: false, status: 500, error: msg };
  }

  await supabase.from('portal_quota_audit_logs').insert({
    candidate_id: opts.candidateId,
    portal: opts.portal,
    action: 'CREATED',
    account_email: email,
    account_phone: phone || null,
    actor_user_id: opts.actorUserId || null,
  });

  return { ok: true };
}

export function createPortalAccountsRoutes(
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();
  router.use(requireAuth);

  // Strict LinkedIn Safety Guard: never store LinkedIn cookies or credentials
  router.use('/:portal', (req: AuthedRequest, res: Response, next) => {
    const p = String(req.params.portal || '').toLowerCase();
    if (p.includes('linkedin')) {
      return res.status(400).json({
        error: 'LinkedIn Co-Pilot is manual-review only; JobScout never stores LinkedIn passwords or session cookies.',
        code: 'LINKEDIN_CREDENTIALS_FORBIDDEN',
      });
    }
    return next();
  });

  async function resolveCandidateId(req: AuthedRequest, requested?: string): Promise<string | null> {
    if (req.user?.role === 'INDIVIDUAL_USER') {
      return req.user.candidate_id || null;
    }
    const cid = String(requested || '').trim();
    if (!cid) return null;
    if (req.user?.role === 'FATHER_ADMIN') return cid;
    // Institute Admin: verify candidate belongs to their institute
    const { data } = await supabase
      .from('candidates')
      .select('id')
      .eq('id', cid)
      .eq('institute_id', req.user?.institute_id || '')
      .limit(1);
    return data && data.length > 0 ? cid : null;
  }

  // Live DB availability check for portal email & normalized phone before registration
  router.get('/:portal/check', async (req: AuthedRequest, res: Response) => {
    const portal = String(req.params.portal || '').toLowerCase();
    if (!VALID_PORTALS.has(portal)) {
      return res.status(400).json({ error: 'Invalid portal. Use naukri, indeed, or shine.' });
    }
    const email = String(req.query.email || '').trim().toLowerCase();
    const phoneRaw = String(req.query.phone || '').trim();
    const phoneNorm = phoneRaw.replace(/[^0-9]/g, '');

    let emailExists = false;
    let phoneExists = false;

    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      const { data } = await supabase
        .from('candidate_portal_accounts')
        .select('id')
        .eq('portal', portal)
        .eq('status', 'ACTIVE')
        .eq('account_email', email)
        .limit(1);
      emailExists = Boolean(data && data.length > 0);
    }

    if (phoneNorm.length >= 7) {
      const { data } = await supabase
        .from('candidate_portal_accounts')
        .select('id')
        .eq('portal', portal)
        .eq('status', 'ACTIVE')
        .eq('account_phone_norm', phoneNorm)
        .limit(1);
      phoneExists = Boolean(data && data.length > 0);
    }

    return res.json({
      ok: true,
      portal,
      emailExists,
      phoneExists,
      available: !emailExists && !phoneExists,
    });
  });

  router.get('/:portal', async (req: AuthedRequest, res: Response) => {
    const portal = String(req.params.portal || '').toLowerCase();
    if (!VALID_PORTALS.has(portal)) {
      return res.status(400).json({ error: 'Invalid portal. Use naukri, indeed, or shine.' });
    }
    const candidateId = await resolveCandidateId(req, String(req.query.candidateId || ''));
    if (!candidateId) {
      return res.status(400).json({ error: 'Valid candidateId is required' });
    }
    const data = await getPortalQuotaAndAccounts(supabase, candidateId, portal);
    return res.json({ ok: true, candidateId, ...data });
  });

  router.post('/:portal', async (req: AuthedRequest, res: Response) => {
    const portal = String(req.params.portal || '').toLowerCase();
    if (!VALID_PORTALS.has(portal)) {
      return res.status(400).json({ error: 'Invalid portal. Use naukri, indeed, or shine.' });
    }
    const body = (req.body || {}) as {
      candidateId?: string;
      accountEmail?: string;
      accountPhone?: string;
    };
    const candidateId = await resolveCandidateId(req, body.candidateId);
    if (!candidateId) {
      return res.status(403).json({ error: 'Unauthorized or missing candidateId' });
    }

    const email = String(body.accountEmail || '').trim().toLowerCase();
    const phone = String(body.accountPhone || '').trim();
    const phoneNorm = phone.replace(/[^0-9]/g, '') || null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'A valid portal account email is required' });
    }
    if (phone && (!phoneNorm || phoneNorm.length < 7 || phoneNorm.length > 15)) {
      return res.status(400).json({ error: 'Portal phone number must contain 7–15 digits.' });
    }

    const current = await getPortalQuotaAndAccounts(supabase, candidateId, portal);

    // Hard lifetime 3-account enforcement (shared across Institute Admin + Candidate, including deleted)
    if (current.quota.totalCreated >= MAX_ACCOUNTS_PER_PORTAL) {
      await supabase.from('portal_quota_audit_logs').insert({
        candidate_id: candidateId,
        portal,
        action: 'BLOCKED_LIMIT',
        account_email: email,
        account_phone: phone || null,
        actor_user_id: req.user?.id || null,
      });
      const updated = await getPortalQuotaAndAccounts(supabase, candidateId, portal);
      return res.status(403).json({
        error: `Lifetime limit reached: maximum ${MAX_ACCOUNTS_PER_PORTAL} ${portal.toUpperCase()} accounts allowed per candidate (${updated.quota.activeCount} active, ${updated.quota.deletedCount} deleted). Attempt has been logged.`,
        quota: updated.quota,
      });
    }

    // Check active email/phone collisions globally for this portal before insert
    const { data: dupEmail } = await supabase
      .from('candidate_portal_accounts')
      .select('id')
      .eq('portal', portal)
      .eq('status', 'ACTIVE')
      .eq('account_email', email)
      .limit(1);
    if (dupEmail && dupEmail.length > 0) {
      return res.status(409).json({ error: `${email} is already active on ${portal.toUpperCase()}. Parallel or duplicate registration blocked.` });
    }
    if (phoneNorm) {
      const { data: dupPhone } = await supabase
        .from('candidate_portal_accounts')
        .select('id')
        .eq('portal', portal)
        .eq('status', 'ACTIVE')
        .eq('account_phone_norm', phoneNorm)
        .limit(1);
      if (dupPhone && dupPhone.length > 0) {
        return res.status(409).json({ error: `Phone ${phone} is already active on ${portal.toUpperCase()}. Parallel or duplicate registration blocked.` });
      }
    }

    const { data: created, error } = await supabase
      .from('candidate_portal_accounts')
      .insert({
        candidate_id: candidateId,
        portal,
        account_email: email,
        account_phone: phone || null,
        account_phone_norm: phoneNorm,
        status: 'ACTIVE',
      })
      .select('*')
      .single();

    if (error || !created) {
      const msg = error?.message || 'Failed to register portal account';
      // Handle atomic DB trigger / unique index race rejections cleanly
      if (msg.includes('PORTAL_LIMIT_3_EXCEEDED')) {
        await supabase.from('portal_quota_audit_logs').insert({
          candidate_id: candidateId,
          portal,
          action: 'BLOCKED_LIMIT',
          account_email: email,
          account_phone: phone || null,
          actor_user_id: req.user?.id || null,
        });
        const updated = await getPortalQuotaAndAccounts(supabase, candidateId, portal);
        return res.status(403).json({
          error: `Lifetime limit reached: maximum ${MAX_ACCOUNTS_PER_PORTAL} ${portal.toUpperCase()} accounts allowed per candidate.`,
          quota: updated.quota,
        });
      }
      if (msg.includes('uq_cpa_active_portal_email') || msg.includes('uq_cpa_active_portal_phone') || msg.includes('duplicate key')) {
        return res.status(409).json({
          error: `Duplicate or parallel registration detected: this email or phone is already active on ${portal.toUpperCase()}.`,
        });
      }
      return res.status(500).json({ error: msg });
    }

    await supabase.from('portal_quota_audit_logs').insert({
      candidate_id: candidateId,
      portal,
      action: 'CREATED',
      account_email: email,
      account_phone: phone || null,
      actor_user_id: req.user?.id || null,
    });

    const updated = await getPortalQuotaAndAccounts(supabase, candidateId, portal);
    return res.status(201).json({ ok: true, account: created, ...updated });
  });

  router.delete('/:id', async (req: AuthedRequest, res: Response) => {
    const id = String(req.params.id || '').trim();
    const { data: existing, error: fetchErr } = await supabase
      .from('candidate_portal_accounts')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Portal account record not found' });
    }

    const allowedCid = await resolveCandidateId(req, existing.candidate_id);
    if (!allowedCid) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    if (existing.status !== 'DELETED') {
      await supabase
        .from('candidate_portal_accounts')
        .update({ status: 'DELETED', deleted_at: new Date().toISOString() })
        .eq('id', id);

      await supabase.from('portal_quota_audit_logs').insert({
        candidate_id: existing.candidate_id,
        portal: existing.portal,
        action: 'DELETED',
        account_email: existing.account_email,
        account_phone: existing.account_phone || null,
        actor_user_id: req.user?.id || null,
      });
    }

    const updated = await getPortalQuotaAndAccounts(supabase, existing.candidate_id, existing.portal);
    return res.json({ ok: true, ...updated });
  });

  return router;
}
