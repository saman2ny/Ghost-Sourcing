-- ============================================================================
-- Migration 006: Account Safety, Co-Pilot Split, Fact-Locked CV & Anti-Cloning
-- Additive, idempotent migration preserving all existing tables & constraints.
-- ============================================================================

-- 1. Portal Sessions State Machine (per-candidate, per-portal safety isolation)
CREATE TABLE IF NOT EXISTS portal_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  portal TEXT NOT NULL CHECK (portal IN ('naukri', 'indeed', 'linkedin', 'global')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'PAUSED_FOR_VERIFICATION', 'COOLDOWN', 'DISCONNECTED')
  ),
  pause_reason TEXT CHECK (
    pause_reason IS NULL OR pause_reason IN ('CAPTCHA', 'OTP', 'RATE_LIMIT', 'AUTH_EXPIRED')
  ),
  paused_at TIMESTAMPTZ,
  execution_mode TEXT NOT NULL DEFAULT 'AUTO_PILOT' CHECK (
    execution_mode IN ('AUTO_PILOT', 'CO_PILOT')
  ),
  last_verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (candidate_id, portal)
);

CREATE INDEX IF NOT EXISTS idx_portal_sessions_tenant_status
  ON portal_sessions (tenant_id, portal, status);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_candidate
  ON portal_sessions (candidate_id, portal);

ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'portal_sessions' AND policyname = 'portal_sessions_tenant_isolation'
  ) THEN
    CREATE POLICY portal_sessions_tenant_isolation ON portal_sessions
      USING (
        current_setting('app.role', true) = 'FATHER_ADMIN'
        OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        OR candidate_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      );
  END IF;
END $$;

-- 2. Additive columns on candidates (fact-locked structured master resume + execution mode)
ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'AUTO_PILOT'
    CHECK (execution_mode IN ('AUTO_PILOT', 'CO_PILOT'));

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS master_resume_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS resume_template_id TEXT;

-- 3. Additive columns on applied_jobs (Co-Pilot PENDING_REVIEW, idempotency, signed PDF)
ALTER TABLE applied_jobs
  ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'AUTO_PILOT'
    CHECK (execution_mode IN ('AUTO_PILOT', 'CO_PILOT'));

ALTER TABLE applied_jobs
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE applied_jobs
  ADD COLUMN IF NOT EXISTS suggested_answers JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE applied_jobs
  ADD COLUMN IF NOT EXISTS signed_pdf_url TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_applied_jobs_idempotency_key
  ON applied_jobs (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Expand applied_jobs.status check constraint to include PENDING_REVIEW (Co-Pilot)
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'applied_jobs'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%EXTERNAL_REDIRECT%'
  LIMIT 1;

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE applied_jobs DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE applied_jobs
    ADD CONSTRAINT applied_jobs_status_check
    CHECK (status IN ('APPLIED', 'EXTERNAL_REDIRECT', 'PENDING_REVIEW', 'FAILED'));
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- 4. Cohort Similarity Check (Anti-Twin Resumes) with Tenant RLS
CREATE TABLE IF NOT EXISTS jd_resume_fingerprints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  jd_hash TEXT NOT NULL,
  template_id TEXT NOT NULL,
  normalized_tokens TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  trigrams TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  max_cohort_similarity NUMERIC(5,4) NOT NULL DEFAULT 0,
  routed_to_copilot BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (candidate_id, jd_hash)
);

CREATE INDEX IF NOT EXISTS idx_jd_resume_fingerprints_tenant_jd
  ON jd_resume_fingerprints (tenant_id, jd_hash);

ALTER TABLE jd_resume_fingerprints ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'jd_resume_fingerprints' AND policyname = 'jd_resume_fingerprints_tenant_isolation'
  ) THEN
    CREATE POLICY jd_resume_fingerprints_tenant_isolation ON jd_resume_fingerprints
      USING (
        current_setting('app.role', true) = 'FATHER_ADMIN'
        OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        OR candidate_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      );
  END IF;
END $$;
