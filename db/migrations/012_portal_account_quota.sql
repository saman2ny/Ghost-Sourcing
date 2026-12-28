-- 012_portal_account_quota.sql
-- Permanent 3-account lifetime quota per portal (naukri, indeed, shine) per candidate
-- Soft-deletes preserve lifetime creation counts and log blocked >3 attempts.

CREATE TABLE IF NOT EXISTS public.candidate_portal_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  portal TEXT NOT NULL CHECK (portal IN ('naukri', 'indeed', 'shine')),
  account_email TEXT NOT NULL,
  account_phone TEXT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DELETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_cpa_candidate_portal
  ON public.candidate_portal_accounts (candidate_id, portal, created_at DESC);

CREATE TABLE IF NOT EXISTS public.portal_quota_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  portal TEXT NOT NULL CHECK (portal IN ('naukri', 'indeed', 'shine')),
  action TEXT NOT NULL CHECK (action IN ('CREATED', 'DELETED', 'BLOCKED_LIMIT')),
  account_email TEXT NULL,
  account_phone TEXT NULL,
  actor_user_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pqal_candidate_portal
  ON public.portal_quota_audit_logs (candidate_id, portal, created_at DESC);
