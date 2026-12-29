-- ============================================================================
-- Migration 026: Worldwide Country/City Rent Engine, FX Rates & Sync Audit
-- Additive only — preserves all 63 India rows from 022 & 025 intact.
-- Idempotent: safe to re-run multiple times on PostgreSQL 16.
-- ============================================================================

-- 1. Extend rent_benchmarks with worldwide source provenance & localized labels
ALTER TABLE rent_benchmarks
  ADD COLUMN IF NOT EXISTS is_city_centre BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS data_source_type TEXT NOT NULL DEFAULT 'seed_estimate_2026',
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS housing_labels_json JSONB;

UPDATE rent_benchmarks
SET housing_labels_json = '{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb
WHERE country_code = 'IN' AND housing_labels_json IS NULL;

-- 2. Cached FX Rates table (used for cross-country comparisons; zero hardcoded math)
CREATE TABLE IF NOT EXISTS fx_rates (
  base_currency CHAR(3) NOT NULL,
  quote_currency CHAR(3) NOT NULL,
  rate NUMERIC(14,6) NOT NULL CHECK (rate > 0),
  source_label TEXT NOT NULL DEFAULT 'seed_2026',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (base_currency, quote_currency)
);

-- Seed baseline 2026 FX rates (USD base) — refreshed daily by FX sync worker
INSERT INTO fx_rates (base_currency, quote_currency, rate, source_label)
VALUES
  ('USD', 'USD', 1.000000, 'seed_2026'),
  ('USD', 'INR', 86.500000, 'seed_2026'),
  ('USD', 'GBP', 0.790000, 'seed_2026'),
  ('USD', 'CAD', 1.410000, 'seed_2026'),
  ('USD', 'EUR', 0.930000, 'seed_2026'),
  ('USD', 'AED', 3.672500, 'seed_2026'),
  ('USD', 'SGD', 1.340000, 'seed_2026'),
  ('USD', 'AUD', 1.560000, 'seed_2026'),
  ('USD', 'JPY', 153.000000, 'seed_2026')
ON CONFLICT (base_currency, quote_currency) DO NOTHING;

-- 3. Rent & FX Sync Audit Log
CREATE TABLE IF NOT EXISTS rent_sync_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'skipped', 'error')),
  rows_upserted INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rent_sync_runs_ran_at ON rent_sync_runs (ran_at DESC);

