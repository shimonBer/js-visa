/** Bundled copy of db/migrations/002_phase2_tables.sql so the runner works on Vercel. */
export const PHASE2_MIGRATION_ID = '002_phase2_tables'

export const PHASE2_MIGRATION_SQL = `
-- Phase 2A. Additive and idempotent. No drops.
-- Remaining design tables. S3/Blob stays the source of truth.

ALTER TABLE applications ADD COLUMN IF NOT EXISTS current_revision_no INTEGER;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS group_id TEXT;

CREATE TABLE IF NOT EXISTS staff_users (
  user_id TEXT PRIMARY KEY,
  email TEXT,
  login TEXT,
  name TEXT,
  role TEXT,
  status TEXT,
  shared BOOLEAN NOT NULL DEFAULT false,
  password_hash TEXT,
  activated_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  shared BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS application_revisions (
  revision_id UUID PRIMARY KEY,
  form_id TEXT NOT NULL,
  revision_no INTEGER NOT NULL,
  answers JSONB NOT NULL,
  payload_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (form_id, revision_no)
);

CREATE INDEX IF NOT EXISTS application_revisions_form_hash_idx
  ON application_revisions (form_id, payload_sha256);

CREATE TABLE IF NOT EXISTS traveler_groups (
  group_id TEXT PRIMARY KEY,
  parent_form_id TEXT,
  monday_item_id TEXT,
  group_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS monday_links (
  link_id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL DEFAULT '',
  item_id TEXT NOT NULL,
  link_kind TEXT NOT NULL,
  form_id TEXT,
  group_id TEXT,
  item_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (board_id, item_id, link_kind)
);

CREATE TABLE IF NOT EXISTS inbox_events (
  event_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  board_id TEXT,
  item_id TEXT,
  event_kind TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  result TEXT
);

CREATE TABLE IF NOT EXISTS document_versions (
  version_id UUID PRIMARY KEY,
  form_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  file_name TEXT,
  content_type TEXT,
  size_bytes INTEGER,
  content_sha256 TEXT,
  state TEXT NOT NULL DEFAULT 'verified',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_versions_form_id_idx ON document_versions (form_id);

CREATE TABLE IF NOT EXISTS upload_intents (
  intent_id UUID PRIMARY KEY,
  form_id TEXT NOT NULL,
  object_key TEXT,
  file_name TEXT,
  state TEXT NOT NULL DEFAULT 'completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS operation_attempts (
  attempt_id UUID PRIMARY KEY,
  operation_id UUID NOT NULL,
  attempt_no INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'enqueued',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  UNIQUE (operation_id, attempt_no)
);

CREATE TABLE IF NOT EXISTS outbox (
  outbox_id UUID PRIMARY KEY,
  operation_id UUID,
  kind TEXT NOT NULL,
  form_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS submissions (
  submission_id UUID PRIMARY KEY,
  form_id TEXT NOT NULL,
  cycle_no INTEGER NOT NULL,
  revision_no INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  UNIQUE (form_id, cycle_no)
);

CREATE TABLE IF NOT EXISTS applicant_links (
  link_id UUID PRIMARY KEY,
  form_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL DEFAULT 'guest_fill',
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS applicant_links_form_id_idx ON applicant_links (form_id);

`
