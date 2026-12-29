-- ============================================================================
-- Migration 035: Public SEO & Direct-Jobs Fields on imported_hiring_posts
-- Additive & idempotent for PostgreSQL 16. Migrations 001-034 untouched.
-- ============================================================================

ALTER TABLE imported_hiring_posts
  ADD COLUMN IF NOT EXISTS listing_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE imported_hiring_posts DROP CONSTRAINT IF EXISTS imported_hiring_posts_listing_status_check;
ALTER TABLE imported_hiring_posts ADD CONSTRAINT imported_hiring_posts_listing_status_check
  CHECK (listing_status IN ('active', 'filled', 'expired', 'takedown_pending', 'removed'));

CREATE INDEX IF NOT EXISTS idx_imported_posts_public_seo
  ON imported_hiring_posts (visibility, domain_classification, moderation_status, listing_status, created_at DESC);

-- Seed 4 verified corporate-MX public opt-in direct-to-HR listings (using DB geo_cities lookups, zero hardcoded IDs)
INSERT INTO imported_hiring_posts (
  id, tenant_id, created_by_user_id, intake_channel, visibility, moderation_status, listing_status,
  title, department, company_name, skills, raw_location_text, country_iso2, city_id, area_text,
  currency, work_mode, exp_min_years, exp_max_years, salary_min, salary_max, salary_period,
  application_email, application_domain, domain_classification, summary_text, expires_at
)
SELECT
  '11111111-2222-4333-8444-555555550001'::uuid,
  NULL, NULL, 'recruiter_public_intake', 'community_shared', 'approved', 'active',
  'Senior Full-Stack Engineer (TypeScript & Node.js)', 'Engineering', 'Acme Cloud Labs',
  '["TypeScript","Node.js","PostgreSQL","React","Docker"]'::jsonb,
  'Bengaluru, India', trim(c.country_iso2), c.id, 'Bellandur',
  trim(co.currency), 'hybrid', 3.0, 6.0, 2400000, 3400000, 'annual',
  'careers@acmecloudlabs.io', 'acmecloudlabs.io', 'corporate_mx_ok',
  'Own core product APIs, multi-tenant PostgreSQL workloads, and React web experiences with a lean engineering team in Bellandur.',
  NOW() + INTERVAL '45 days'
FROM geo_cities c
JOIN geo_countries co ON co.iso2 = c.country_iso2
WHERE lower(c.slug) = 'bengaluru' AND trim(c.country_iso2) = 'IN'
LIMIT 1
ON CONFLICT (id) DO NOTHING;

INSERT INTO imported_hiring_posts (
  id, tenant_id, created_by_user_id, intake_channel, visibility, moderation_status, listing_status,
  title, department, company_name, skills, raw_location_text, country_iso2, city_id, area_text,
  currency, work_mode, exp_min_years, exp_max_years, salary_min, salary_max, salary_period,
  application_email, application_domain, domain_classification, summary_text, expires_at
)
SELECT
  '11111111-2222-4333-8444-555555550002'::uuid,
  NULL, NULL, 'recruiter_public_intake', 'community_shared', 'approved', 'active',
  'DevOps & Cloud Platform Engineer', 'Infrastructure', 'Kaveri Systems',
  '["AWS","Kubernetes","Terraform","Linux","CI/CD"]'::jsonb,
  'Chennai, India', trim(c.country_iso2), c.id, 'OMR',
  trim(co.currency), 'hybrid', 2.0, 5.0, 1400000, 2200000, 'annual',
  'hiring@kaverisystems.com', 'kaverisystems.com', 'corporate_mx_ok',
  'Manage production Kubernetes clusters, GitOps pipelines, and observability stacks for high-throughput SaaS platforms.',
  NOW() + INTERVAL '45 days'
FROM geo_cities c
JOIN geo_countries co ON co.iso2 = c.country_iso2
WHERE lower(c.slug) = 'chennai' AND trim(c.country_iso2) = 'IN'
LIMIT 1
ON CONFLICT (id) DO NOTHING;

INSERT INTO imported_hiring_posts (
  id, tenant_id, created_by_user_id, intake_channel, visibility, moderation_status, listing_status,
  title, department, company_name, skills, raw_location_text, country_iso2, city_id, area_text,
  currency, work_mode, exp_min_years, exp_max_years, salary_min, salary_max, salary_period,
  application_email, application_domain, domain_classification, summary_text, expires_at
)
SELECT
  '11111111-2222-4333-8444-555555550003'::uuid,
  NULL, NULL, 'recruiter_public_intake', 'community_shared', 'approved', 'active',
  'Data & Analytics Engineer', 'Data & AI', 'Deccan FinTech',
  '["Python","SQL","dbt","Airflow","PostgreSQL"]'::jsonb,
  'Hyderabad, India', trim(c.country_iso2), c.id, 'HITEC City',
  trim(co.currency), 'onsite', 2.0, 4.0, NULL, NULL, 'unknown',
  'talent@deccanfintech.in', 'deccanfintech.in', 'corporate_mx_ok',
  'Build clean financial data models, real-time reconciliation pipelines, and executive reporting dashboards.',
  NOW() + INTERVAL '30 days'
FROM geo_cities c
JOIN geo_countries co ON co.iso2 = c.country_iso2
WHERE lower(c.slug) = 'hyderabad' AND trim(c.country_iso2) = 'IN'
LIMIT 1
ON CONFLICT (id) DO NOTHING;

INSERT INTO imported_hiring_posts (
  id, tenant_id, created_by_user_id, intake_channel, visibility, moderation_status, listing_status,
  title, department, company_name, skills, raw_location_text, country_iso2, city_id, area_text,
  currency, work_mode, exp_min_years, exp_max_years, salary_min, salary_max, salary_period,
  application_email, application_domain, domain_classification, summary_text, expires_at
)
SELECT
  '11111111-2222-4333-8444-555555550004'::uuid,
  NULL, NULL, 'recruiter_public_intake', 'community_shared', 'approved', 'active',
  'Staff Backend Engineer (Go & Distributed Systems)', 'Engineering', 'NorthStar Payments',
  '["Go","PostgreSQL","Redis","gRPC","Kubernetes"]'::jsonb,
  'Toronto, Canada', trim(c.country_iso2), c.id, 'Downtown',
  trim(co.currency), 'remote', 5.0, 9.0, 155000, 185000, 'annual',
  'jobs@northstarpayments.ca', 'northstarpayments.ca', 'corporate_mx_ok',
  'Architect low-latency payment clearing services and multi-region ledger infrastructure across North America.',
  NOW() + INTERVAL '60 days'
FROM geo_cities c
JOIN geo_countries co ON co.iso2 = c.country_iso2
WHERE lower(c.slug) = 'toronto' AND trim(c.country_iso2) = 'CA'
LIMIT 1
ON CONFLICT (id) DO NOTHING;
