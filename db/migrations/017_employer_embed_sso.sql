-- ============================================================================
-- Migration 017: Per-Employer Careers Access Mode, Embed Origin Allowlist,
--                Public Embed API Key & Corporate SSO Policy
-- ============================================================================

ALTER TABLE employers
  ADD COLUMN IF NOT EXISTS careers_access_mode TEXT NOT NULL DEFAULT 'PUBLIC_BROWSE_LOGIN_APPLY'
    CHECK (careers_access_mode IN ('PUBLIC_BROWSE_LOGIN_APPLY', 'LOGIN_REQUIRED')),
  ADD COLUMN IF NOT EXISTS allowed_embed_origins TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS embed_api_key TEXT,
  ADD COLUMN IF NOT EXISTS sso_mode TEXT NOT NULL DEFAULT 'OPTIONAL'
    CHECK (sso_mode IN ('OPTIONAL', 'CORPORATE_SSO_ONLY'));

UPDATE employers
SET embed_api_key = 'js_pub_' || encode(gen_random_bytes(12), 'hex')
WHERE embed_api_key IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_employers_embed_api_key
  ON employers (embed_api_key)
  WHERE embed_api_key IS NOT NULL;
