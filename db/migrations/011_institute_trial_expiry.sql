-- 011_institute_trial_expiry.sql
-- Adds 7-day Free Pilot trial expiry tracking to institutes

ALTER TABLE public.institutes
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ NULL;

-- Backfill existing 5-seat pilot organizations so they have a live 7-day countdown
UPDATE public.institutes
SET trial_ends_at = COALESCE(created_at, NOW()) + INTERVAL '7 days'
WHERE trial_ends_at IS NULL
  AND max_candidates <= 5
  AND status = 'ACTIVE';
