-- ============================================================================
-- Migration 016: Employer-Assigned L1 Screening Invites & Isolated Anonymous
-- Assessment Portal (`/assess/:token`)
-- ============================================================================
-- Ensures L1 screening is strictly owned & assigned by Employers for their
-- specific company/role, and anonymous/external applicants take the proctored
-- test on a completely isolated screen (zero mingling with Candidate Portal).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.employer_l1_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id UUID NOT NULL REFERENCES public.employers(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.employer_jobs(id) ON DELETE SET NULL,
  share_token TEXT NOT NULL UNIQUE,
  company_name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  domain_key TEXT NOT NULL,
  domain_label TEXT NOT NULL,
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE SET NULL,
  applicant_name TEXT,
  applicant_email TEXT,
  status TEXT NOT NULL DEFAULT 'INVITED'
    CHECK (status IN ('INVITED', 'IN_PROGRESS', 'PASSED', 'FAILED', 'DISQUALIFIED')),
  mcq_score INTEGER,
  scenario_score INTEGER,
  total_score INTEGER,
  failure_reasons TEXT[] NOT NULL DEFAULT '{}',
  tab_switches INTEGER NOT NULL DEFAULT 0,
  paste_attempts INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emp_l1_inv_emp ON public.employer_l1_invites(employer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emp_l1_inv_tok ON public.employer_l1_invites(share_token);
