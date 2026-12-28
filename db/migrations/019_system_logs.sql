-- ============================================================================
-- Migration 019: Unified Backend & Frontend System Logs (`system_logs`)
-- ============================================================================

CREATE TABLE IF NOT EXISTS system_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL CHECK (source IN ('BACKEND_API', 'FRONTEND_CONSOLE', 'FRONTEND_WEBSITE')),
  level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR')),
  method TEXT,
  path TEXT,
  status_code INTEGER,
  latency_ms INTEGER,
  user_role TEXT,
  message TEXT NOT NULL,
  stack TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_logs_created ON system_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_source_level ON system_logs (source, level, created_at DESC);
