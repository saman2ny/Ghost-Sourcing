-- ============================================================================
-- Migration 024: Phase 3 Swipe-to-Auto-Apply Dispatch Queue
-- ============================================================================

CREATE TABLE IF NOT EXISTS swipe_dispatch_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  user_id UUID NOT NULL,
  job_id TEXT NOT NULL,
  swipe_event_id UUID REFERENCES swipe_events(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('save_only', 'review_before_send', 'auto_apply', 'super_tailor_apply')),
  tailoring_requested BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL CHECK (status IN ('saved', 'awaiting_review', 'queued', 'paused_challenge', 'submitted', 'failed', 'skipped')),
  bullmq_job_id TEXT,
  screening_preview JSONB DEFAULT '{}'::jsonb,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_swipe_dispatch_user ON swipe_dispatch_queue (user_id, status, updated_at DESC);
