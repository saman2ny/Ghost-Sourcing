-- ============================================================================
-- Migration 021: Phase 4 Monetization, Quotas, Entitlements, Self-Serve
--                Billing (INR & USD), MCP Ledger & Institute RealPay ROI
-- ============================================================================
-- Strictly additive & idempotent. Preserves existing `mcp_api_keys` (018).
-- ============================================================================

CREATE TABLE IF NOT EXISTS plans (
  code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('b2c', 'b2b', 'enterprise')),
  max_seats INTEGER,
  daily_right_swipe_limit INTEGER,
  auto_apply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  remote_high_surplus_filter BOOLEAN NOT NULL DEFAULT FALSE,
  fact_locked_tailoring_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  watermark_free_export BOOLEAN NOT NULL DEFAULT FALSE,
  roi_embed_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  cohort_dedup_dashboard BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plan_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code TEXT NOT NULL REFERENCES plans(code),
  currency TEXT NOT NULL CHECK (currency IN ('INR', 'USD')),
  amount_minor INTEGER NOT NULL,
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('month', 'one_time_90d', 'custom')),
  provider TEXT NOT NULL CHECK (provider IN ('mock', 'paddle', 'dodo', 'invoice')),
  provider_price_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (plan_code, currency, billing_interval, provider)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_id UUID,
  plan_code TEXT NOT NULL REFERENCES plans(code),
  provider TEXT NOT NULL CHECK (provider IN ('mock', 'paddle', 'dodo', 'invoice')),
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'paused', 'canceled', 'expired')),
  currency TEXT NOT NULL DEFAULT 'INR',
  seat_limit INTEGER,
  tax_id_gstin TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  grace_period_ends_at TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant ON subscriptions (tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions (user_id, updated_at DESC) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ,
  processing_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_event_id)
);

