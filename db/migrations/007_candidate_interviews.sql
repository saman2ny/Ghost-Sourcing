-- ============================================================================
-- Migration 007: Per-Institute Candidate Interview & Round Tracker
-- ============================================================================
-- Stores company, interview round, status, schedule date, offer CTC, and notes
-- strictly isolated per institute (`institute_id`).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.candidate_interviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID REFERENCES public.institutes(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  candidate_name TEXT NOT NULL,
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'Naukri',
  round TEXT NOT NULL DEFAULT 'Screening',
  status TEXT NOT NULL DEFAULT 'SCHEDULED',
  interview_date TEXT,
  ctc_offered TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_candidate_interviews_inst
  ON public.candidate_interviews (institute_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_candidate_interviews_cand
  ON public.candidate_interviews (candidate_id, updated_at DESC);

ALTER TABLE public.candidate_interviews ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'candidate_interviews' AND policyname = 'tenant_isolation_candidate_interviews'
  ) THEN
    CREATE POLICY tenant_isolation_candidate_interviews
      ON public.candidate_interviews
      USING (
        current_setting('app.role', true) = 'FATHER_ADMIN'
        OR institute_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        OR candidate_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
      );
  END IF;
END $$;
