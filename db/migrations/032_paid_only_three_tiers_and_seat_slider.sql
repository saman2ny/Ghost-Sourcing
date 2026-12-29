-- ============================================================================
-- Migration 032: Paid-Only 3-Tier B2C (up to ₹4,999) & 3-Tier B2B with
--                DB-Driven Per-Seat Adjustment Pricing
-- Additive only — deactivates free_* from public catalog without deleting rows.
-- ============================================================================

-- 1. Add DB-driven extra seat price (minor units) to plan_prices
ALTER TABLE plan_prices
  ADD COLUMN IF NOT EXISTS extra_seat_price_minor INTEGER;

-- 2. Hide free plans from public pricing catalog (zero FK breakage)
UPDATE plans
SET is_active = FALSE
WHERE code IN ('free', 'free_in', 'free_global');

-- 3. Seed Tier 1 Paid B2C ("Starter": ₹499/mo IN, $9/mo Global)
INSERT INTO plans (
  code, display_name, audience, max_seats, daily_right_swipe_limit,
  auto_apply_enabled, remote_high_surplus_filter, fact_locked_tailoring_enabled,
  watermark_free_export, roi_embed_enabled, cohort_dedup_dashboard, is_active, sort_order,
  market_scope, enabled_portals, monthly_apply_limit, monthly_tailor_limit, portal_modes
)
VALUES
  (
    'individual_starter_in', 'Starter', 'b2c', NULL, NULL,
    TRUE, FALSE, TRUE, TRUE, FALSE, FALSE, TRUE, 12,
    'india', '["naukri","indeed","shine"]'::jsonb, 100, 15,
    '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced"}'::jsonb
  ),
  (
    'individual_starter_global', 'Starter', 'b2c', NULL, NULL,
    TRUE, FALSE, TRUE, TRUE, FALSE, FALSE, TRUE, 13,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 100, 15,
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

-- 4. Update Tier 2 B2C ("Individual Pro": ₹1,999/mo IN, $29/mo Global; 350 applies / 60 tailors)
UPDATE plans
SET monthly_apply_limit = 350, monthly_tailor_limit = 60, is_active = TRUE
WHERE code IN ('individual_pro_in', 'individual_pro_global');

UPDATE plan_prices SET amount_minor = 199900 WHERE plan_code = 'individual_pro_in' AND currency = 'INR';
UPDATE plan_prices SET amount_minor = 2900   WHERE plan_code = 'individual_pro_global' AND currency = 'USD';

-- 5. Seed prices for Starter B2C
INSERT INTO plan_prices (plan_code, currency, amount_minor, billing_interval, provider, provider_price_id, is_active)
VALUES
  ('individual_starter_in',     'INR', 49900, 'month', 'mock',   NULL, TRUE),
  ('individual_starter_in',     'INR', 49900, 'month', 'paddle', NULL, TRUE),
  ('individual_starter_global', 'USD', 900,   'month', 'mock',   NULL, TRUE),
  ('individual_starter_global', 'USD', 900,   'month', 'paddle', NULL, TRUE)
ON CONFLICT (plan_code, currency, billing_interval, provider) DO UPDATE
SET amount_minor = EXCLUDED.amount_minor, is_active = TRUE;

-- 6. Set DB-driven extra-seat pricing for Institute Starter & Growth (volume-discounted)
UPDATE plan_prices SET extra_seat_price_minor = 49900 WHERE plan_code = 'institute_starter_in' AND currency = 'INR';
UPDATE plan_prices SET extra_seat_price_minor = 500   WHERE plan_code = 'institute_starter_global' AND currency = 'USD';
UPDATE plan_prices SET extra_seat_price_minor = 29900 WHERE plan_code = 'institute_growth_in' AND currency = 'INR';
UPDATE plan_prices SET extra_seat_price_minor = 350   WHERE plan_code = 'institute_growth_global' AND currency = 'USD';
