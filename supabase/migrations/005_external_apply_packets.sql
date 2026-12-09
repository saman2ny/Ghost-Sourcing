-- External apply packet/artifact support (additive)
ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS ats_platform TEXT;
ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS confirmation_ref TEXT;
ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS pipeline_stage TEXT;
ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS application_artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  applied_job_id UUID NOT NULL UNIQUE REFERENCES applied_jobs(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  institute_id UUID REFERENCES institutes(id) ON DELETE CASCADE,
  ats_platform TEXT,
  source_url TEXT,
  tailored_cv_html TEXT,
  tailored_cv_path TEXT,
  cover_letter_text TEXT,
  pre_submit_screenshot_path TEXT,
  confirmation_screenshot_path TEXT,
  jd_snapshot TEXT,
  submitted_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  emphasized_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  step_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
  confirmation_ref TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_application_artifacts_candidate_id ON application_artifacts(candidate_id);
CREATE INDEX IF NOT EXISTS idx_application_artifacts_applied_job_id ON application_artifacts(applied_job_id);
CREATE INDEX IF NOT EXISTS idx_applied_jobs_pipeline_stage ON applied_jobs(pipeline_stage);
