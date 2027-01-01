/**
 * Postgres storage for email login codes and send-rate rows.
 * Tests inject a memory store. Production never writes these rows to Blob.
 */
import { newId } from './staffStore.js'
import { shadowQuery } from './shadowDb.js'

function iso(value) {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(value)
}

function mapCode(row) {
  if (!row) return null
  return {
    id: row.id,
    email: row.email,
    userId: row.user_id || row.userId || null,
    codeHash: row.code_hash || row.codeHash,
    expiresAt: iso(row.expires_at || row.expiresAt),
    consumedAt: iso(row.consumed_at || row.consumedAt),
    attempts: Number(row.attempts || 0),
    locked: row.locked === true || row.locked === 1 || row.locked === 't',
    createdAt: iso(row.created_at || row.createdAt),
  }
}

export function postgresEmailLoginStore() {
  return {
    kind: 'postgres',
    async latestCode(email) {
      const rows = await shadowQuery(
        `SELECT id, email, user_id, code_hash, expires_at, consumed_at, attempts, locked, created_at
         FROM email_login_codes
         WHERE email = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [email],
      )
      return mapCode(rows?.[0])
    },
    async consumeOpenCodes(email, at = new Date().toISOString()) {
      await shadowQuery(
        `UPDATE email_login_codes
         SET consumed_at = COALESCE(consumed_at, $2::timestamptz)
         WHERE email = $1 AND consumed_at IS NULL`,
        [email, at],
      )
    },
    async insertCode(row) {
      await shadowQuery(
        `INSERT INTO email_login_codes
           (id, email, user_id, code_hash, expires_at, consumed_at, attempts, locked, created_at)
         VALUES ($1,$2,$3,$4,$5::timestamptz,NULL,0,false,$6::timestamptz)`,
        [row.id, row.email, row.userId || null, row.codeHash, row.expiresAt, row.createdAt],
      )
    },
    async recordFailedAttempt(id, attempts, locked) {
      await shadowQuery(
        `UPDATE email_login_codes SET attempts = $2, locked = $3 WHERE id = $1`,
        [id, attempts, locked === true],
      )
    },
    async consumeCode(id, at = new Date().toISOString()) {
      const rows = await shadowQuery(
        `UPDATE email_login_codes
         SET consumed_at = $2::timestamptz
         WHERE id = $1 AND consumed_at IS NULL AND locked = false
         RETURNING id`,
        [id, at],
      )
      return Boolean(rows?.[0])
    },
    async countRequests(column, value, sinceIso) {
      const field = column === 'ip' ? 'ip' : 'email'
      const rows = await shadowQuery(
        `SELECT COUNT(*)::int AS n FROM email_login_requests WHERE ${field} = $1 AND created_at >= $2::timestamptz`,
        [value, sinceIso],
      )
      return Number(rows?.[0]?.n || 0)
    },
    async insertRequest({ email, ip, createdAt }) {
      await shadowQuery(
        `INSERT INTO email_login_requests (id, email, ip, created_at) VALUES ($1,$2,$3,$4::timestamptz)`,
        [newId('elr'), email, ip, createdAt],
      )
    },
  }
}

export function memoryEmailLoginStore() {
  const codes = []
  const requests = []
  return {
    kind: 'memory',
    codes,
    requests,
    async latestCode(email) {
      const rows = codes.filter((row) => row.email === email)
      return rows.length ? { ...rows[rows.length - 1] } : null
    },
    async consumeOpenCodes(email, at = new Date().toISOString()) {
      for (const row of codes) {
        if (row.email === email && !row.consumedAt) row.consumedAt = at
      }
    },
    async insertCode(row) {
      codes.push({
        ...row,
        consumedAt: null,
        attempts: 0,
        locked: false,
      })
    },
    async recordFailedAttempt(id, attempts, locked) {
      const row = codes.find((item) => item.id === id)
      if (!row) return
      row.attempts = attempts
      row.locked = locked === true
    },
    async consumeCode(id, at = new Date().toISOString()) {
      const row = codes.find((item) => item.id === id)
      if (!row || row.consumedAt || row.locked) return false
      row.consumedAt = at
      return true
    },
    async countRequests(column, value, sinceIso) {
      const since = Date.parse(sinceIso)
      return requests.filter((row) => row[column] === value && Date.parse(row.createdAt) >= since).length
    },
    async insertRequest(row) {
      requests.push({ ...row })
    },
  }
}

let activeStore = null

export function setEmailLoginStoreForTests(store) {
  activeStore = store || null
}

export function getEmailLoginStore() {
  if (activeStore) return activeStore
  return postgresEmailLoginStore()
}