-- 4. Activate 11 Worldwide Countries in country_tax_profiles
--    Only India runs automated FY 2026-27 tax math; all other countries cleanly use
--    'manual_only' ("Enter monthly take-home pay") with zero fabricated foreign tax math.
INSERT INTO country_tax_profiles (country_code, currency, locale, tax_year_label, calculator_key, default_pay_period, rules_json, is_active)
VALUES
  ('IN', 'INR', 'en-IN', 'FY 2026-27 (New Regime)', 'in_new_regime_2026_27', 'annual',
    '{
      "countryName": "India",
      "flag": "IN",
      "standardDeduction": 75000,
      "slabs": [
        {"upTo": 400000, "rate": 0.00},
        {"upTo": 800000, "rate": 0.05},
        {"upTo": 1200000, "rate": 0.10},
        {"upTo": 1600000, "rate": 0.15},
        {"upTo": 2000000, "rate": 0.20},
        {"upTo": 2400000, "rate": 0.25},
        {"upTo": null, "rate": 0.30}
      ],
      "rebateMaxTaxable": 1200000,
      "rebateMaxAmount": 60000,
      "marginalReliefEnabled": true,
      "cessRate": 0.04,
      "defaultMonthlyEpfCap": 1800,
      "defaultMonthlyProfTax": 200,
      "housingLabels": {"pg_shared": "PG / Shared Room", "shared_2bhk": "Flat with Roommate (2 BHK)", "solo_1bhk": "Own 1 BHK"}
    }'::jsonb, TRUE),
  ('US', 'USD', 'en-US', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"United States","flag":"US","defaultMonthlyTakeHome":6500,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('GB', 'GBP', 'en-GB', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"United Kingdom","flag":"GB","defaultMonthlyTakeHome":3800,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('CA', 'CAD', 'en-CA', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Canada","flag":"CA","defaultMonthlyTakeHome":5200,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('DE', 'EUR', 'de-DE', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Germany","flag":"DE","defaultMonthlyTakeHome":3500,"housingLabels":{"pg_shared":"Shared Room (WG)","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('NL', 'EUR', 'nl-NL', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Netherlands","flag":"NL","defaultMonthlyTakeHome":3800,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('IE', 'EUR', 'en-IE', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Ireland","flag":"IE","defaultMonthlyTakeHome":4000,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('AE', 'AED', 'en-AE', 'Manual monthly take-home (0% income tax)', 'manual_only', 'monthly',
    '{"countryName":"United Arab Emirates","flag":"AE","defaultMonthlyTakeHome":18000,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('SG', 'SGD', 'en-SG', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Singapore","flag":"SG","defaultMonthlyTakeHome":5800,"housingLabels":{"pg_shared":"HDB Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('AU', 'AUD', 'en-AU', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Australia","flag":"AU","defaultMonthlyTakeHome":6200,"housingLabels":{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}}'::jsonb, TRUE),
  ('JP', 'JPY', 'ja-JP', 'Manual monthly take-home', 'manual_only', 'monthly',
    '{"countryName":"Japan","flag":"JP","defaultMonthlyTakeHome":360000,"housingLabels":{"pg_shared":"Share House","shared_2bhk":"Shared 2DK","solo_1bhk":"1K / 1LDK Apartment"}}'::jsonb, TRUE)
ON CONFLICT (country_code) DO UPDATE
SET
  currency = EXCLUDED.currency,
  locale = EXCLUDED.locale,
  tax_year_label = EXCLUDED.tax_year_label,
  calculator_key = EXCLUDED.calculator_key,
  default_pay_period = EXCLUDED.default_pay_period,
  rules_json = EXCLUDED.rules_json,
  is_active = EXCLUDED.is_active,
  updated_at = NOW();

-- 5. Expand rent_benchmarks with Additional India Tech Cities + 10 Global Tech Hub Countries
--    All new rows clearly tagged data_source_type = 'seed_estimate_2026'.
--    Existing 63 India rows are preserved untouched via ON CONFLICT DO NOTHING.
INSERT INTO rent_benchmarks (
  country_code, currency, city, area, city_slug, area_slug, housing_type,
  median_monthly_rent_inr, p25_monthly_rent_inr, p75_monthly_rent_inr,
  typical_deposit_months, est_commute_monthly_inr,
  source_label, data_source_type, is_city_centre, plain_note, housing_labels_json
)
VALUES
  -- ==================== ADDITIONAL INDIA TECH CITIES ====================
  -- KOCHI (Infopark / Kakkanad — 1 BHK published range ₹10k–₹38k/mo)
  ('IN','INR','Kochi','Infopark / Kakkanad','kochi','infopark-kakkanad','pg_shared',6500,5000,8500,1.5,1100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Affordable PG belt near Infopark Phase 1 & 2','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Kochi','Infopark / Kakkanad','kochi','infopark-kakkanad','shared_2bhk',9500,7500,13000,2.5,1100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Strong savings compared to Tier-1 metro corridors','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Kochi','Infopark / Kakkanad','kochi','infopark-kakkanad','solo_1bhk',15000,10000,24000,3.0,1100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Wide 1 BHK band (₹10k–₹38k) depending on gated amenities','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  -- KOLKATA (Salt Lake Sector V / Keshtopur)
  ('IN','INR','Kolkata','Salt Lake Sec V / Keshtopur','kolkata','salt-lake-sec-v','pg_shared',6000,5000,8000,1.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'Low move-in deposit near Sector V & New Town IT parks','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Kolkata','Salt Lake Sec V / Keshtopur','kolkata','salt-lake-sec-v','shared_2bhk',8500,6500,11000,2.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'Starter-friendly shared flats near New Town & Keshtopur','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Kolkata','Salt Lake Sec V / Keshtopur','kolkata','salt-lake-sec-v','solo_1bhk',12000,8000,16000,2.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'Among the highest monthly savings ratios in major Indian metros','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  -- CITY-TYPICAL EMERGING INDIA HUBS (honest city-level baselines ready for community/live sync)
  ('IN','INR','Delhi','City Typical','delhi','city-typical','pg_shared',9000,7000,12000,1.0,1600,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline — verify metro line proximity','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Delhi','City Typical','delhi','city-typical','shared_2bhk',13000,10000,18000,2.0,1600,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline — South Delhi runs higher than East/West','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Delhi','City Typical','delhi','city-typical','solo_1bhk',19500,14000,28000,2.0,1600,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline across Delhi NCR neighborhoods','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Ahmedabad','City Typical (SG Hwy / GIFT)','ahmedabad','city-typical','pg_shared',6500,5000,8500,1.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline for SG Highway & Prahlad Nagar','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Ahmedabad','City Typical (SG Hwy / GIFT)','ahmedabad','city-typical','shared_2bhk',9000,7000,12000,2.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline with lighter 2-month deposits','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Ahmedabad','City Typical (SG Hwy / GIFT)','ahmedabad','city-typical','solo_1bhk',13500,10000,18000,2.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline — strong take-home retention','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Jaipur','City Typical','jaipur','city-typical','pg_shared',5500,4500,7500,1.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline near Malviya Nagar & Sitapura','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Jaipur','City Typical','jaipur','city-typical','shared_2bhk',7500,6000,10000,1.5,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline with low upfront move-in cash','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Jaipur','City Typical','jaipur','city-typical','solo_1bhk',11500,8500,15000,2.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline for emerging SaaS & IT teams','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Chandigarh','City Typical (Mohali / IT Park)','chandigarh','city-typical','pg_shared',6500,5000,8500,1.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline across Tricity / Mohali IT Park','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Chandigarh','City Typical (Mohali / IT Park)','chandigarh','city-typical','shared_2bhk',9500,7500,12500,1.5,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline with clean commute times','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Chandigarh','City Typical (Mohali / IT Park)','chandigarh','city-typical','solo_1bhk',14000,10500,19000,2.0,1000,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline for Tricity','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Indore','City Typical (Vijay Nagar / Super Corridor)','indore','city-typical','pg_shared',5500,4500,7000,1.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline near Vijay Nagar IT hubs','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Indore','City Typical (Vijay Nagar / Super Corridor)','indore','city-typical','shared_2bhk',7500,6000,9500,1.5,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline with high monthly savings','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Indore','City Typical (Vijay Nagar / Super Corridor)','indore','city-typical','solo_1bhk',11000,8500,14500,2.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline for Indore IT belt','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Coimbatore','City Typical (Saravanampatti / Tidel)','coimbatore','city-typical','pg_shared',5500,4500,7000,1.5,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline near Saravanampatti & Tidel Park','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Coimbatore','City Typical (Saravanampatti / Tidel)','coimbatore','city-typical','shared_2bhk',8000,6500,10500,3.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline — verify deposit months upfront','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Coimbatore','City Typical (Saravanampatti / Tidel)','coimbatore','city-typical','solo_1bhk',11500,8500,15000,3.5,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline with strong fresher savings','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Thiruvananthapuram','City Typical (Technopark / Kazhakootam)','thiruvananthapuram','city-typical','pg_shared',5500,4500,7500,1.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline near Technopark Phase 1–3','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Thiruvananthapuram','City Typical (Technopark / Kazhakootam)','thiruvananthapuram','city-typical','shared_2bhk',8000,6500,10500,2.0,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline for Kazhakootam flats','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),
  ('IN','INR','Thiruvananthapuram','City Typical (Technopark / Kazhakootam)','thiruvananthapuram','city-typical','solo_1bhk',12000,9000,16000,2.5,900,'seed_estimate_2026','seed_estimate_2026',TRUE,'City-typical baseline for Technopark corridor','{"pg_shared":"PG / Shared Room","shared_2bhk":"Flat with Roommate (2 BHK)","solo_1bhk":"Own 1 BHK"}'::jsonb),

  -- ==================== GLOBAL TECH HUBS (NATIVE CURRENCY) ====================
  -- UNITED STATES (USD)
  ('US','USD','New York','City Centre','new-york','city-centre','pg_shared',1850,1450,2400,1.0,132,'seed_estimate_2026','seed_estimate_2026',TRUE,'Shared room in Manhattan/Brooklyn — 1 month deposit typical','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','New York','City Centre','new-york','city-centre','shared_2bhk',2650,2100,3400,1.0,132,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed near transit','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','New York','City Centre','new-york','city-centre','solo_1bhk',4330,3500,5400,1.0,132,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed baseline (~$4,330/mo); outer boroughs lower','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','San Francisco','City Centre','san-francisco','city-centre','pg_shared',1650,1300,2100,1.0,100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Shared housing across SF neighborhoods','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','San Francisco','City Centre','san-francisco','city-centre','shared_2bhk',2350,1900,2950,1.0,100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed apartment','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','San Francisco','City Centre','san-francisco','city-centre','solo_1bhk',3823,3100,4600,1.0,100,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 SF city-centre 1-bed baseline (~$3,823/mo)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','Seattle','City Centre','seattle','city-centre','pg_shared',1150,900,1450,1.0,100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Shared room near Downtown / South Lake Union','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','Seattle','City Centre','seattle','city-centre','shared_2bhk',1600,1300,2000,1.0,100,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed; no WA state income tax','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','Seattle','City Centre','seattle','city-centre','solo_1bhk',2518,2050,3100,1.0,100,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 Seattle city-centre 1-bed baseline (~$2,518/mo)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','Austin','City Centre','austin','city-centre','pg_shared',950,750,1250,1.0,120,'seed_estimate_2026','seed_estimate_2026',TRUE,'Shared room in central Austin','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','Austin','City Centre','austin','city-centre','shared_2bhk',1350,1100,1700,1.0,120,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed; no TX state income tax','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('US','USD','Austin','City Centre','austin','city-centre','solo_1bhk',2188,1750,2700,1.0,120,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 Austin city-centre 1-bed baseline (~$2,188/mo)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- UNITED KINGDOM (GBP — converted from USD equiv @ 0.79)
  ('GB','GBP','London','City Centre (Zones 1-2)','london','city-centre','pg_shared',1050,850,1350,1.25,175,'seed_estimate_2026','seed_estimate_2026',TRUE,'Typical UK deposit is ~5 weeks (1.25 mo) under Tenant Fees Act','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('GB','GBP','London','City Centre (Zones 1-2)','london','city-centre','shared_2bhk',1450,1200,1850,1.25,175,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed flat; check Council Tax band','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('GB','GBP','London','City Centre (Zones 1-2)','london','city-centre','solo_1bhk',2260,1850,2800,1.25,175,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$2,861 USD equiv); Zones 3-4 lower','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('GB','GBP','Manchester','City Centre','manchester','city-centre','pg_shared',680,550,850,1.25,85,'seed_estimate_2026','seed_estimate_2026',TRUE,'Much lighter rent burden than London','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('GB','GBP','Manchester','City Centre','manchester','city-centre','shared_2bhk',880,720,1100,1.25,85,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed flat in central Manchester','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('GB','GBP','Manchester','City Centre','manchester','city-centre','solo_1bhk',1350,1100,1650,1.25,85,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$1,708 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- CANADA (CAD)
  ('CA','CAD','Toronto','City Centre','toronto','city-centre','pg_shared',1150,950,1450,1.0,156,'seed_estimate_2026','seed_estimate_2026',TRUE,'Ontario leases typically collect first & last month upfront','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('CA','CAD','Toronto','City Centre','toronto','city-centre','shared_2bhk',1600,1350,1950,1.0,156,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a downtown 2-bed condo','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('CA','CAD','Toronto','City Centre','toronto','city-centre','solo_1bhk',2460,2100,2900,1.0,156,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed baseline (~CA$2,200 outside centre)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('CA','CAD','Vancouver','City Centre','vancouver','city-centre','pg_shared',1250,1000,1550,0.5,110,'seed_estimate_2026','seed_estimate_2026',TRUE,'BC security deposit capped at 0.5 month rent','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('CA','CAD','Vancouver','City Centre','vancouver','city-centre','shared_2bhk',1750,1450,2150,0.5,110,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed apartment','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('CA','CAD','Vancouver','City Centre','vancouver','city-centre','solo_1bhk',2725,2300,3250,0.5,110,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$1,934 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- GERMANY (EUR)
  ('DE','EUR','Berlin','City Centre (Ring)','berlin','city-centre','pg_shared',750,600,950,3.0,58,'seed_estimate_2026','seed_estimate_2026',TRUE,'WG shared room; Kaution up to 3 months cold rent (verify cap)','{"pg_shared":"Shared Room (WG)","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('DE','EUR','Berlin','City Centre (Ring)','berlin','city-centre','shared_2bhk',1050,850,1300,3.0,58,'seed_estimate_2026','seed_estimate_2026',TRUE,'Warm rent share; Deutschlandticket ~€58/mo','{"pg_shared":"Shared Room (WG)","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('DE','EUR','Berlin','City Centre (Ring)','berlin','city-centre','solo_1bhk',1565,1200,1950,3.0,58,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~€1,110 outside Ring)','{"pg_shared":"Shared Room (WG)","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- NETHERLANDS (EUR)
  ('NL','EUR','Amsterdam','City Centre','amsterdam','city-centre','pg_shared',1050,850,1300,2.0,95,'seed_estimate_2026','seed_estimate_2026',TRUE,'Tight housing market; 2-month deposit cap under Dutch law','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('NL','EUR','Amsterdam','City Centre','amsterdam','city-centre','shared_2bhk',1450,1200,1800,2.0,95,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed flat','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('NL','EUR','Amsterdam','City Centre','amsterdam','city-centre','solo_1bhk',2335,1900,2850,2.0,95,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$2,511 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- IRELAND (EUR)
  ('IE','EUR','Dublin','City Centre','dublin','city-centre','pg_shared',1000,800,1250,1.0,115,'seed_estimate_2026','seed_estimate_2026',TRUE,'Typical 1-month security deposit in Dublin','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('IE','EUR','Dublin','City Centre','dublin','city-centre','shared_2bhk',1400,1150,1750,1.0,115,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed apartment','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('IE','EUR','Dublin','City Centre','dublin','city-centre','solo_1bhk',2190,1800,2650,1.0,115,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$2,357 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- UAE (AED)
  ('AE','AED','Dubai','City Centre (Marina / Downtown)','dubai','city-centre','pg_shared',3800,2800,5200,1.0,350,'seed_estimate_2026','seed_estimate_2026',TRUE,'0% personal income tax; note annual cheque schedule & 5% agency fee','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AE','AED','Dubai','City Centre (Marina / Downtown)','dubai','city-centre','shared_2bhk',5800,4500,7500,1.0,350,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed; confirm DEWA & chiller fees','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AE','AED','Dubai','City Centre (Marina / Downtown)','dubai','city-centre','solo_1bhk',8600,6500,11500,1.0,350,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$2,344 USD equiv); JVC/Deira lower','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AE','AED','Abu Dhabi','City Centre','abu-dhabi','city-centre','pg_shared',3200,2400,4400,1.0,300,'seed_estimate_2026','seed_estimate_2026',TRUE,'0% personal income tax; lower baseline than prime Dubai','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AE','AED','Abu Dhabi','City Centre','abu-dhabi','city-centre','shared_2bhk',4900,3800,6400,1.0,300,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed flat','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AE','AED','Abu Dhabi','City Centre','abu-dhabi','city-centre','solo_1bhk',7370,5600,9500,1.0,300,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$2,007 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- SINGAPORE (SGD)
  ('SG','SGD','Singapore','City Centre','singapore','city-centre','pg_shared',1250,950,1650,1.0,130,'seed_estimate_2026','seed_estimate_2026',TRUE,'HDB common room is significantly cheaper than central condos','{"pg_shared":"HDB Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('SG','SGD','Singapore','City Centre','singapore','city-centre','shared_2bhk',2250,1800,2850,1.5,130,'seed_estimate_2026','seed_estimate_2026',TRUE,'1 month deposit for 1-yr lease; 2 months for 2-yr lease','{"pg_shared":"HDB Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('SG','SGD','Singapore','City Centre','singapore','city-centre','solo_1bhk',4340,3400,5400,1.5,130,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed condo (~$3,238 USD equiv); HDB outside centre lower','{"pg_shared":"HDB Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- AUSTRALIA (AUD)
  ('AU','AUD','Sydney','City Centre','sydney','city-centre','pg_shared',1650,1300,2100,1.0,220,'seed_estimate_2026','seed_estimate_2026',TRUE,'NSW rental bond capped at 4 weeks (~1 month)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AU','AUD','Sydney','City Centre','sydney','city-centre','shared_2bhk',2350,1900,2950,1.0,220,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed apartment','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AU','AUD','Sydney','City Centre','sydney','city-centre','solo_1bhk',3840,3150,4700,1.0,220,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$2,460 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AU','AUD','Melbourne','City Centre','melbourne','city-centre','pg_shared',1200,950,1550,1.0,190,'seed_estimate_2026','seed_estimate_2026',TRUE,'VIC rental bond typically 1 month','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AU','AUD','Melbourne','City Centre','melbourne','city-centre','shared_2bhk',1650,1350,2100,1.0,190,'seed_estimate_2026','seed_estimate_2026',TRUE,'Per-person share of a 2-bed flat','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),
  ('AU','AUD','Melbourne','City Centre','melbourne','city-centre','solo_1bhk',2655,2200,3250,1.0,190,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 city-centre 1-bed (~$1,703 USD equiv)','{"pg_shared":"Shared Room","shared_2bhk":"Shared 2-Bed","solo_1bhk":"Studio / 1-Bed"}'::jsonb),

  -- JAPAN (JPY)
  ('JP','JPY','Tokyo','23 Wards (Central)','tokyo','23-wards','pg_shared',75000,58000,95000,1.0,12000,'seed_estimate_2026','seed_estimate_2026',TRUE,'Share house — avoids high upfront key money (reikin) & guarantor fees','{"pg_shared":"Share House","shared_2bhk":"Shared 2DK","solo_1bhk":"1K / 1LDK Apartment"}'::jsonb),
  ('JP','JPY','Tokyo','23 Wards (Central)','tokyo','23-wards','shared_2bhk',110000,88000,140000,1.0,12000,'seed_estimate_2026','seed_estimate_2026',TRUE,'1K studio / shared 2DK (~¥110k); budget extra for key money, agency & guarantor fees','{"pg_shared":"Share House","shared_2bhk":"Shared 2DK","solo_1bhk":"1K / 1LDK Apartment"}'::jsonb),
  ('JP','JPY','Tokyo','23 Wards (Central)','tokyo','23-wards','solo_1bhk',181000,135000,235000,1.0,12000,'seed_estimate_2026','seed_estimate_2026',TRUE,'2026 23-ward 1LDK (~¥181k); note upfront key money, agency & guarantor fees','{"pg_shared":"Share House","shared_2bhk":"Shared 2DK","solo_1bhk":"1K / 1LDK Apartment"}'::jsonb)
ON CONFLICT (country_code, city_slug, area_slug, housing_type) DO NOTHING;
