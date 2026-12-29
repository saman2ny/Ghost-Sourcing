-- ============================================================================
-- Migration 033: Global Hiring-Post Importer (Text / Screenshot) &
-- Direct-Email Co-Pilot
-- Additive & idempotent for PostgreSQL 16. Zero hardcoded locations or domains.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Global place aliases & trigram indexes (extends geo_countries / geo_cities)
CREATE TABLE IF NOT EXISTS geo_place_aliases (
  id BIGSERIAL PRIMARY KEY,
  city_id BIGINT REFERENCES geo_cities(id) ON DELETE CASCADE,
  country_iso2 CHAR(2) NOT NULL REFERENCES geo_countries(iso2),
  alias_text TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  lang_code TEXT,
  source TEXT NOT NULL,                  -- 'geonames_alt_v2' | 'dr5hn_native' | 'wikidata' | 'admin'
  is_preferred BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (city_id, normalized_alias, source)
);

CREATE INDEX IF NOT EXISTS idx_geo_aliases_norm
  ON geo_place_aliases (normalized_alias);
CREATE INDEX IF NOT EXISTS idx_geo_aliases_trgm
  ON geo_place_aliases USING gin (normalized_alias gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_geo_cities_name_trgm
  ON geo_cities USING gin (lower(name) gin_trgm_ops);

-- 2. Data-driven email domain classifications (populated from open datasets + live MX)
CREATE TABLE IF NOT EXISTS email_domain_classifications (
  domain TEXT PRIMARY KEY,
  classification TEXT NOT NULL CHECK (classification IN (
    'free_or_disposable', 'corporate_mx_ok', 'invalid_or_no_mx', 'unknown'
  )),
  mx_checked_at TIMESTAMPTZ,
  list_source TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Imported hiring posts (data-minimized: job-relevant fields only, no poster photos/bios)
--    Location fields remain NULL when missing or ambiguous (zero country defaults).
CREATE TABLE IF NOT EXISTS imported_hiring_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID,                        -- NULL only for unreviewed public recruiter intake
  created_by_user_id UUID,
  intake_channel TEXT NOT NULL CHECK (intake_channel IN ('paste_text', 'screenshot_ocr', 'recruiter_public_intake')),
  visibility TEXT NOT NULL DEFAULT 'private_tenant' CHECK (visibility IN ('private_tenant', 'community_shared')),
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('pending_review', 'approved', 'rejected', 'removed_takedown')),
  title TEXT NOT NULL,
  company_name TEXT,
  skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_location_text TEXT,
  country_iso2 CHAR(2) REFERENCES geo_countries(iso2),
  city_id BIGINT REFERENCES geo_cities(id),
  area_text TEXT,
  currency CHAR(3),
  work_mode TEXT CHECK (work_mode IN ('onsite', 'hybrid', 'remote', 'unknown')),
  exp_min_years NUMERIC(4,1),
  exp_max_years NUMERIC(4,1),
  salary_min NUMERIC(14,2),
  salary_max NUMERIC(14,2),
  salary_period TEXT CHECK (salary_period IN ('annual', 'monthly', 'hourly', 'unknown')),
  application_email TEXT,
  application_domain TEXT,
  domain_classification TEXT NOT NULL DEFAULT 'unknown' CHECK (domain_classification IN (
    'free_or_disposable', 'corporate_mx_ok', 'invalid_or_no_mx', 'unknown'
  )),
  summary_text TEXT,
  dedupe_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_imported_posts_tenant_time
  ON imported_hiring_posts (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_imported_posts_visibility_status
  ON imported_hiring_posts (visibility, moderation_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_imported_posts_domain
  ON imported_hiring_posts (application_domain);

-- 4. Human-in-the-loop Direct-Email Co-Pilot records (no shared-SMTP auto-blasting)
CREATE TABLE IF NOT EXISTS direct_email_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_id UUID NOT NULL,
  post_id UUID NOT NULL REFERENCES imported_hiring_posts(id) ON DELETE CASCADE,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  draft_body TEXT NOT NULL,
  tailored_resume_summary TEXT,
  status TEXT NOT NULL DEFAULT 'drafted' CHECK (status IN ('drafted', 'marked_applied')),
  marked_applied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_direct_email_apps_tenant_user
  ON direct_email_applications (tenant_id, user_id, created_at DESC);

-- 5. Public takedown / opt-out requests
CREATE TABLE IF NOT EXISTS public_takedown_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_email TEXT NOT NULL,
  target_post_id UUID REFERENCES imported_hiring_posts(id) ON DELETE SET NULL,
  target_domain_or_email TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified_removed', 'rejected')),
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_takedown_status_time
  ON public_takedown_requests (status, created_at DESC);

-- 6. Extend swipe_dispatch_queue.mode to allow 'direct_email_copilot'
ALTER TABLE swipe_dispatch_queue DROP CONSTRAINT IF EXISTS swipe_dispatch_queue_mode_check;
ALTER TABLE swipe_dispatch_queue ADD CONSTRAINT swipe_dispatch_queue_mode_check
  CHECK (mode IN ('save_only', 'review_before_send', 'auto_apply', 'super_tailor_apply', 'copilot_manual', 'direct_email_copilot'));
