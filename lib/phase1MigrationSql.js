/** Bundled copy of db/migrations/001_phase1_shadow.sql so the runner works on Vercel. */
export const PHASE1_MIGRATION_ID = '001_phase1_shadow'

export const PHASE1_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applications (
  form_id TEXT PRIMARY KEY,
  pathname TEXT NOT NULL,
  display_name TEXT,
  parent_id TEXT,
  monday_item_id TEXT,
  is_complete BOOLEAN,
  missing_count INTEGER,
  has_translation BOOLEAN,
  fill_status TEXT,
  i94_status TEXT,
  signup_status TEXT,
  payment_status TEXT,
  payload_sha256 TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  shadow_written_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS applications_pathname_idx ON applications (pathname);
CREATE INDEX IF NOT EXISTS applications_updated_at_idx ON applications (updated_at);

CREATE TABLE IF NOT EXISTS documents (
  object_key TEXT PRIMARY KEY,
  form_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT,
  size_bytes INTEGER,
  bucket TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS documents_form_id_idx ON documents (form_id);

CREATE TABLE IF NOT EXISTS operations (
  operation_id UUID PRIMARY KEY,
  kind TEXT NOT NULL,
  form_id TEXT NOT NULL,
  applicant_name TEXT,
  status TEXT NOT NULL DEFAULT 'enqueued',
  attempt INTEGER NOT NULL DEFAULT 1,
  enqueued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS operations_form_kind_idx ON operations (form_id, kind, enqueued_at DESC);

CREATE TABLE IF NOT EXISTS operation_events (
  id BIGSERIAL PRIMARY KEY,
  operation_id UUID,
  form_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS operation_events_form_kind_idx ON operation_events (form_id, kind, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  form_id TEXT,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reconciliation_reports (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  report JSONB NOT NULL
);
`
