/**
 * Neon access for shadow writes. Imported only after a kill switch is on.
 * Uses NEON_DATABASE_URL (pooled). Never logs the connection string.
 */

const SHADOW_TIMEOUT_MS = 1500

let sqlClient = null
let connectCount = 0
let queryImpl = null

export function shadowDbConnectCountForTests() {
  return connectCount
}

export function resetShadowDbForTests() {
  sqlClient = null
  connectCount = 0
  queryImpl = null
}

/** @param {null | ((query: string, params?: unknown[]) => Promise<unknown>)} impl */
export function setShadowDbQueryForTests(impl) {
  queryImpl = typeof impl === 'function' ? impl : null
}

export function neonDatabaseUrl() {
  return String(process.env.NEON_DATABASE_URL || process.env.NEON_POSTGRES_URL || '').trim()
}

export function neonDatabaseUrlUnpooled() {
  return String(
    process.env.NEON_DATABASE_URL_UNPOOLED
    || process.env.NEON_POSTGRES_URL_NON_POOLING
    || neonDatabaseUrl(),
  ).trim()
}

async function getSql() {
  if (queryImpl) return null
  const url = neonDatabaseUrl()
  if (!url) {
    const err = new Error('NEON_DATABASE_URL is not set')
    err.code = 'NEON_DISABLED'
    throw err
  }
  if (!sqlClient) {
    const { neon } = await import('@neondatabase/serverless')
    sqlClient = neon(url)
    connectCount += 1
  }
  return sqlClient
}

/**
 * @param {string} query
 * @param {unknown[]} [params]
 */
export async function shadowQuery(query, params = []) {
  if (queryImpl) return queryImpl(query, params)
  const sql = await getSql()
  return sql.query(query, params)
}

/**
 * Run several statements in one Neon HTTP transaction.
 * Tests that stub shadowQuery still see each statement.
 * @param {Array<[string, unknown[]?]>} statements
 */
export async function shadowTransaction(statements) {
  if (queryImpl) {
    const results = []
    for (const [query, params] of statements) results.push(await queryImpl(query, params || []))
    return results
  }
  const sql = await getSql()
  return sql.transaction(statements.map(([query, params]) => sql.query(query, params || [])))
}

export async function withShadowTimeout(work, timeoutMs = SHADOW_TIMEOUT_MS) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error('shadow timeout')
          err.code = 'SHADOW_TIMEOUT'
          reject(err)
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function safeShadowMessage(err) {
  const raw = String(err?.message || err || 'shadow failed')
  return raw
    .replace(/postgres(ql)?:\/\/[^\s]+/gi, '[redacted-db-url]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 300)
}

export async function writeAuditEvent({ kind, formId = null, message }) {
  try {
    await shadowQuery(
      `INSERT INTO audit_events (kind, form_id, message) VALUES ($1, $2, $3)`,
      [String(kind || 'shadow').slice(0, 80), formId ? String(formId).slice(0, 120) : null, String(message || '').slice(0, 300)],
    )
  } catch (err) {
    console.warn('[jvisa-shadow] audit write failed', safeShadowMessage(err))
  }
}
