-- ============================================================================
-- AutoShortlist Level-5 Microservices — Complete Single-File Supabase Setup
-- Includes: pgcrypto, all tables, constraints, GIN indexes, atomic RPCs,
--           and 3 ready-to-use demo logins (Father, Institute, Individual).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Clean reset so legacy schema.sql tables don't conflict with Level-5 columns
DROP TABLE IF EXISTS applied_jobs CASCADE;
DROP TABLE IF EXISTS platform_users CASCADE;
DROP TABLE IF EXISTS candidates CASCADE;
DROP TABLE IF EXISTS institutes CASCADE;

-- ============================================================================
-- 1. Institutes (B2B Tenants)
-- ============================================================================
CREATE TABLE institutes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  admin_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'REVOKED')),
  granted_modules TEXT[] NOT NULL DEFAULT ARRAY['naukri']::TEXT[],
  granted_regions TEXT[] NOT NULL DEFAULT ARRAY['India']::TEXT[],
  max_candidates INT NOT NULL DEFAULT 20 CHECK (max_candidates > 0),
  candidates_created_count INT NOT NULL DEFAULT 0 CHECK (candidates_created_count >= 0),
  token_limit BIGINT NOT NULL DEFAULT 1000000 CHECK (token_limit > 0),
  tokens_used BIGINT NOT NULL DEFAULT 0 CHECK (tokens_used >= 0),
  daily_apply_cap_per_candidate INT NOT NULL DEFAULT 25 CHECK (daily_apply_cap_per_candidate BETWEEN 1 AND 50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. Candidates (Institute Students & Individual Subscribers)
-- ============================================================================
CREATE TABLE candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_type TEXT NOT NULL CHECK (tenant_type IN ('INSTITUTE', 'INDIVIDUAL')),
  institute_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  locked_full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  current_location TEXT,
  work_status TEXT NOT NULL DEFAULT 'EXPERIENCED' CHECK (work_status IN ('FRESHER', 'EXPERIENCED')),
  total_experience_years NUMERIC NOT NULL DEFAULT 0,
  current_ctc TEXT,
  expected_ctc TEXT,
  notice_period TEXT,
  granted_modules TEXT[] NOT NULL DEFAULT ARRAY['naukri']::TEXT[],
  target_regions TEXT[] NOT NULL DEFAULT ARRAY['India']::TEXT[],
  target_roles TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  approved_keywords TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  daily_apply_cap INT NOT NULL DEFAULT 25 CHECK (daily_apply_cap BETWEEN 1 AND 50),
  base_cv_html TEXT,
  existing_cv_score INT CHECK (existing_cv_score IS NULL OR (existing_cv_score BETWEEN 0 AND 100)),
  master_cv_score INT CHECK (master_cv_score IS NULL OR (master_cv_score BETWEEN 0 AND 100)),
  cv_rating_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  naukri_email TEXT,
  encrypted_naukri_password TEXT,
  encrypted_naukri_storage_state TEXT,
  naukri_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED' CHECK (naukri_status IN ('NOT_CONNECTED', 'SETUP_IN_PROGRESS', 'OTP_RELAY_PENDING', 'ACTIVE', 'OTP_REQUIRED', 'PAUSED', 'SETUP_FAILED')),
  indeed_email TEXT,
  encrypted_indeed_password TEXT,
  encrypted_indeed_storage_state TEXT,
  indeed_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED' CHECK (indeed_status IN ('NOT_CONNECTED', 'SETUP_IN_PROGRESS', 'OTP_RELAY_PENDING', 'ACTIVE', 'OTP_REQUIRED', 'PAUSED', 'SETUP_FAILED')),
  global_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED',
  encrypted_password TEXT,
  encrypted_storage_state TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_SESSION' CHECK (status IN ('PENDING_SESSION', 'ACTIVE', 'VERIFICATION_REQUIRED', 'OTP_REQUIRED', 'PAUSED')),
  name_mismatch_flag BOOLEAN NOT NULL DEFAULT FALSE,
  mismatch_detected_name TEXT,
  auto_apply_paused BOOLEAN NOT NULL DEFAULT FALSE,
  applied_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_candidate_tenant_scope CHECK (
    (tenant_type = 'INSTITUTE' AND institute_id IS NOT NULL) OR
    (tenant_type = 'INDIVIDUAL' AND institute_id IS NULL)
  )
);

CREATE INDEX idx_candidates_institute_status ON candidates (institute_id, status);
CREATE INDEX idx_candidates_applied_history_gin ON candidates USING GIN (applied_history);

