import { applyMigrationsSafe } from '../lib/migrate.js'

const result = await applyMigrationsSafe()
if (!result.ok) {
  console.error('[jvisa-migrate] failed', result.error)
  process.exit(1)
}
console.log('[jvisa-migrate]', {
  appliedNow: result.appliedNow,
  alreadyApplied: result.alreadyApplied,
  tables: result.tables,
})
