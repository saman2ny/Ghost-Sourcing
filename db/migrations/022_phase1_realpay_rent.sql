-- ============================================================================
-- Migration 022: Phase 1 RealPay Rent Benchmarks & Crowdsourced Submissions
-- ============================================================================

CREATE TABLE IF NOT EXISTS rent_benchmarks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city TEXT NOT NULL,
  area TEXT NOT NULL,
  housing_type TEXT NOT NULL CHECK (housing_type IN ('pg_shared', 'shared_2bhk', 'solo_1bhk')),
  median_monthly_rent_inr INTEGER NOT NULL,
  p25_monthly_rent_inr INTEGER,
  p75_monthly_rent_inr INTEGER,
  typical_deposit_months NUMERIC(4,2) DEFAULT 5.0,
  est_commute_monthly_inr INTEGER DEFAULT 1500,
  source_label TEXT NOT NULL DEFAULT 'seed_estimate',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (city, area, housing_type)
);

CREATE INDEX IF NOT EXISTS idx_rent_benchmarks_city ON rent_benchmarks (city, area);

CREATE TABLE IF NOT EXISTS rent_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city TEXT NOT NULL,
  area TEXT NOT NULL,
  housing_type TEXT NOT NULL CHECK (housing_type IN ('pg_shared', 'shared_2bhk', 'solo_1bhk')),
  monthly_rent_inr INTEGER NOT NULL CHECK (monthly_rent_inr BETWEEN 2000 AND 250000),
  deposit_inr INTEGER CHECK (deposit_inr BETWEEN 0 AND 2000000),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed realistic India tech-hub rent benchmarks (INR/month)
