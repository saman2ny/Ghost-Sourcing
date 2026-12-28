-- ============================================================================
-- Migration 014: Self-Serve Employer Portal, Employer Jobs, Interview Pipeline,
-- and Institute Verified Shortlist Share Links
-- ============================================================================

-- 1. Employers table (self-serve zero-IT-setup employer onboarding + verification)
CREATE TABLE IF NOT EXISTS public.employers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name TEXT NOT NULL,
  work_email TEXT NOT NULL UNIQUE,
  company_domain TEXT NOT NULL,
  company_website TEXT,
  contact_name TEXT NOT NULL,
  contact_phone TEXT,
  company_size TEXT NOT NULL DEFAULT '11-50',
  industry TEXT NOT NULL DEFAULT 'Technology & SaaS',
  city TEXT NOT NULL DEFAULT 'Bengaluru',
  country TEXT NOT NULL DEFAULT 'India',
  gst_or_cin TEXT,
  verification_status TEXT NOT NULL DEFAULT 'VERIFIED'
    CHECK (verification_status IN ('PENDING_VERIFICATION', 'VERIFIED', 'SUSPENDED')),
  domain_trust_tier TEXT NOT NULL DEFAULT 'CORPORATE'
    CHECK (domain_trust_tier IN ('CORPORATE', 'PERSONAL_REVIEW')),
  plan_tier TEXT NOT NULL DEFAULT 'FREE_SELF_SERVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employers_status ON public.employers(verification_status);
CREATE INDEX IF NOT EXISTS idx_employers_domain ON public.employers(company_domain);

-- 2. Extend platform_users to support EMPLOYER_USER role and employer_id foreign key
ALTER TABLE public.platform_users
  ADD COLUMN IF NOT EXISTS employer_id UUID REFERENCES public.employers(id) ON DELETE CASCADE;

DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT conname INTO con_name
  FROM pg_constraint
  WHERE conrelid = 'public.platform_users'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%FATHER_ADMIN%';

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.platform_users DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE public.platform_users
  ADD CONSTRAINT platform_users_role_check
  CHECK (role IN ('FATHER_ADMIN', 'INSTITUTE_ADMIN', 'INDIVIDUAL_USER', 'OPS_SUPPORT', 'EMPLOYER_USER'));

-- 3. Employer Direct Jobs / Hiring Drives
CREATE TABLE IF NOT EXISTS public.employer_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id UUID NOT NULL REFERENCES public.employers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  skills TEXT[] NOT NULL DEFAULT '{}',
  experience_band TEXT NOT NULL DEFAULT '0-1',
  location TEXT NOT NULL DEFAULT 'Remote / India',
  work_mode TEXT NOT NULL DEFAULT 'Hybrid',
  ctc_range TEXT,
  openings INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PAUSED', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employer_jobs_emp ON public.employer_jobs(employer_id, status);

-- 4. Employer Interview Requests (Reverse Recruiting: Employer -> Candidate / Institute)
CREATE TABLE IF NOT EXISTS public.employer_interview_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id UUID NOT NULL REFERENCES public.employers(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.employer_jobs(id) ON DELETE SET NULL,
  role_title TEXT NOT NULL,
  ctc_offered TEXT,
  interview_mode TEXT NOT NULL DEFAULT 'Video Call',
  proposed_slot TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'REQUESTED'
    CHECK (status IN ('REQUESTED', 'ACCEPTED', 'SCHEDULED', 'HIRED', 'DECLINED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_eir_employer ON public.employer_interview_requests(employer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_eir_candidate ON public.employer_interview_requests(candidate_id, created_at DESC);

-- 5. Institute Verified Shortlist Share Links (Zero-Setup Public/Employer Bridge)
CREATE TABLE IF NOT EXISTS public.institute_shortlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institute_id UUID NOT NULL REFERENCES public.institutes(id) ON DELETE CASCADE,
  share_token TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  role_focus TEXT,
  candidate_ids UUID[] NOT NULL DEFAULT '{}',
  views_count INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inst_shortlists_inst ON public.institute_shortlists(institute_id, created_at DESC);
