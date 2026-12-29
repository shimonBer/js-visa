-- Step 1 of the read switchover. Additive and idempotent.
-- One row per stored form path, so duplicate copies stay visible on the list.

CREATE TABLE IF NOT EXISTS application_read_rows (
  pathname TEXT PRIMARY KEY,
  form_id TEXT,
  in_list BOOLEAN NOT NULL DEFAULT false,
  display_name TEXT,
  uploaded_at TIMESTAMPTZ,
  size_bytes INTEGER,
  status_row JSONB,
  deleted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS application_read_rows_list_idx
  ON application_read_rows (updated_at DESC)
  WHERE in_list = true AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS application_read_rows_form_id_idx
  ON application_read_rows (form_id);