-- ============================================================================
-- 3. Platform Users (Closed-Door Auth)
-- ============================================================================
CREATE TABLE platform_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('FATHER_ADMIN', 'INSTITUTE_ADMIN', 'INDIVIDUAL_USER', 'OPS_SUPPORT')),
  institute_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  candidate_id UUID UNIQUE REFERENCES candidates(id) ON DELETE CASCADE,
  must_reset_password BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_login_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. Applied Jobs (Cross-Module Deduplication & Audit)
-- ============================================================================
CREATE TABLE applied_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  module TEXT NOT NULL CHECK (module IN ('naukri', 'indeed', 'global')),
  external_job_id TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT,
  url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('APPLIED', 'EXTERNAL_REDIRECT', 'FAILED')),
  fit_score INT,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (candidate_id, module, external_job_id)
);

CREATE INDEX idx_applied_jobs_candidate_applied_at ON applied_jobs (candidate_id, applied_at DESC);

-- ============================================================================
-- 5. Atomic RPCs & Encryption Vault Helpers
-- ============================================================================
CREATE OR REPLACE FUNCTION append_candidate_application(
  p_candidate_id UUID,
  p_entry JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE candidates
  SET applied_history = COALESCE(applied_history, '[]'::jsonb) || jsonb_build_array(p_entry)
  WHERE id = p_candidate_id;
END;
$$;

CREATE OR REPLACE FUNCTION increment_institute_tokens(
  p_institute_id UUID,
  p_tokens BIGINT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_updated BIGINT;
BEGIN
  UPDATE institutes
  SET tokens_used = tokens_used + GREATEST(p_tokens, 0)
  WHERE id = p_institute_id
  RETURNING tokens_used INTO v_updated;

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION encrypt_vault_text(
  p_plain TEXT,
  p_secret TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF p_plain IS NULL OR length(p_plain) = 0 THEN
    RETURN NULL;
  END IF;
  RETURN encode(pgp_sym_encrypt(p_plain, p_secret), 'base64');
END;
$$;

CREATE OR REPLACE FUNCTION decrypt_vault_text(
  p_cipher TEXT,
  p_secret TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF p_cipher IS NULL OR length(p_cipher) = 0 THEN
    RETURN NULL;
  END IF;
  RETURN pgp_sym_decrypt(decode(p_cipher, 'base64'), p_secret);
END;
$$;

-- ============================================================================
-- 6. Seed 3 Demo Logins (Father Admin, Institute Admin, Individual User)
-- ============================================================================
DO $$
DECLARE
  v_inst_id UUID;
  v_cand_id UUID;
BEGIN
  -- 1. Father Admin: father@autoshortlist.local / ChangeMe@123
  INSERT INTO platform_users (email, password_hash, role, must_reset_password, is_active, is_login_revoked)
  VALUES (
    'father@autoshortlist.local',
    crypt('ChangeMe@123', gen_salt('bf', 10)),
    'FATHER_ADMIN',
    FALSE,
    TRUE,
    FALSE
  );

  -- 2. Demo Institute + Institute Admin: institute@dreamplacers.in / Institute@123
  INSERT INTO institutes (name, admin_email, status, granted_modules, granted_regions, max_candidates, token_limit)
  VALUES ('DREAM PLACERS ACADEMY', 'institute@dreamplacers.in', 'ACTIVE', ARRAY['naukri','indeed','global'], ARRAY['India','Bengaluru','Chennai'], 25, 1000000)
  RETURNING id INTO v_inst_id;

  INSERT INTO platform_users (email, password_hash, role, institute_id, must_reset_password, is_active, is_login_revoked)
  VALUES (
    'institute@dreamplacers.in',
    crypt('Institute@123', gen_salt('bf', 10)),
    'INSTITUTE_ADMIN',
    v_inst_id,
    FALSE,
    TRUE,
    FALSE
  );

  -- 3. Demo Individual Candidate + User: sam.antony@autoshortlist.local / Individual@123
  INSERT INTO candidates (tenant_type, institute_id, locked_full_name, email, current_location, granted_modules, target_regions, target_roles, approved_keywords, status)
  VALUES ('INDIVIDUAL', NULL, 'Sam Antony', 'sam.antony@autoshortlist.local', 'Bengaluru', ARRAY['naukri','indeed','global'], ARRAY['India','Bengaluru'], ARRAY['Node.js Developer','Full Stack Engineer'], ARRAY['Node.js','TypeScript','React','PostgreSQL','Express'], 'ACTIVE')
  RETURNING id INTO v_cand_id;

  INSERT INTO platform_users (email, password_hash, role, candidate_id, must_reset_password, is_active, is_login_revoked)
  VALUES (
    'sam.antony@autoshortlist.local',
    crypt('Individual@123', gen_salt('bf', 10)),
    'INDIVIDUAL_USER',
    v_cand_id,
    FALSE,
    TRUE,
    FALSE
  );
END $$;
