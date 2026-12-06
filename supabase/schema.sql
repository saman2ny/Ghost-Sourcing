-- AutoShortlist (Engine: NaukriGhost) — PostgreSQL / Supabase Schema
-- Run this in the Supabase SQL Editor or via psql.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. Institutes (Tenants)
-- ============================================================================
CREATE TABLE IF NOT EXISTS institutes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  admin_email TEXT NOT NULL,
  plan_tier TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (plan_tier IN ('ACTIVE', 'PAUSED')),
  daily_candidate_limit INT NOT NULL DEFAULT 20 CHECK (daily_candidate_limit > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. Candidates
-- ============================================================================
CREATE TABLE IF NOT EXISTS candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  naukri_email TEXT NOT NULL,
  naukri_password_enc TEXT NOT NULL,
  storage_state_enc TEXT,
  approved_keywords TEXT[] NOT NULL DEFAULT '{}',
  base_cv_html TEXT,
  notice_period TEXT,
  expected_ctc TEXT,
  current_location TEXT,
  total_experience TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'VERIFICATION_REQUIRED', 'PLACED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_institute_status
  ON candidates (institute_id, status);

-- ============================================================================
-- 3. Applied Jobs (Deduplication & Audit Trail)
-- ============================================================================
CREATE TABLE IF NOT EXISTS applied_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES institutes(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  naukri_job_id TEXT NOT NULL,
  job_title TEXT NOT NULL,
  company_name TEXT,
  job_url TEXT NOT NULL,
  jd_text TEXT,
  fit_score INT,
  status TEXT NOT NULL CHECK (status IN ('APPLIED', 'EXTERNAL_REDIRECT', 'FAILED')),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (candidate_id, naukri_job_id)
);

CREATE INDEX IF NOT EXISTS idx_applied_jobs_candidate
  ON applied_jobs (candidate_id);

CREATE INDEX IF NOT EXISTS idx_applied_jobs_institute_applied_at
  ON applied_jobs (institute_id, applied_at DESC);

-- ============================================================================
-- 4. Encryption Helper RPCs (pgcrypto symmetric encryption, base64-encoded TEXT)
-- ============================================================================

-- Insert or update a candidate with encrypted Naukri password & storageState
CREATE OR REPLACE FUNCTION upsert_candidate_encrypted(
  p_institute_id UUID,
  p_full_name TEXT,
  p_email TEXT,
  p_naukri_email TEXT,
  p_naukri_password TEXT,
  p_storage_state TEXT,
  p_approved_keywords TEXT[],
  p_base_cv_html TEXT,
  p_notice_period TEXT,
  p_expected_ctc TEXT,
  p_current_location TEXT,
  p_total_experience TEXT,
  p_secret TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_candidate_id UUID;
BEGIN
  INSERT INTO candidates (
    institute_id,
    full_name,
    email,
    naukri_email,
    naukri_password_enc,
    storage_state_enc,
    approved_keywords,
    base_cv_html,
    notice_period,
    expected_ctc,
    current_location,
    total_experience,
    status
  )
  VALUES (
    p_institute_id,
    p_full_name,
    p_email,
    p_naukri_email,
    encode(pgp_sym_encrypt(p_naukri_password, p_secret), 'base64'),
    CASE
      WHEN p_storage_state IS NOT NULL AND length(p_storage_state) > 0
      THEN encode(pgp_sym_encrypt(p_storage_state, p_secret), 'base64')
      ELSE NULL
    END,
    COALESCE(p_approved_keywords, '{}'),
    p_base_cv_html,
    p_notice_period,
    p_expected_ctc,
    p_current_location,
    p_total_experience,
    'ACTIVE'
  )
  ON CONFLICT (email) DO UPDATE SET
    institute_id = EXCLUDED.institute_id,
    full_name = EXCLUDED.full_name,
    naukri_email = EXCLUDED.naukri_email,
    naukri_password_enc = EXCLUDED.naukri_password_enc,
    storage_state_enc = COALESCE(EXCLUDED.storage_state_enc, candidates.storage_state_enc),
    approved_keywords = EXCLUDED.approved_keywords,
    base_cv_html = COALESCE(EXCLUDED.base_cv_html, candidates.base_cv_html),
    notice_period = EXCLUDED.notice_period,
    expected_ctc = EXCLUDED.expected_ctc,
    current_location = EXCLUDED.current_location,
    total_experience = EXCLUDED.total_experience,
    status = 'ACTIVE'
  RETURNING id INTO v_candidate_id;

  RETURN v_candidate_id;
END;
$$;

-- Fetch all ACTIVE candidates belonging to ACTIVE institutes (with decrypted secrets),
-- enforcing each institute's daily_candidate_limit.
CREATE OR REPLACE FUNCTION get_active_candidates_with_secrets(
  p_secret TEXT
)
RETURNS TABLE (
  id UUID,
  institute_id UUID,
  institute_name TEXT,
  institute_admin_email TEXT,
  full_name TEXT,
  email TEXT,
  naukri_email TEXT,
  naukri_password TEXT,
  storage_state TEXT,
  approved_keywords TEXT[],
  base_cv_html TEXT,
  notice_period TEXT,
  expected_ctc TEXT,
  current_location TEXT,
  total_experience TEXT,
  status TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  RETURN QUERY
  WITH ranked AS (
    SELECT
      c.*,
      i.name AS inst_name,
      i.admin_email AS inst_admin_email,
      i.daily_candidate_limit,
      ROW_NUMBER() OVER (PARTITION BY c.institute_id ORDER BY c.created_at ASC) AS rn
    FROM candidates c
    INNER JOIN institutes i ON i.id = c.institute_id
    WHERE c.status = 'ACTIVE'
      AND i.plan_tier = 'ACTIVE'
  )
  SELECT
    r.id,
    r.institute_id,
    r.inst_name,
    r.inst_admin_email,
    r.full_name,
    r.email,
    r.naukri_email,
    pgp_sym_decrypt(decode(r.naukri_password_enc, 'base64'), p_secret) AS naukri_password,
    CASE
      WHEN r.storage_state_enc IS NOT NULL AND length(r.storage_state_enc) > 0
      THEN pgp_sym_decrypt(decode(r.storage_state_enc, 'base64'), p_secret)
      ELSE NULL
    END AS storage_state,
    r.approved_keywords,
    r.base_cv_html,
    r.notice_period,
    r.expected_ctc,
    r.current_location,
    r.total_experience,
    r.status,
    r.created_at
  FROM ranked r
  WHERE r.rn <= r.daily_candidate_limit;
END;
$$;

-- Fetch a single candidate by ID with decrypted password & storageState
CREATE OR REPLACE FUNCTION get_candidate_with_secrets(
  p_candidate_id UUID,
  p_secret TEXT
)
RETURNS TABLE (
  id UUID,
  institute_id UUID,
  institute_name TEXT,
  institute_admin_email TEXT,
  full_name TEXT,
  email TEXT,
  naukri_email TEXT,
  naukri_password TEXT,
  storage_state TEXT,
  approved_keywords TEXT[],
  base_cv_html TEXT,
  notice_period TEXT,
  expected_ctc TEXT,
  current_location TEXT,
  total_experience TEXT,
  status TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  RETURN QUERY
  SELECT
    c.id,
    c.institute_id,
    i.name AS institute_name,
    i.admin_email AS institute_admin_email,
    c.full_name,
    c.email,
    c.naukri_email,
    pgp_sym_decrypt(decode(c.naukri_password_enc, 'base64'), p_secret) AS naukri_password,
    CASE
      WHEN c.storage_state_enc IS NOT NULL AND length(c.storage_state_enc) > 0
      THEN pgp_sym_decrypt(decode(c.storage_state_enc, 'base64'), p_secret)
      ELSE NULL
    END AS storage_state,
    c.approved_keywords,
    c.base_cv_html,
    c.notice_period,
    c.expected_ctc,
    c.current_location,
    c.total_experience,
    c.status,
    c.created_at
  FROM candidates c
  INNER JOIN institutes i ON i.id = c.institute_id
  WHERE c.id = p_candidate_id
    AND c.status = 'ACTIVE'
    AND i.plan_tier = 'ACTIVE';
END;
$$;

-- Update encrypted storageState for a candidate
CREATE OR REPLACE FUNCTION update_candidate_storage_state(
  p_candidate_id UUID,
  p_storage_state TEXT,
  p_secret TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  UPDATE candidates
  SET storage_state_enc = encode(pgp_sym_encrypt(p_storage_state, p_secret), 'base64')
  WHERE id = p_candidate_id;
END;
$$;
