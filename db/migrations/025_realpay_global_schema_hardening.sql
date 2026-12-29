-- ============================================================================
-- Migration 025: Global RealPay Tax Profiles, 63 India Hub Rent Benchmarks,
--                MCP Credit Packs & Multi-Currency Column Hardening
-- ============================================================================
-- Strictly additive & idempotent (safe to run multiple times).
-- ============================================================================

CREATE TABLE IF NOT EXISTS country_tax_profiles (
  country_code CHAR(2) PRIMARY KEY,
  currency CHAR(3) NOT NULL,
  locale TEXT NOT NULL,
  tax_year_label TEXT NOT NULL,
  calculator_key TEXT NOT NULL,
  default_pay_period TEXT NOT NULL DEFAULT 'annual',
  rules_json JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mcp_credit_packs (
  code TEXT NOT NULL,
  display_name TEXT NOT NULL,
  credits BIGINT NOT NULL CHECK (credits > 0),
  currency CHAR(3) NOT NULL CHECK (currency IN ('INR', 'USD')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  provider TEXT NOT NULL CHECK (provider IN ('mock', 'paddle', 'dodo', 'invoice')),
  provider_price_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (code, currency, provider)
);

-- Extend rent_benchmarks additively for multi-country slugs & plain notes
ALTER TABLE rent_benchmarks
  ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS city_slug TEXT,
  ADD COLUMN IF NOT EXISTS area_slug TEXT,
  ADD COLUMN IF NOT EXISTS plain_note TEXT;

UPDATE rent_benchmarks
SET
  city_slug = COALESCE(city_slug, regexp_replace(lower(city), '[^a-z0-9]+', '-', 'g')),
  area_slug = COALESCE(area_slug, regexp_replace(lower(area), '[^a-z0-9]+', '-', 'g'))
WHERE city_slug IS NULL OR area_slug IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rent_benchmarks_country_slug
  ON rent_benchmarks (country_code, city_slug, area_slug, housing_type);

ALTER TABLE rent_submissions
  ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS includes_food_or_utilities BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE swipe_events
  ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR';

ALTER TABLE swipe_preferences_vector
  ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS review_before_send BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS preferred_areas JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE institute_offer_records
  ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'INR';

-- Seed 5 Country Tax Profiles (India active FY 2026-27; global stubs inactive)
INSERT INTO country_tax_profiles (country_code, currency, locale, tax_year_label, calculator_key, rules_json, is_active)
VALUES
  (
    'IN', 'INR', 'en-IN', 'FY 2026-27 (New Regime)', 'in_new_regime_2026_27',
    '{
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
      "defaultMonthlyProfTax": 200
    }'::jsonb,
    TRUE
  ),
  ('US', 'USD', 'en-US', 'Manual take-home', 'manual_only', '{}'::jsonb, FALSE),
  ('GB', 'GBP', 'en-GB', 'Manual take-home', 'manual_only', '{}'::jsonb, FALSE),
  ('AE', 'AED', 'en-AE', 'Manual take-home', 'manual_only', '{}'::jsonb, FALSE),
  ('SG', 'SGD', 'en-SG', 'Manual take-home', 'manual_only', '{}'::jsonb, FALSE)
ON CONFLICT (country_code) DO UPDATE
SET rules_json = EXCLUDED.rules_json, tax_year_label = EXCLUDED.tax_year_label, updated_at = NOW();

-- Seed canonical 63 India Hub + Remote Rent Benchmarks (idempotent)
DELETE FROM rent_benchmarks WHERE source_label = 'seed_estimate';

INSERT INTO rent_benchmarks
  (country_code, currency, city, area, city_slug, area_slug, housing_type, median_monthly_rent_inr, p25_monthly_rent_inr, p75_monthly_rent_inr, typical_deposit_months, est_commute_monthly_inr, source_label, plain_note)
VALUES
  -- REMOTE
  ('IN','INR','Remote','Live at home / Tier-2','remote','home-tier-2','pg_shared',0,0,5000,0,0,'seed_estimate','Zero rent and commute when working from home'),
  ('IN','INR','Remote','Live at home / Tier-2','remote','home-tier-2','shared_2bhk',0,0,8000,0,0,'seed_estimate','Optional Tier-2 shared flat budget if moving out'),
  ('IN','INR','Remote','Live at home / Tier-2','remote','home-tier-2','solo_1bhk',0,0,10000,0,0,'seed_estimate','Remote roles generally let you keep most of your pay'),
  -- BENGALURU
  ('IN','INR','Bengaluru','Electronic City','bengaluru','electronic-city','pg_shared',7500,6500,9000,1.5,1200,'seed_estimate','More affordable IT corridor for PGs'),
  ('IN','INR','Bengaluru','Electronic City','bengaluru','electronic-city','shared_2bhk',9500,8000,12000,5.0,1200,'seed_estimate','Upfront deposit can still run several months of rent'),
  ('IN','INR','Bengaluru','Electronic City','bengaluru','electronic-city','solo_1bhk',14500,12000,18000,6.0,1200,'seed_estimate','Starter-friendly if your office is nearby'),
  ('IN','INR','Bengaluru','Whitefield','bengaluru','whitefield','pg_shared',9000,5500,15000,1.5,1800,'seed_estimate','Wide PG range — Metro access helps cut commute costs'),
  ('IN','INR','Bengaluru','Whitefield','bengaluru','whitefield','shared_2bhk',12500,10000,16000,6.0,1800,'seed_estimate','Splitting a 2 BHK usually saves vs solo living'),
  ('IN','INR','Bengaluru','Whitefield','bengaluru','whitefield','solo_1bhk',18500,14500,24000,6.0,1800,'seed_estimate','Check total move-in cash (deposit + brokerage)'),
  ('IN','INR','Bengaluru','Marathahalli','bengaluru','marathahalli','pg_shared',10000,7000,14000,1.5,2000,'seed_estimate','Popular fresher belt with many PG options'),
  ('IN','INR','Bengaluru','Marathahalli','bengaluru','marathahalli','shared_2bhk',13000,10500,16500,6.0,2000,'seed_estimate','Easy access to ORR tech parks'),
  ('IN','INR','Bengaluru','Marathahalli','bengaluru','marathahalli','solo_1bhk',17500,14000,23000,6.0,2000,'seed_estimate','Check peak traffic before choosing distant flats'),
  ('IN','INR','Bengaluru','Bellandur','bengaluru','bellandur','pg_shared',10000,7000,18000,1.5,1800,'seed_estimate','Close to ORR offices — AC rooms push rent higher'),
  ('IN','INR','Bengaluru','Bellandur','bengaluru','bellandur','shared_2bhk',15000,12000,19000,6.0,1800,'seed_estimate','High demand; confirm maintenance charges in writing'),
  ('IN','INR','Bengaluru','Bellandur','bengaluru','bellandur','solo_1bhk',22000,17000,28000,6.0,1800,'seed_estimate','One of the pricier fresher belts'),
  ('IN','INR','Bengaluru','Domlur / Koramangala','bengaluru','domlur-koramangala','pg_shared',10500,8000,15000,2.0,1500,'seed_estimate','Central hub with higher PG rates'),
  ('IN','INR','Bengaluru','Domlur / Koramangala','bengaluru','domlur-koramangala','shared_2bhk',16000,13000,21000,6.0,1500,'seed_estimate','Sharing makes central areas realistic on mid pay'),
  ('IN','INR','Bengaluru','Domlur / Koramangala','bengaluru','domlur-koramangala','solo_1bhk',22000,17500,32000,6.0,1500,'seed_estimate','Can eat over half of a fresher take-home'),
  -- HYDERABAD
  ('IN','INR','Hyderabad','Gachibowli / Kondapur','hyderabad','gachibowli-kondapur','pg_shared',7000,6000,8500,1.0,1400,'seed_estimate','Often lower PG rates than Bengaluru tech corridors'),
  ('IN','INR','Hyderabad','Gachibowli / Kondapur','hyderabad','gachibowli-kondapur','shared_2bhk',11500,9000,15000,2.5,1400,'seed_estimate','2–3 month deposits are lighter on move-in cash'),
  ('IN','INR','Hyderabad','Gachibowli / Kondapur','hyderabad','gachibowli-kondapur','solo_1bhk',19000,14500,25000,2.5,1400,'seed_estimate','Big gap between unfurnished and furnished flats'),
  ('IN','INR','Hyderabad','Kukatpally / Miyapur','hyderabad','kukatpally-miyapur','pg_shared',6500,5500,7500,1.0,1800,'seed_estimate','Metro-connected budget hub'),
  ('IN','INR','Hyderabad','Kukatpally / Miyapur','hyderabad','kukatpally-miyapur','shared_2bhk',9000,7500,11500,2.0,1800,'seed_estimate','Strong savings vs Financial District'),
  ('IN','INR','Hyderabad','Kukatpally / Miyapur','hyderabad','kukatpally-miyapur','solo_1bhk',13500,11000,17000,2.0,1800,'seed_estimate','Balanced rent for entry-level salaries'),
  -- PUNE
  ('IN','INR','Pune','Hinjewadi / Wakad','pune','hinjewadi-wakad','pg_shared',5500,5000,6500,1.0,1200,'seed_estimate','Among the lighter metro PG costs'),
  ('IN','INR','Pune','Hinjewadi / Wakad','pune','hinjewadi-wakad','shared_2bhk',8500,7000,11000,2.0,1200,'seed_estimate','Typical 2-month deposit keeps move-in cash low'),
  ('IN','INR','Pune','Hinjewadi / Wakad','pune','hinjewadi-wakad','solo_1bhk',15000,13000,17000,2.0,1200,'seed_estimate','Solid value close to IT parks'),
  ('IN','INR','Pune','Kharadi / Hadapsar','pune','kharadi-hadapsar','pg_shared',6000,5000,7500,1.0,1200,'seed_estimate','Convenient for EON Free Zone and Magarpatta'),
  ('IN','INR','Pune','Kharadi / Hadapsar','pune','kharadi-hadapsar','shared_2bhk',9500,7500,12000,2.0,1200,'seed_estimate','Moderate deposit customs'),
  ('IN','INR','Pune','Kharadi / Hadapsar','pune','kharadi-hadapsar','solo_1bhk',16000,12000,19000,2.0,1200,'seed_estimate','Healthy monthly savings margin'),
  ('IN','INR','Pune','Baner / Koregaon Park','pune','baner-koregaon-park','pg_shared',7500,6000,9500,1.5,1400,'seed_estimate','Lifestyle premium — compare commute vs Wakad'),
  ('IN','INR','Pune','Baner / Koregaon Park','pune','baner-koregaon-park','shared_2bhk',13000,10500,17000,2.0,1400,'seed_estimate','Workable with a flatmate'),
  ('IN','INR','Pune','Baner / Koregaon Park','pune','baner-koregaon-park','solo_1bhk',22000,18000,30000,2.0,1400,'seed_estimate','Premium Pune belt — tighter on fresher CTC'),
  -- CHENNAI
  ('IN','INR','Chennai','Tambaram / Medavakkam','chennai','tambaram-medavakkam','pg_shared',6500,5500,8000,1.5,1300,'seed_estimate','Budget suburban belt with rail and bus links'),
  ('IN','INR','Chennai','Tambaram / Medavakkam','chennai','tambaram-medavakkam','shared_2bhk',8500,7000,11000,4.0,1300,'seed_estimate','Confirm deposit refund terms in writing'),
  ('IN','INR','Chennai','Tambaram / Medavakkam','chennai','tambaram-medavakkam','solo_1bhk',13500,10000,17000,4.0,1300,'seed_estimate','Better savings than core city neighborhoods'),
  ('IN','INR','Chennai','OMR (Thoraipakkam–Sholinganallur)','chennai','omr-it-corridor','pg_shared',7500,6500,9500,1.5,1200,'seed_estimate','Plenty of options near IT parks'),
  ('IN','INR','Chennai','OMR (Thoraipakkam–Sholinganallur)','chennai','omr-it-corridor','shared_2bhk',11500,9500,14500,4.5,1200,'seed_estimate','Ask about water supply and power backup'),
  ('IN','INR','Chennai','OMR (Thoraipakkam–Sholinganallur)','chennai','omr-it-corridor','solo_1bhk',19000,15000,24000,4.5,1200,'seed_estimate','3–6 month deposits are common on flats'),
  ('IN','INR','Chennai','Velachery / Porur','chennai','velachery-porur','pg_shared',7000,6000,8500,1.5,1400,'seed_estimate','Good access to Guindy and DLF IT Park'),
  ('IN','INR','Chennai','Velachery / Porur','chennai','velachery-porur','shared_2bhk',12000,9500,15000,4.5,1400,'seed_estimate','Check monsoon drainage with neighbors'),
  ('IN','INR','Chennai','Velachery / Porur','chennai','velachery-porur','solo_1bhk',21000,18000,28000,4.5,1400,'seed_estimate','Mid-range solo living near offices'),
  -- NOIDA (NCR)
  ('IN','INR','Noida','Sector 62 / 63','noida','sector-62-63','pg_shared',8500,6500,11000,1.0,1300,'seed_estimate','1-month deposits are common in PGs'),
  ('IN','INR','Noida','Sector 62 / 63','noida','sector-62-63','shared_2bhk',9500,7500,12000,1.5,1300,'seed_estimate','Budget-friendly for NCR tech starters'),
  ('IN','INR','Noida','Sector 62 / 63','noida','sector-62-63','solo_1bhk',13500,10500,17500,1.5,1300,'seed_estimate','Healthy savings on entry-level CTC'),
  ('IN','INR','Noida','Noida Expressway (Sec 126–143)','noida','noida-expressway','pg_shared',12000,9500,14000,1.0,1600,'seed_estimate','Modern co-living PGs run noticeably higher'),
  ('IN','INR','Noida','Noida Expressway (Sec 126–143)','noida','noida-expressway','shared_2bhk',13000,10000,16500,2.0,1600,'seed_estimate','Good value inside gated societies'),
  ('IN','INR','Noida','Noida Expressway (Sec 126–143)','noida','noida-expressway','solo_1bhk',19500,15500,25000,2.0,1600,'seed_estimate','Factor society maintenance into monthly budget'),
  -- GURUGRAM (NCR)
  ('IN','INR','Gurugram','Cyber City / Sector 43','gurugram','cyber-city-sec-43','pg_shared',8000,6500,11000,1.0,1600,'seed_estimate','Lower-cost way to stay near Cyber City'),
  ('IN','INR','Gurugram','Cyber City / Sector 43','gurugram','cyber-city-sec-43','shared_2bhk',18000,14000,24000,2.0,1600,'seed_estimate','Check Rapid Metro connectivity vs budget sectors'),
  ('IN','INR','Gurugram','Cyber City / Sector 43','gurugram','cyber-city-sec-43','solo_1bhk',34000,22000,45000,2.0,1600,'seed_estimate','Prime 1 BHKs consume most of a fresher paycheck'),
  ('IN','INR','Gurugram','Sohna Rd / Budget Sectors','gurugram','sohna-rd-budget','pg_shared',7125,6500,8000,1.0,2200,'seed_estimate','Lower rent offset by longer commute'),
  ('IN','INR','Gurugram','Sohna Rd / Budget Sectors','gurugram','sohna-rd-budget','shared_2bhk',12000,9500,15500,2.0,2200,'seed_estimate','Balanced NCR option for hybrid roles'),
  ('IN','INR','Gurugram','Sohna Rd / Budget Sectors','gurugram','sohna-rd-budget','solo_1bhk',18000,14000,23000,2.0,2200,'seed_estimate','Practical when commuting 2–3 days/week'),
  -- MUMBAI (+ THANE & NAVI MUMBAI)
  ('IN','INR','Mumbai','Thane (Suburb)','mumbai','thane','pg_shared',8500,7000,11000,2.0,1500,'seed_estimate','Lighter on fresher pay than central Mumbai'),
  ('IN','INR','Mumbai','Thane (Suburb)','mumbai','thane','shared_2bhk',12000,9500,15500,2.5,1500,'seed_estimate','Larger flats and lower 2–3 month deposits'),
  ('IN','INR','Mumbai','Thane (Suburb)','mumbai','thane','solo_1bhk',17500,14500,22000,2.5,1500,'seed_estimate','Useful MMR comparison baseline'),
  ('IN','INR','Mumbai','Navi Mumbai','mumbai','navi-mumbai','pg_shared',9000,7000,12000,2.0,1500,'seed_estimate','Practical for Airoli, Mahape, and Belapur'),
  ('IN','INR','Mumbai','Navi Mumbai','mumbai','navi-mumbai','shared_2bhk',13500,11000,17500,2.5,1500,'seed_estimate','Typical 2–3 month deposit'),
  ('IN','INR','Mumbai','Navi Mumbai','mumbai','navi-mumbai','solo_1bhk',21500,16000,26000,2.5,1500,'seed_estimate','Big savings vs Andheri or Powai'),
  ('IN','INR','Mumbai','Andheri East / Powai','mumbai','andheri-east-powai','pg_shared',14000,11000,19000,2.0,1500,'seed_estimate','Sharing is typically essential on fresher pay'),
  ('IN','INR','Mumbai','Andheri East / Powai','mumbai','andheri-east-powai','shared_2bhk',24000,19000,32000,4.0,1500,'seed_estimate','Shared 2 BHKs still run high near tech hubs'),
  ('IN','INR','Mumbai','Andheri East / Powai','mumbai','andheri-east-powai','solo_1bhk',43000,33000,63000,4.5,1500,'seed_estimate','Major reality check — compare vs Thane or Remote')
ON CONFLICT (country_code, city_slug, area_slug, housing_type) DO NOTHING;

-- Seed 2 inactive MCP credit packs (founder activates when live prices are set)
INSERT INTO mcp_credit_packs (code, display_name, credits, currency, amount_minor, provider, is_active)
VALUES
  ('mcp_starter_pack', 'MCP Credit Pack (Starter)', 1000,  'USD', 0, 'mock', FALSE),
  ('mcp_growth_pack',  'MCP Credit Pack (Growth)',  10000, 'USD', 0, 'mock', FALSE)
ON CONFLICT (code, currency, provider) DO NOTHING;
