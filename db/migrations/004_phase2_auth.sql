-- Phase 2C. Additive auth tables and columns.

ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS password_algo TEXT;

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  policy JSONB NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_meta (
  id TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