INSERT INTO rent_benchmarks (city, area, housing_type, median_monthly_rent_inr, p25_monthly_rent_inr, p75_monthly_rent_inr, typical_deposit_months, est_commute_monthly_inr, source_label) VALUES
  -- Bengaluru
  ('Bengaluru', 'Domlur',          'pg_shared',   11500,  9500, 14000, 1.0, 1800, 'seed_estimate'),
  ('Bengaluru', 'Domlur',          'shared_2bhk', 17500, 15000, 21000, 5.0, 2200, 'seed_estimate'),
  ('Bengaluru', 'Domlur',          'solo_1bhk',   24000, 20000, 29000, 6.0, 2200, 'seed_estimate'),
  ('Bengaluru', 'Bellandur',       'pg_shared',   11000,  9000, 13500, 1.0, 1600, 'seed_estimate'),
  ('Bengaluru', 'Bellandur',       'shared_2bhk', 18000, 15500, 22000, 5.0, 2000, 'seed_estimate'),
  ('Bengaluru', 'Bellandur',       'solo_1bhk',   25000, 21000, 30000, 6.0, 2000, 'seed_estimate'),
  ('Bengaluru', 'Marathahalli',    'pg_shared',    9500,  8000, 12000, 1.0, 1800, 'seed_estimate'),
  ('Bengaluru', 'Marathahalli',    'shared_2bhk', 15000, 13000, 18500, 5.0, 2200, 'seed_estimate'),
  ('Bengaluru', 'Marathahalli',    'solo_1bhk',   20000, 17000, 24000, 5.0, 2200, 'seed_estimate'),
  ('Bengaluru', 'Whitefield',      'pg_shared',   10000,  8500, 12500, 1.0, 2000, 'seed_estimate'),
  ('Bengaluru', 'Whitefield',      'shared_2bhk', 16500, 14000, 20000, 5.0, 2400, 'seed_estimate'),
  ('Bengaluru', 'Whitefield',      'solo_1bhk',   22000, 18500, 27000, 6.0, 2400, 'seed_estimate'),
  ('Bengaluru', 'Koramangala',     'pg_shared',   13000, 11000, 16000, 1.0, 1800, 'seed_estimate'),
  ('Bengaluru', 'Koramangala',     'shared_2bhk', 21000, 18000, 25000, 6.0, 2200, 'seed_estimate'),
  ('Bengaluru', 'Koramangala',     'solo_1bhk',   28000, 24000, 34000, 6.0, 2200, 'seed_estimate'),
  ('Bengaluru', 'BTM Layout',      'pg_shared',    9000,  7500, 11500, 1.0, 1800, 'seed_estimate'),
  ('Bengaluru', 'BTM Layout',      'shared_2bhk', 14500, 12000, 17500, 5.0, 2000, 'seed_estimate'),
  ('Bengaluru', 'BTM Layout',      'solo_1bhk',   19000, 16000, 23000, 5.0, 2000, 'seed_estimate'),
  ('Bengaluru', 'Electronic City', 'pg_shared',    8500,  7000, 10500, 1.0, 1600, 'seed_estimate'),
  ('Bengaluru', 'Electronic City', 'shared_2bhk', 13000, 11000, 16000, 4.0, 1800, 'seed_estimate'),
  ('Bengaluru', 'Electronic City', 'solo_1bhk',   16500, 14000, 20000, 5.0, 1800, 'seed_estimate'),
  -- Chennai
  ('Chennai',   'OMR / Sholinganallur', 'pg_shared',    8500,  7000, 10500, 1.0, 1500, 'seed_estimate'),
  ('Chennai',   'OMR / Sholinganallur', 'shared_2bhk', 12500, 10500, 15000, 4.0, 1800, 'seed_estimate'),
  ('Chennai',   'OMR / Sholinganallur', 'solo_1bhk',   16500, 14000, 20000, 5.0, 1800, 'seed_estimate'),
  ('Chennai',   'Velachery',            'pg_shared',    9000,  7500, 11000, 1.0, 1500, 'seed_estimate'),
  ('Chennai',   'Velachery',            'shared_2bhk', 13500, 11500, 16500, 5.0, 1800, 'seed_estimate'),
  ('Chennai',   'Velachery',            'solo_1bhk',   18000, 15000, 22000, 5.0, 1800, 'seed_estimate'),
  -- Hyderabad
  ('Hyderabad', 'Gachibowli',      'pg_shared',    9500,  8000, 12000, 1.0, 1500, 'seed_estimate'),
  ('Hyderabad', 'Gachibowli',      'shared_2bhk', 15000, 13000, 18000, 2.0, 1800, 'seed_estimate'),
  ('Hyderabad', 'Gachibowli',      'solo_1bhk',   21000, 18000, 25000, 2.0, 1800, 'seed_estimate'),
  ('Hyderabad', 'HITEC City',      'pg_shared',   10000,  8500, 12500, 1.0, 1500, 'seed_estimate'),
  ('Hyderabad', 'HITEC City',      'shared_2bhk', 16000, 13500, 19500, 2.0, 1800, 'seed_estimate'),
  ('Hyderabad', 'HITEC City',      'solo_1bhk',   22500, 19000, 27000, 2.0, 1800, 'seed_estimate'),
  -- Pune
  ('Pune',      'Hinjewadi',       'pg_shared',    8500,  7000, 10500, 1.0, 1500, 'seed_estimate'),
  ('Pune',      'Hinjewadi',       'shared_2bhk', 13500, 11500, 16500, 2.0, 1800, 'seed_estimate'),
  ('Pune',      'Hinjewadi',       'solo_1bhk',   18500, 15500, 22000, 2.0, 1800, 'seed_estimate'),
  ('Pune',      'Baner',           'pg_shared',    9500,  8000, 11500, 1.0, 1500, 'seed_estimate'),
  ('Pune',      'Baner',           'shared_2bhk', 15000, 13000, 18500, 2.0, 1800, 'seed_estimate'),
  ('Pune',      'Baner',           'solo_1bhk',   21000, 18000, 25000, 2.0, 1800, 'seed_estimate'),
  -- Mumbai
  ('Mumbai',    'Powai',           'pg_shared',   14500, 12000, 18000, 1.0, 2000, 'seed_estimate'),
  ('Mumbai',    'Powai',           'shared_2bhk', 24000, 20000, 29000, 3.0, 2400, 'seed_estimate'),
  ('Mumbai',    'Powai',           'solo_1bhk',   36000, 30000, 44000, 3.0, 2400, 'seed_estimate'),
  -- Gurugram
  ('Gurugram',  'Cyber City',      'pg_shared',   11500,  9500, 14000, 1.0, 1800, 'seed_estimate'),
  ('Gurugram',  'Cyber City',      'shared_2bhk', 18000, 15000, 22000, 2.0, 2200, 'seed_estimate'),
  ('Gurugram',  'Cyber City',      'solo_1bhk',   26000, 22000, 32000, 2.0, 2200, 'seed_estimate')
ON CONFLICT (city, area, housing_type) DO NOTHING;