CREATE TABLE IF NOT EXISTS daily_swipe_usage (
  user_id UUID NOT NULL,
  usage_date DATE NOT NULL,
  right_swipes INTEGER NOT NULL DEFAULT 0,
  super_applies INTEGER NOT NULL DEFAULT 0,
  left_swipes INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS mcp_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_key_id UUID NOT NULL REFERENCES mcp_api_keys(id) ON DELETE CASCADE,
  tenant_id UUID,
  delta BIGINT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mcp_usage_ledger_key ON mcp_usage_ledger (api_key_id, created_at DESC);

CREATE TABLE IF NOT EXISTS institute_offer_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  cohort_name TEXT NOT NULL,
  candidate_user_id UUID,
  company_name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  city_area TEXT NOT NULL,
  work_mode TEXT NOT NULL CHECK (work_mode IN ('onsite', 'hybrid', 'remote')),
  annual_ctc_inr NUMERIC(12,2) NOT NULL,
  est_monthly_in_hand_inr NUMERIC(10,2) NOT NULL,
  est_monthly_rent_inr NUMERIC(10,2) NOT NULL,
  est_monthly_surplus_inr NUMERIC(10,2) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('offered', 'accepted', 'declined', 'joined')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_institute_offers_tenant ON institute_offer_records (tenant_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS billing_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  actor_user_id UUID,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_audit_tenant ON billing_audit_log (tenant_id, created_at DESC);

-- ============================================================================
-- Seed Plans (DB-driven single source of truth — zero hardcoded UI prices)
-- ============================================================================
INSERT INTO plans (
  code, display_name, audience, max_seats, daily_right_swipe_limit,
  auto_apply_enabled, remote_high_surplus_filter, fact_locked_tailoring_enabled,
  watermark_free_export, roi_embed_enabled, cohort_dedup_dashboard, is_active, sort_order
) VALUES
  ('free',              'Free',               'b2c',        NULL, 15,   FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  10),
  ('individual_pro',    'Individual Pro',     'b2c',        NULL, NULL, TRUE,  TRUE,  TRUE,  TRUE,  FALSE, FALSE, TRUE,  20),
  ('institute_starter', 'Institute Starter',  'b2b',        25,   NULL, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  30),
  ('institute_growth',  'Institute Growth',   'b2b',        100,  NULL, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  40),
  ('batch_pass_90d',    'Batch Pass (90d)',   'b2b',        30,   NULL, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  FALSE, 45),
  ('enterprise',        'Enterprise',         'enterprise', NULL, NULL, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  50)
ON CONFLICT (code) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  audience = EXCLUDED.audience,
  max_seats = EXCLUDED.max_seats,
  daily_right_swipe_limit = EXCLUDED.daily_right_swipe_limit,
  auto_apply_enabled = EXCLUDED.auto_apply_enabled,
  remote_high_surplus_filter = EXCLUDED.remote_high_surplus_filter,
  fact_locked_tailoring_enabled = EXCLUDED.fact_locked_tailoring_enabled,
  watermark_free_export = EXCLUDED.watermark_free_export,
  roi_embed_enabled = EXCLUDED.roi_embed_enabled,
  cohort_dedup_dashboard = EXCLUDED.cohort_dedup_dashboard,
  sort_order = EXCLUDED.sort_order;

-- ============================================================================
-- Seed Plan Prices (INR in paise, USD in cents) across mock, dodo, paddle, invoice
-- ============================================================================
INSERT INTO plan_prices (plan_code, currency, amount_minor, billing_interval, provider, provider_price_id, is_active) VALUES
  ('free',              'INR', 0,       'month',        'mock',    'mock_free_inr',         TRUE),
  ('free',              'USD', 0,       'month',        'mock',    'mock_free_usd',         TRUE),
  ('individual_pro',    'INR', 49900,   'month',        'mock',    'mock_pro_inr',          TRUE),
  ('individual_pro',    'INR', 49900,   'month',        'dodo',    'dodo_pro_inr_monthly',  TRUE),
  ('individual_pro',    'USD', 1200,    'month',        'mock',    'mock_pro_usd',          TRUE),
  ('individual_pro',    'USD', 1200,    'month',        'paddle',  'pri_pro_usd_monthly',   TRUE),
  ('institute_starter', 'INR', 1000000, 'month',        'mock',    'mock_starter_inr',      TRUE),
  ('institute_starter', 'INR', 1000000, 'month',        'dodo',    'dodo_starter_inr',      TRUE),
  ('institute_starter', 'USD', 9900,    'month',        'mock',    'mock_starter_usd',      TRUE),
  ('institute_starter', 'USD', 9900,    'month',        'paddle',  'pri_starter_usd',       TRUE),
  ('institute_growth',  'INR', 2490000, 'month',        'mock',    'mock_growth_inr',       TRUE),
  ('institute_growth',  'INR', 2490000, 'month',        'dodo',    'dodo_growth_inr',       TRUE),
  ('institute_growth',  'USD', 24900,   'month',        'mock',    'mock_growth_usd',       TRUE),
  ('institute_growth',  'USD', 24900,   'month',        'paddle',  'pri_growth_usd',        TRUE),
  ('batch_pass_90d',    'INR', 1990000, 'one_time_90d', 'mock',    'mock_batch90_inr',      FALSE),
  ('batch_pass_90d',    'USD', 19900,   'one_time_90d', 'mock',    'mock_batch90_usd',      FALSE),
  ('enterprise',        'INR', 0,       'custom',       'invoice', 'invoice_ent_inr',       TRUE),
  ('enterprise',        'USD', 0,       'custom',       'invoice', 'invoice_ent_usd',       TRUE)
ON CONFLICT (plan_code, currency, billing_interval, provider) DO UPDATE SET
  amount_minor = EXCLUDED.amount_minor,
  is_active = EXCLUDED.is_active;

-- Seed active trialing subscriptions for existing pilot institutes so current workflows continue uninterrupted
INSERT INTO subscriptions (tenant_id, user_id, plan_code, provider, status, currency, seat_limit, current_period_start, current_period_end)
SELECT i.id, NULL, 'institute_starter', 'mock', 'trialing', 'INR', COALESCE(i.max_candidates, 25), NOW(), NOW() + INTERVAL '30 days'
FROM institutes i
WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.tenant_id = i.id AND s.user_id IS NULL);
