-- ============================================================================
-- Migration 008: Dynamic ATS Board Registry, Salary/Contacts & Application Audit
-- ============================================================================
-- Additive & safe: preserves all existing tables and columns.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ats_boards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company TEXT NOT NULL,
  ats TEXT NOT NULL CHECK (ats IN ('greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'recruitee', 'personio', 'teamtailor', 'pinpoint', 'breezy', 'bamboohr', 'rippling', 'workday', 'oraclehcm', 'aggregator', 'jobspy')),
  slug TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_success_at TIMESTAMPTZ,
  consecutive_failures INT NOT NULL DEFAULT 0,
  consecutive_404s INT NOT NULL DEFAULT 0,
  active_job_count INT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ats, slug)
);

CREATE INDEX IF NOT EXISTS idx_ats_boards_enabled ON public.ats_boards (enabled, ats);

CREATE TABLE IF NOT EXISTS public.ats_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  board_slug TEXT NOT NULL,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  description_text TEXT,
  description_html TEXT,
  apply_url TEXT,
  hosted_url TEXT,
  posted_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  is_stale_ghost_risk BOOLEAN NOT NULL DEFAULT false,
  salary_min_inr_lpa NUMERIC(8,2),
  salary_max_inr_lpa NUMERIC(8,2),
  salary_source TEXT NOT NULL DEFAULT 'unknown' CHECK (salary_source IN ('parsed', 'estimated', 'unknown')),
  hiring_contacts JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_ats_jobs_status ON public.ats_jobs (status, is_stale_ghost_risk, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS public.application_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  track TEXT NOT NULL CHECK (track IN ('ats', 'naukri', 'global')),
  source TEXT NOT NULL,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_application_audit_cand_day
  ON public.application_audit (candidate_id, applied_at DESC);
