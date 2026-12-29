-- ============================================================================
-- Migration 034: Open Public ATS Connectors & Optional Concierge Add-On
-- Additive & idempotent for PostgreSQL 16. Migrations 001-033 untouched.
-- ============================================================================

-- 1. Extend ats_boards for 13 Open Public ATS providers + optional auth header env
ALTER TABLE ats_boards
  ADD COLUMN IF NOT EXISTS ats_provider TEXT,
  ADD COLUMN IF NOT EXISTS auth_header_env TEXT,
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE ats_boards DROP CONSTRAINT IF EXISTS ats_boards_ats_provider_check;
ALTER TABLE ats_boards ADD CONSTRAINT ats_boards_ats_provider_check
  CHECK (
    ats_provider IS NULL OR ats_provider IN (
      'greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters',
      'recruitee', 'personio', 'teamtailor', 'polymer', 'hirehive',
      'manatal', 'pinpoint', 'breezyhr'
    )
  );

-- Backfill ats_provider from existing ats column where matching
UPDATE ats_boards
SET ats_provider = lower(ats)
WHERE ats_provider IS NULL
  AND lower(ats) IN (
    'greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters',
    'recruitee', 'personio', 'teamtailor', 'polymer', 'hirehive',
    'manatal', 'pinpoint', 'breezyhr'
  );

-- 2. Extend platform_users role CHECK to include CONCIERGE_OPERATOR
ALTER TABLE platform_users DROP CONSTRAINT IF EXISTS platform_users_role_check;
ALTER TABLE platform_users ADD CONSTRAINT platform_users_role_check
  CHECK (role IN (
    'FATHER_ADMIN', 'INSTITUTE_ADMIN', 'INDIVIDUAL_USER',
    'OPS_SUPPORT', 'EMPLOYER_USER', 'CONCIERGE_OPERATOR'
  ));

-- 3. Extend notifications event_type CHECK to include takedown_pending
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_event_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_event_type_check
  CHECK (event_type IN (
    'challenge_paused', 'application_submitted', 'application_failed',
    'mutual_match', 'match_message',
    'interview_proposed', 'interview_accepted', 'interview_declined',
    'interview_rescheduled', 'interview_canceled', 'takedown_pending'
  ));

-- 4. Concierge ("Done-For-You") tables with strict operator isolation & consent tracking
CREATE TABLE IF NOT EXISTS concierge_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
  operator_user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
  alias_email TEXT,
  consent_accepted_at TIMESTAMPTZ,
  consent_revoked_at TIMESTAMPTZ,
  daily_target_apps INTEGER NOT NULL DEFAULT 15 CHECK (daily_target_apps BETWEEN 1 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (candidate_id, operator_user_id)
);

CREATE INDEX IF NOT EXISTS idx_concierge_assignments_operator
  ON concierge_assignments (operator_user_id, status);
CREATE INDEX IF NOT EXISTS idx_concierge_assignments_candidate
  ON concierge_assignments (candidate_id, status);

CREATE TABLE IF NOT EXISTS concierge_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL REFERENCES concierge_assignments(id) ON DELETE CASCADE,
  operator_user_id UUID NOT NULL REFERENCES platform_users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  portal TEXT,
  job_ref TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_concierge_logs_assignment_time
  ON concierge_activity_logs (assignment_id, created_at DESC);

-- 5. Seed DB-driven optional Concierge Add-On plans (India INR & Global USD)
INSERT INTO plans (
  code, display_name, audience, market_scope, max_seats, daily_right_swipe_limit,
  auto_apply_enabled, remote_high_surplus_filter, fact_locked_tailoring_enabled,
  watermark_free_export, roi_embed_enabled, cohort_dedup_dashboard,
  enabled_portals, portal_modes, monthly_apply_limit, monthly_tailor_limit,
  is_active, sort_order
) VALUES
(
  'concierge_addon_in', 'Done-For-You Concierge (India)', 'b2c', 'india', NULL, NULL,
  TRUE, TRUE, TRUE, TRUE, FALSE, FALSE,
  '["naukri","indeed","shine","direct_email"]'::jsonb,
  '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","direct_email":"copilot_manual"}'::jsonb,
  450, 120, TRUE, 35
),
(
  'concierge_addon_global', 'Done-For-You Concierge (Global)', 'b2c', 'global', NULL, NULL,
  TRUE, TRUE, TRUE, TRUE, FALSE, FALSE,
  '["indeed","company_direct","linkedin_copilot","direct_email"]'::jsonb,
  '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual","direct_email":"copilot_manual"}'::jsonb,
  450, 120, TRUE, 36
)
ON CONFLICT (code) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  market_scope = EXCLUDED.market_scope,
  enabled_portals = EXCLUDED.enabled_portals,
  portal_modes = EXCLUDED.portal_modes,
  monthly_apply_limit = EXCLUDED.monthly_apply_limit,
  monthly_tailor_limit = EXCLUDED.monthly_tailor_limit,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order;

INSERT INTO plan_prices (plan_code, currency, amount_minor, billing_interval, provider, is_active) VALUES
  ('concierge_addon_in', 'INR', 1290000, 'month', 'mock', TRUE),
  ('concierge_addon_in', 'INR', 1290000, 'month', 'paddle', TRUE),
  ('concierge_addon_global', 'USD', 24900, 'month', 'mock', TRUE),
  ('concierge_addon_global', 'USD', 24900, 'month', 'paddle', TRUE)
ON CONFLICT (plan_code, currency, billing_interval, provider) DO UPDATE SET
  amount_minor = EXCLUDED.amount_minor,
  is_active = EXCLUDED.is_active;
