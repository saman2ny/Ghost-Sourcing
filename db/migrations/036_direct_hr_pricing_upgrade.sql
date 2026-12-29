-- ============================================================================
-- Migration 036: Pricing Upgrade for Verified Direct-to-HR Openings & Co-Pilot
-- Additive & idempotent for PostgreSQL 16. Migrations 001-035 untouched.
-- ============================================================================

-- Upgrade B2C India (INR) prices
UPDATE plan_prices SET amount_minor = 79900 WHERE plan_code = 'individual_starter_in' AND currency = 'INR' AND billing_interval = 'month';
UPDATE plan_prices SET amount_minor = 249900 WHERE plan_code = 'individual_pro_in' AND currency = 'INR' AND billing_interval = 'month';
UPDATE plan_prices SET amount_minor = 599900 WHERE plan_code = 'individual_elite_in' AND currency = 'INR' AND billing_interval = 'month';

-- Upgrade B2C Global (USD) prices
UPDATE plan_prices SET amount_minor = 1500 WHERE plan_code = 'individual_starter_global' AND currency = 'USD' AND billing_interval = 'month';
UPDATE plan_prices SET amount_minor = 3900 WHERE plan_code = 'individual_pro_global' AND currency = 'USD' AND billing_interval = 'month';
UPDATE plan_prices SET amount_minor = 7900 WHERE plan_code = 'individual_elite_global' AND currency = 'USD' AND billing_interval = 'month';

-- Upgrade B2B Institute India (INR) prices
UPDATE plan_prices SET amount_minor = 1990000 WHERE plan_code = 'institute_starter_in' AND currency = 'INR' AND billing_interval = 'month';
UPDATE plan_prices SET amount_minor = 4490000 WHERE plan_code = 'institute_growth_in' AND currency = 'INR' AND billing_interval = 'month';

-- Upgrade B2B Institute Global (USD) prices
UPDATE plan_prices SET amount_minor = 19900 WHERE plan_code = 'institute_starter_global' AND currency = 'USD' AND billing_interval = 'month';
UPDATE plan_prices SET amount_minor = 49900 WHERE plan_code = 'institute_growth_global' AND currency = 'USD' AND billing_interval = 'month';
