/** Bundled copy of db/migrations/006_email_login.sql */
export const PHASE6_MIGRATION_ID = '006_email_login'

export const PHASE6_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS email_login_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  user_id TEXT,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  locked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_login_codes_email_created_idx
  ON email_login_codes (email, created_at DESC);

CREATE TABLE IF NOT EXISTS email_login_requests (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  ip TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_login_requests_email_created_idx
  ON email_login_requests (email, created_at);

CREATE INDEX IF NOT EXISTS email_login_requests_ip_created_idx
  ON email_login_requests (ip, created_at);
`
