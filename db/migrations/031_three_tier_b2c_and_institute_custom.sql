-- ============================================================================
-- Migration 031: Three-Tier Individual Plans (up to ₹4,999/mo) &
--                Custom Institute Plan Alignment
-- Additive only — safe to re-run multiple times on PostgreSQL 16.
-- ============================================================================

-- 1. Seed Tier 3 Individual plan ("Career Accelerator") at ₹4,999/mo (IN) & $59/mo (Global)
INSERT INTO plans (
  code, display_name, audience, max_seats, daily_right_swipe_limit,
  auto_apply_enabled, remote_high_surplus_filter, fact_locked_tailoring_enabled,
  watermark_free_export, roi_embed_enabled, cohort_dedup_dashboard, is_active, sort_order,
  market_scope, enabled_portals, monthly_apply_limit, monthly_tailor_limit, portal_modes
)
VALUES
  (
    'individual_elite_in', 'Career Accelerator', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, TRUE, 25,
    'india', '["naukri","indeed","shine","company_direct"]'::jsonb, 1000, 200,
    '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced","company_direct":"assisted"}'::jsonb
  ),
  (
    'individual_elite_global', 'Career Accelerator', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, TRUE, 26,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 1000, 200,
    '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
  )
ON CONFLICT (code) DO UPDATE
SET
  display_name = EXCLUDED.display_name,
  market_scope = EXCLUDED.market_scope,
  enabled_portals = EXCLUDED.enabled_portals,
  monthly_apply_limit = EXCLUDED.monthly_apply_limit,
  monthly_tailor_limit = EXCLUDED.monthly_tailor_limit,
  portal_modes = EXCLUDED.portal_modes,
  is_active = TRUE,
  sort_order = EXCLUDED.sort_order;

-- 2. Set clean 3-tier INR pricing up to ₹5,000 (₹0 -> ₹999 -> ₹4,999) + Global ($0 -> $19 -> $59)
UPDATE plan_prices
SET amount_minor = 99900
WHERE plan_code = 'individual_pro_in' AND currency = 'INR';

INSERT INTO plan_prices (plan_code, currency, amount_minor, billing_interval, provider, provider_price_id, is_active)
VALUES
  ('individual_elite_in',     'INR', 499900, 'month', 'mock',   NULL, TRUE),
  ('individual_elite_in',     'INR', 499900, 'month', 'paddle', NULL, TRUE),
  ('individual_elite_global', 'USD', 5900,   'month', 'mock',   NULL, TRUE),
  ('individual_elite_global', 'USD', 5900,   'month', 'paddle', NULL, TRUE)
ON CONFLICT (plan_code, currency, billing_interval, provider) DO UPDATE
SET amount_minor = EXCLUDED.amount_minor, is_active = TRUE;

-- 3. Label Enterprise cleanly as Custom Institute (all institute modules included)
UPDATE plans
SET display_name = 'Custom Institute', is_active = TRUE, sort_order = 99, market_scope = 'all'
WHERE code = 'enterprise';
