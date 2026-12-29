-- ============================================================================
-- Migration 029: Market-Scoped Plans (`india` | `global` | `all`),
--                Portal Gating, LinkedIn Co-Pilot Mode & Monthly Usage Caps
-- Additive only — safe to re-run multiple times on PostgreSQL 16.
-- ============================================================================

-- 1. Extend plans with market_scope, enabled_portals, portal_modes & monthly caps
ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS market_scope TEXT NOT NULL DEFAULT 'india'
    CHECK (market_scope IN ('india', 'global', 'all')),
  ADD COLUMN IF NOT EXISTS enabled_portals JSONB NOT NULL DEFAULT '["indeed"]'::jsonb,
  ADD COLUMN IF NOT EXISTS monthly_apply_limit INTEGER,
  ADD COLUMN IF NOT EXISTS monthly_tailor_limit INTEGER,
  ADD COLUMN IF NOT EXISTS portal_modes JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Extend subscriptions with snapshot/override columns (zero data loss on track switch)
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS market_scope TEXT NOT NULL DEFAULT 'india'
    CHECK (market_scope IN ('india', 'global', 'all')),
  ADD COLUMN IF NOT EXISTS enabled_portals JSONB NOT NULL DEFAULT '["indeed"]'::jsonb,
  ADD COLUMN IF NOT EXISTS monthly_apply_limit INTEGER,
  ADD COLUMN IF NOT EXISTS monthly_tailor_limit INTEGER,
  ADD COLUMN IF NOT EXISTS portal_modes JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Monthly automation usage counter table (metered in tenant TZ, default Asia/Kolkata)
CREATE TABLE IF NOT EXISTS monthly_automation_usage (
  tenant_id UUID NOT NULL,
  user_id UUID NOT NULL,
  usage_month CHAR(7) NOT NULL,
  auto_applies_used INTEGER NOT NULL DEFAULT 0 CHECK (auto_applies_used >= 0),
  tailored_resumes_used INTEGER NOT NULL DEFAULT 0 CHECK (tailored_resumes_used >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, user_id, usage_month)
);
CREATE INDEX IF NOT EXISTS idx_monthly_auto_usage_month ON monthly_automation_usage (usage_month, tenant_id);

-- 4. Update existing plans with explicit market_scope, enabled_portals, portal_modes & caps
UPDATE plans
SET
  market_scope = 'all',
  enabled_portals = '["indeed","company_direct"]'::jsonb,
  monthly_apply_limit = 0,
  monthly_tailor_limit = 0,
  portal_modes = '{"indeed":"save_only","company_direct":"save_only"}'::jsonb
WHERE code = 'free';

UPDATE plans
SET
  market_scope = 'india',
  enabled_portals = '["naukri","indeed","shine","company_direct"]'::jsonb,
  monthly_apply_limit = 300,
  monthly_tailor_limit = 100,
  portal_modes = '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","company_direct":"assisted"}'::jsonb
WHERE code = 'individual_pro';

UPDATE plans
SET
  market_scope = 'india',
  enabled_portals = '["naukri","indeed","shine","company_direct"]'::jsonb,
  monthly_apply_limit = 2500,
  monthly_tailor_limit = 1000,
  portal_modes = '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","company_direct":"assisted"}'::jsonb
WHERE code = 'institute_starter';

UPDATE plans
SET
  market_scope = 'india',
  enabled_portals = '["naukri","indeed","shine","company_direct"]'::jsonb,
  monthly_apply_limit = 10000,
  monthly_tailor_limit = 4000,
  portal_modes = '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","company_direct":"assisted"}'::jsonb
WHERE code = 'institute_growth';

UPDATE plans
SET
  market_scope = 'india',
  enabled_portals = '["naukri","indeed","shine","company_direct"]'::jsonb,
  monthly_apply_limit = 4000,
  monthly_tailor_limit = 1500,
  portal_modes = '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","company_direct":"assisted"}'::jsonb
WHERE code = 'batch_pass_90d';

UPDATE plans
SET
  market_scope = 'all',
  enabled_portals = '["naukri","indeed","shine","company_direct","linkedin_copilot"]'::jsonb,
  monthly_apply_limit = NULL,
  monthly_tailor_limit = NULL,
  portal_modes = '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
WHERE code = 'enterprise';

-- 5. Seed dedicated Global Track SKUs (LinkedIn is strictly copilot_manual; zero Naukri/Shine)
INSERT INTO plans (
  code, display_name, audience, max_seats, daily_right_swipe_limit,
  auto_apply_enabled, remote_high_surplus_filter, fact_locked_tailoring_enabled,
  watermark_free_export, roi_embed_enabled, cohort_dedup_dashboard, is_active, sort_order,
  market_scope, enabled_portals, monthly_apply_limit, monthly_tailor_limit, portal_modes
)
VALUES
  (
    'global_pro', 'Global Pro', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, TRUE, 7,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 250, 150,
    '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
  ),
  (
    'global_institute', 'Global Career Center', 'b2b', 30, NULL,
    TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 8,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 3000, 1500,
    '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
  )
ON CONFLICT (code) DO UPDATE
SET
  market_scope = EXCLUDED.market_scope,
  enabled_portals = EXCLUDED.enabled_portals,
  monthly_apply_limit = EXCLUDED.monthly_apply_limit,
  monthly_tailor_limit = EXCLUDED.monthly_tailor_limit,
  portal_modes = EXCLUDED.portal_modes;

INSERT INTO plan_prices (plan_code, currency, amount_minor, billing_interval, provider, provider_price_id, is_active)
VALUES
  ('global_pro',       'USD', 1900,    'month', 'mock',   NULL, TRUE),
  ('global_pro',       'USD', 1900,    'month', 'paddle', NULL, TRUE),
  ('global_pro',       'INR', 159900,  'month', 'mock',   NULL, TRUE),
  ('global_institute', 'USD', 14900,   'month', 'mock',   NULL, TRUE),
  ('global_institute', 'USD', 14900,   'month', 'paddle', NULL, TRUE),
  ('global_institute', 'INR', 1249900, 'month', 'mock',   NULL, TRUE)
ON CONFLICT (plan_code, currency, billing_interval, provider) DO NOTHING;

-- Backfill existing subscriptions from their plan definition
UPDATE subscriptions s
SET
  market_scope = p.market_scope,
  enabled_portals = p.enabled_portals,
  monthly_apply_limit = p.monthly_apply_limit,
  monthly_tailor_limit = p.monthly_tailor_limit,
  portal_modes = p.portal_modes
FROM plans p
WHERE s.plan_code = p.code;
