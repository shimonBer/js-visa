/**
 * Apply additive SQL migrations. Safe to run more than once.
 */
import { PHASE1_MIGRATION_ID, PHASE1_MIGRATION_SQL } from './phase1MigrationSql.js'
import { PHASE2_MIGRATION_ID, PHASE2_MIGRATION_SQL } from './phase2MigrationSql.js'
import { PHASE3_MIGRATION_ID, PHASE3_MIGRATION_SQL } from './phase3MigrationSql.js'
import { PHASE4_MIGRATION_ID, PHASE4_MIGRATION_SQL } from './phase4MigrationSql.js'
import { PHASE5_MIGRATION_ID, PHASE5_MIGRATION_SQL } from './phase5MigrationSql.js'
import { PHASE6_MIGRATION_ID, PHASE6_MIGRATION_SQL } from './phase6MigrationSql.js'
import { neonDatabaseUrlUnpooled, safeShadowMessage } from './shadowDb.js'

const MIGRATIONS = [
  { id: PHASE1_MIGRATION_ID, sql: PHASE1_MIGRATION_SQL },
  { id: PHASE2_MIGRATION_ID, sql: PHASE2_MIGRATION_SQL },
  { id: PHASE3_MIGRATION_ID, sql: PHASE3_MIGRATION_SQL },
  { id: PHASE4_MIGRATION_ID, sql: PHASE4_MIGRATION_SQL },
  { id: PHASE5_MIGRATION_ID, sql: PHASE5_MIGRATION_SQL },
  { id: PHASE6_MIGRATION_ID, sql: PHASE6_MIGRATION_SQL },
]

function statementsOf(sql) {
  return String(sql || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
}

async function clientForMigrations() {
  const url = neonDatabaseUrlUnpooled()
  if (!url) {
    const err = new Error('NEON_DATABASE_URL_UNPOOLED is not set')
    err.code = 'NEON_DISABLED'
    throw err
  }
  const { neon } = await import('@neondatabase/serverless')
  return neon(url)
}

export async function applyMigrations() {
  const sql = await clientForMigrations()
  await sql.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `)
  const appliedRows = await sql.query(`SELECT id FROM schema_migrations`)
  const applied = new Set((appliedRows || []).map((row) => row.id))
  const ran = []
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue
    for (const statement of statementsOf(migration.sql)) {
      await sql.query(statement)
    }
    await sql.query(`INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [migration.id])
    ran.push(migration.id)
  }
  const tables = await sql.query(`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public'
    ORDER BY tablename
  `)
  return {
    ok: true,
    appliedNow: ran,
    alreadyApplied: [...applied],
    tables: (tables || []).map((row) => row.tablename),
  }
}

export async function applyMigrationsSafe() {
  try {
    return await applyMigrations()
  } catch (err) {
    return { ok: false, error: safeShadowMessage(err) }
  }
}
