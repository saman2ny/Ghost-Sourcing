-- ============================================================================
-- Migration 020: Multi-Tenant Institute & Employer Scoping on `system_logs`
-- ============================================================================

ALTER TABLE system_logs
  ADD COLUMN IF NOT EXISTS institute_id UUID,
  ADD COLUMN IF NOT EXISTS employer_id UUID,
  ADD COLUMN IF NOT EXISTS user_id UUID;

CREATE INDEX IF NOT EXISTS idx_system_logs_institute ON system_logs (institute_id, created_at DESC) WHERE institute_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_system_logs_employer  ON system_logs (employer_id, created_at DESC)  WHERE employer_id IS NOT NULL;
