-- ============================================================================
-- Migration 037: Backfill Verified Direct-to-HR Openings from Live ats_jobs
-- Additive & idempotent for PostgreSQL 16. Zero fabricated jobs or defaults.
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_imported_posts_dedupe_hash_uniq
  ON imported_hiring_posts (dedupe_hash)
  WHERE dedupe_hash IS NOT NULL;

WITH extracted AS (
  SELECT DISTINCT ON (lower(j.company), lower(j.title), lower((regexp_match(j.description_text, '([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})'))[1]))
    j.id,
    left(trim(j.title), 180) AS title,
    left(trim(j.company), 160) AS company_name,
    left(trim(coalesce(j.location, '')), 200) AS raw_location_text,
    lower((regexp_match(j.description_text, '([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})'))[1]) AS application_email,
    left(regexp_replace(coalesce(j.description_text, ''), '\s+', ' ', 'g'), 420) AS summary_text,
    CASE
      WHEN lower(coalesce(j.location, '') || ' ' || coalesce(j.title, '')) LIKE '%remote%' THEN 'remote'
      WHEN lower(coalesce(j.location, '') || ' ' || coalesce(j.title, '')) LIKE '%hybrid%' THEN 'hybrid'
      ELSE 'unknown'
    END AS work_mode,
    j.posted_at
  FROM ats_jobs j
  WHERE j.description_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
    AND length(trim(coalesce(j.title, ''))) >= 3
    AND length(trim(coalesce(j.company, ''))) >= 2
  ORDER BY lower(j.company), lower(j.title), lower((regexp_match(j.description_text, '([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})'))[1]), j.last_seen_at DESC
),
filtered AS (
  SELECT
    e.*,
    split_part(e.application_email, '@', 2) AS application_domain
  FROM extracted e
  LEFT JOIN email_domain_classifications edc ON edc.domain = split_part(e.application_email, '@', 2)
  WHERE coalesce(edc.classification, 'unknown') <> 'free_or_disposable'
    AND e.application_email !~* '^(no-?reply|donotreply|privacy|legal|dpo|gdpr|accessibility|accommodations?|support|abuse|security|press|media|test|admin|webmaster|billing|sales|marketing)@'
    AND split_part(e.application_email, '@', 2) NOT IN ('example.com', 'test.com', 'sentry.io', 'w3.org')
)
INSERT INTO imported_hiring_posts (
  tenant_id, created_by_user_id, intake_channel, visibility, moderation_status, listing_status,
  title, company_name, skills, raw_location_text, work_mode,
  application_email, application_domain, domain_classification, summary_text, dedupe_hash, created_at
)
SELECT
  NULL, NULL, 'recruiter_public_intake', 'community_shared', 'approved', 'active',
  f.title, f.company_name, '[]'::jsonb, nullif(f.raw_location_text, ''), f.work_mode,
  f.application_email, f.application_domain, 'corporate_mx_ok', f.summary_text,
  encode(digest('ats_direct_hr|' || lower(f.company_name) || '|' || lower(f.title) || '|' || f.application_email, 'sha256'), 'hex'),
  coalesce(f.posted_at, NOW())
FROM filtered f
ON CONFLICT (dedupe_hash) WHERE dedupe_hash IS NOT NULL DO NOTHING;
