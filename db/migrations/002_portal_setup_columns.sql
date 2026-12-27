-- Non-destructive migration for existing databases: adds HR profile + per-portal setup columns
ALTER TABLE candidates
  ADD COLUMN IF NOT EXISTS work_status TEXT NOT NULL DEFAULT 'EXPERIENCED' CHECK (work_status IN ('FRESHER', 'EXPERIENCED')),
  ADD COLUMN IF NOT EXISTS total_experience_years NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_ctc TEXT,
  ADD COLUMN IF NOT EXISTS expected_ctc TEXT,
  ADD COLUMN IF NOT EXISTS notice_period TEXT,
  ADD COLUMN IF NOT EXISTS naukri_email TEXT,
  ADD COLUMN IF NOT EXISTS encrypted_naukri_password TEXT,
  ADD COLUMN IF NOT EXISTS encrypted_naukri_storage_state TEXT,
  ADD COLUMN IF NOT EXISTS naukri_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED' CHECK (naukri_status IN ('NOT_CONNECTED', 'SETUP_IN_PROGRESS', 'OTP_RELAY_PENDING', 'ACTIVE', 'OTP_REQUIRED', 'PAUSED', 'SETUP_FAILED')),
  ADD COLUMN IF NOT EXISTS indeed_email TEXT,
  ADD COLUMN IF NOT EXISTS encrypted_indeed_password TEXT,
  ADD COLUMN IF NOT EXISTS encrypted_indeed_storage_state TEXT,
  ADD COLUMN IF NOT EXISTS indeed_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED' CHECK (indeed_status IN ('NOT_CONNECTED', 'SETUP_IN_PROGRESS', 'OTP_RELAY_PENDING', 'ACTIVE', 'OTP_REQUIRED', 'PAUSED', 'SETUP_FAILED')),
  ADD COLUMN IF NOT EXISTS global_status TEXT NOT NULL DEFAULT 'NOT_CONNECTED';

NOTIFY pgrst, 'reload schema';
