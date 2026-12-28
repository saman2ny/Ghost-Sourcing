-- ============================================================================
-- Migration 015: Strict L1 Domain Screening Engine & Proctoring Audit Table
-- ============================================================================
-- Enforces authentic domain verification where weak or generic answers TRULY
-- FAIL and proctoring violations (tab switching) trigger DISQUALIFIED.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.l1_screening_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  domain_key TEXT NOT NULL,
  domain_label TEXT NOT NULL,
  difficulty TEXT NOT NULL DEFAULT 'L1_STRICT',
  questions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  answers_json JSONB,
  mcq_score INTEGER NOT NULL DEFAULT 0,
  scenario_score INTEGER NOT NULL DEFAULT 0,
  total_score INTEGER NOT NULL DEFAULT 0,
  pass_threshold INTEGER NOT NULL DEFAULT 75,
  verdict TEXT NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (verdict IN ('IN_PROGRESS', 'PASSED', 'FAILED', 'DISQUALIFIED')),
  failure_reasons TEXT[] NOT NULL DEFAULT '{}',
  tab_switches INTEGER NOT NULL DEFAULT 0,
  paste_attempts INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_l1_attempts_cand ON public.l1_screening_attempts(candidate_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_l1_attempts_verdict ON public.l1_screening_attempts(verdict, domain_key);

ALTER TABLE public.candidates
  ADD COLUMN IF NOT EXISTS l1_screening_status TEXT NOT NULL DEFAULT 'NOT_TAKEN'
    CHECK (l1_screening_status IN ('NOT_TAKEN', 'PASSED', 'FAILED', 'DISQUALIFIED')),
  ADD COLUMN IF NOT EXISTS l1_screening_domain TEXT,
  ADD COLUMN IF NOT EXISTS l1_screening_score INTEGER,
  ADD COLUMN IF NOT EXISTS l1_verified_at TIMESTAMPTZ;
