-- ============================================================================
-- Migration 030: Consolidated Market-Scoped SKUs (*_in / *_global),
--                LinkedIn Co-Pilot Mode Constraint & Superseded SKU Hiding
-- Additive only — preserves all FK-referenced plan rows and migrations 021-029.
-- ============================================================================

-- 1. Allow 'copilot_manual' in swipe_dispatch_queue.mode CHECK constraint
DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  WHERE t.relname = 'swipe_dispatch_queue'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%mode%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE swipe_dispatch_queue DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE swipe_dispatch_queue
  ADD CONSTRAINT swipe_dispatch_queue_mode_check
  CHECK (mode IN ('save_only', 'review_before_send', 'auto_apply', 'super_tailor_apply', 'copilot_manual'));

-- 2. Seed exact market-scoped SKUs for India & Global tracks
INSERT INTO plans (
  code, display_name, audience, max_seats, daily_right_swipe_limit,
  auto_apply_enabled, remote_high_surplus_filter, fact_locked_tailoring_enabled,
  watermark_free_export, roi_embed_enabled, cohort_dedup_dashboard, is_active, sort_order,
  market_scope, enabled_portals, monthly_apply_limit, monthly_tailor_limit, portal_modes
)
VALUES
  (
    'free_in', 'Free', 'b2c', NULL, 15,
    FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, 10,
    'india', '["naukri","indeed","shine"]'::jsonb, 0, 0,
    '{"naukri":"save_only","indeed":"save_only","shine":"save_only"}'::jsonb
  ),
  (
    'free_global', 'Free', 'b2c', NULL, 15,
    FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, 11,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 0, 0,
    '{"indeed":"save_only","company_direct":"save_only","linkedin_copilot":"copilot_manual"}'::jsonb
  ),
  (
    'individual_pro_in', 'Individual Pro', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, TRUE, 20,
    'india', '["naukri","indeed","shine"]'::jsonb, 250, 40,
    '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced"}'::jsonb
  ),
  (
    'individual_pro_global', 'Individual Pro', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, TRUE, 21,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 250, 40,
    '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
  ),
  (
    'institute_starter_in', 'Institute Starter', 'b2b', 25, NULL,
    TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 30,
    'india', '["naukri","indeed","shine"]'::jsonb, 250, 40,
    '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced"}'::jsonb
  ),
  (
    'institute_starter_global', 'Institute Starter', 'b2b', 25, NULL,
    TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 31,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 250, 40,
    '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
  ),
  (
    'institute_growth_in', 'Institute Growth', 'b2b', 100, NULL,
    TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 40,
    'india', '["naukri","indeed","shine"]'::jsonb, 250, 40,
    '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced"}'::jsonb
  ),
  (
    'institute_growth_global', 'Institute Growth', 'b2b', 100, NULL,
    TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, 41,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 250, 40,
    '{"indeed":"auto_paced","company_direct":"assisted","linkedin_copilot":"copilot_manual"}'::jsonb
  ),
  (
    'sprint_7d_in', '7-Day Job Sprint', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, FALSE, 50,
    'india', '["naukri","indeed","shine"]'::jsonb, 80, 15,
    '{"naukri":"auto_paced","indeed":"auto_paced","shine":"auto_paced"}'::jsonb
  ),
  (
    'sprint_7d_global', '7-Day Job Sprint', 'b2c', NULL, NULL,
    TRUE, TRUE, TRUE, TRUE, FALSE, FALSE, FALSE, 51,
    'global', '["indeed","company_direct","linkedin_copilot"]'::jsonb, 80, 15,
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
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order;

-- 3. Seed INR & USD plan_prices for mock + paddle providers
INSERT INTO plan_prices (plan_code, currency, amount_minor, billing_interval, provider, provider_price_id, is_active)
VALUES
  ('free_in',                  'INR', 0,       'month', 'mock',   NULL, TRUE),
  ('free_in',                  'INR', 0,       'month', 'paddle', NULL, TRUE),
  ('free_global',              'USD', 0,       'month', 'mock',   NULL, TRUE),
  ('free_global',              'USD', 0,       'month', 'paddle', NULL, TRUE),
  ('individual_pro_in',        'INR', 79900,   'month', 'mock',   NULL, TRUE),
  ('individual_pro_in',        'INR', 79900,   'month', 'paddle', NULL, TRUE),
  ('individual_pro_global',    'USD', 1900,    'month', 'mock',   NULL, TRUE),
  ('individual_pro_global',    'USD', 1900,    'month', 'paddle', NULL, TRUE),
  ('institute_starter_in',     'INR', 1490000, 'month', 'mock',   NULL, TRUE),
  ('institute_starter_in',     'INR', 1490000, 'month', 'paddle', NULL, TRUE),
  ('institute_starter_global', 'USD', 14900,   'month', 'mock',   NULL, TRUE),
  ('institute_starter_global', 'USD', 14900,   'month', 'paddle', NULL, TRUE),
  ('institute_growth_in',      'INR', 3490000, 'month', 'mock',   NULL, TRUE),
  ('institute_growth_in',      'INR', 3490000, 'month', 'paddle', NULL, TRUE),
  ('institute_growth_global',  'USD', 39900,   'month', 'mock',   NULL, TRUE),
  ('institute_growth_global',  'USD', 39900,   'month', 'paddle', NULL, TRUE),
  ('sprint_7d_in',             'INR', 29900,   'one_time_90d', 'mock', NULL, FALSE),
  ('sprint_7d_global',         'USD', 500,     'one_time_90d', 'mock', NULL, FALSE)
ON CONFLICT (plan_code, currency, billing_interval, provider) DO UPDATE
SET amount_minor = EXCLUDED.amount_minor, is_active = EXCLUDED.is_active;

-- 4. Hide superseded un-scoped SKUs from public /pricing (never delete FK-referenced rows)
UPDATE plans
SET is_active = FALSE
WHERE code IN ('free', 'individual_pro', 'institute_starter', 'institute_growth', 'global_pro', 'global_institute');

-- Keep enterprise active and sorted last
UPDATE plans
SET is_active = TRUE, sort_order = 99, market_scope = 'all'
WHERE code = 'enterprise';
