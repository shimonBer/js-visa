-- Phase 2B. Additive. Status contract metadata.

ALTER TABLE operation_events ADD COLUMN IF NOT EXISTS stale BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE operation_events ADD COLUMN IF NOT EXISTS stale_reason TEXT;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS status_token_kind TEXT;
