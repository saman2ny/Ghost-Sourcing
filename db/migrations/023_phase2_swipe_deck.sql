-- ============================================================================
-- Migration 023: Phase 2 Swipe Deck, Matches & Preference Vector
-- ============================================================================

CREATE TABLE IF NOT EXISTS swipe_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_id UUID NOT NULL,
  job_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('left', 'right', 'super')),
  skip_reason TEXT,
  est_monthly_surplus_inr NUMERIC(10,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_swipe_events_user ON swipe_events (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  candidate_user_id UUID NOT NULL,
  employer_org_id UUID NOT NULL,
  job_id TEXT NOT NULL,
  is_anonymous_until_match BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL CHECK (status IN ('pending_employer', 'matched', 'declined', 'scheduled')),
  matched_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (candidate_user_id, employer_org_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_candidate ON matches (candidate_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_employer ON matches (employer_org_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS swipe_preferences_vector (
  user_id UUID PRIMARY KEY,
  min_surplus_inr NUMERIC(10,2) DEFAULT 0,
  preferred_cities JSONB NOT NULL DEFAULT '[]'::jsonb,
  preferred_work_modes JSONB NOT NULL DEFAULT '["remote","hybrid","onsite"]'::jsonb,
  skill_weights JSONB NOT NULL DEFAULT '{}'::jsonb,
  company_penalties JSONB NOT NULL DEFAULT '{}'::jsonb,
  housing_type TEXT NOT NULL DEFAULT 'solo_1bhk' CHECK (housing_type IN ('pg_shared', 'shared_2bhk', 'solo_1bhk')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
