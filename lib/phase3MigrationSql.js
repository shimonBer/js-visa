/** Bundled copy of db/migrations/003_phase2_contract.sql */
export const PHASE3_MIGRATION_ID = '003_phase2_contract'

export const PHASE3_MIGRATION_SQL = `
ALTER TABLE operation_events ADD COLUMN IF NOT EXISTS stale BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE operation_events ADD COLUMN IF NOT EXISTS stale_reason TEXT;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS status_token_kind TEXT;
`
