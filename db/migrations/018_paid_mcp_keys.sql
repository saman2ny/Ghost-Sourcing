-- ============================================================================
-- Migration 018: Paid MCP API Keys & Per-Call Credit Metering
-- ============================================================================

CREATE TABLE IF NOT EXISTS mcp_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('INSTITUTE', 'EMPLOYER', 'PLATFORM')),
  owner_id UUID,
  label TEXT NOT NULL DEFAULT 'Primary MCP Key',
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  plan_tier TEXT NOT NULL DEFAULT 'GROWTH',
  credits_balance INTEGER NOT NULL DEFAULT 1000 CHECK (credits_balance >= 0),
  credits_used INTEGER NOT NULL DEFAULT 0 CHECK (credits_used >= 0),
  rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_owner ON mcp_api_keys (owner_type, owner_id);

CREATE TABLE IF NOT EXISTS mcp_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id UUID NOT NULL REFERENCES mcp_api_keys(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  credits_charged INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ALLOWED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mcp_usage_logs_key ON mcp_usage_logs (key_id, created_at DESC);
