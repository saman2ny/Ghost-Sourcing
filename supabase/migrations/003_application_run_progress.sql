-- Live run progress support
ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS run_ref TEXT;
ALTER TABLE applied_jobs ADD COLUMN IF NOT EXISTS location TEXT;
CREATE INDEX IF NOT EXISTS idx_applied_jobs_run_ref ON applied_jobs (run_ref);
CREATE INDEX IF NOT EXISTS idx_applied_jobs_candidate_run_ref ON applied_jobs (candidate_id, run_ref);
