-- ============================================================================
-- Migration 009: Automated Direct Career Boards Sync Status (`sync_status`)
-- ============================================================================
-- Additive & safe: tracks 4-hour ATS board sync & 24-hour daily priority
-- refresh timestamps and counts (`scanned`, `added`, `updated`, `skipped`).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.sync_status (
  key TEXT PRIMARY KEY,
  last_synced_at TIMESTAMPTZ,
  next_sync_at TIMESTAMPTZ,
  cron_pattern TEXT NOT NULL DEFAULT '0 */4 * * *',
  last_sync_stats JSONB NOT NULL DEFAULT '{"scanned":0,"added":0,"updated":0,"skipped":0}'::jsonb,
  new_roles_today INT NOT NULL DEFAULT 0,
  today_date TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
