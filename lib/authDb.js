/**
 * Postgres copies of staff users, sessions, and permissions.
 * Dual-write never fails the Blob write. Reads from Postgres happen only
 * when authFromDb is on, and a DB failure fails closed.
 */
import { loadPermissions, normalizePermissions } from './permissions.js'
import { getStaffStore } from './staffStore.js'
import { safeShadowMessage, shadowQuery, shadowTransaction } from './shadowDb.js'

let authReader = defaultAuthReader
let authCache = { at: 0, value: null }

async function defaultAuthReader() {
  if (!process.env.EDGE_CONFIG) return false
  const { get } = await import('@vercel/edge-config')
  const raw = await get('authFromDb')
  return raw === true || raw === 'true'
}

export function setAuthFromDbReaderForTests(reader) {
  authReader = typeof reader === 'function' ? reader : defaultAuthReader
  authCache = { at: 0, value: null }
}

export async function isAuthFromDbOn() {
  const now = Date.now()
  if (authCache.value != null && now - authCache.at < 15_000) return authCache.value
  try {
    const on = (await authReader()) === true
    authCache = { at: now, value: on }
    return on
  } catch (err) {
    console.warn('[jvisa-auth] authFromDb unread', err?.message || err)
    authCache = { at: now, value: false }
    return false
  }
}

async function readEdgePermissionsPolicy() {
  try {
    const { get } = await import('@vercel/edge-config')
    const parsed = normalizePermissions(await get('jvisaPermissions'))
    return parsed.ok ? parsed.policy : null
  } catch {
    return null
  }
}

function msToIso(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return null
  return new Date(n).toISOString()
}

export async function dualWriteStaffState(state) {
  try {
    const statements = []
    for (const user of state?.users || []) {
      statements.push([
        `INSERT INTO staff_users (
           user_id, email, login, name, role, status, shared, password_hash, password_algo,
           activated_at, last_login_at, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
         ON CONFLICT (user_id) DO UPDATE SET
           email = EXCLUDED.email,
           login = EXCLUDED.login,
           name = EXCLUDED.name,
           role = EXCLUDED.role,
           status = EXCLUDED.status,
           shared = EXCLUDED.shared,
           password_hash = COALESCE(EXCLUDED.password_hash, staff_users.password_hash),
           password_algo = COALESCE(EXCLUDED.password_algo, staff_users.password_algo),
           activated_at = EXCLUDED.activated_at,
           last_login_at = EXCLUDED.last_login_at,
           updated_at = now()`,
        [
          user.id,
          user.email || null,
          user.login || null,
          user.name || null,
          user.role || null,
          user.status || null,
          user.shared === true,
          user.passwordHash || null,
          user.passwordAlgo || null,
          user.activatedAt || null,
          user.lastLoginAt || null,
          user.createdAt || null,
        ],
      ])
    }
    for (const session of state?.sessions || []) {
      statements.push([
        `INSERT INTO sessions (session_id, user_id, shared, created_at, expires_at, revoked_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (session_id) DO UPDATE SET
           revoked_at = COALESCE(sessions.revoked_at, EXCLUDED.revoked_at),
           expires_at = EXCLUDED.expires_at`,
        [
          session.id,
          session.userId,
          session.shared === true,
          msToIso(session.createdAt),
          msToIso(session.expiresAt),
          session.revokedAt ? msToIso(session.revokedAt) : null,
        ],
      ])
    }
    statements.push([
      `INSERT INTO auth_meta (id, value, updated_at)
       VALUES ('migration', $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(state?.migration || { sharedLoginEnabled: true })],
    ])
    const edgePolicy = await readEdgePermissionsPolicy()
    if (edgePolicy) {
      statements.push([
        `INSERT INTO permissions (id, policy, revision, updated_at)
         VALUES ('jvisaPermissions', $1::jsonb, $2, now())
         ON CONFLICT (id) DO UPDATE SET policy = EXCLUDED.policy, revision = EXCLUDED.revision, updated_at = now()`,
        [JSON.stringify(edgePolicy), edgePolicy.revision],
      ])
    }
    if (statements.length) await shadowTransaction(statements)
  } catch (err) {
    console.warn('[jvisa-auth] dual-write failed', safeShadowMessage(err))
  }
}

/** Record a login session only while the account is still active. */
export async function recordDbLogin(user, session) {
  const [rows] = await shadowTransaction([
    [
      `INSERT INTO sessions (session_id, user_id, shared, created_at, expires_at, revoked_at)
       SELECT $1, user_id, $3, $4, $5, NULL
       FROM staff_users
       WHERE user_id = $2 AND status = 'active'
       RETURNING session_id`,
      [
        session.id,
        user.id,
        session.shared === true,
        msToIso(session.createdAt),
        msToIso(session.expiresAt),
      ],
    ],
    [
      `UPDATE staff_users SET last_login_at = now(), updated_at = now()
       WHERE user_id = $1 AND status = 'active'`,
      [user.id],
    ],
  ])
  return Boolean(rows?.[0])
}

export async function revokeDbSession(sessionId) {
  await shadowQuery(
    `UPDATE sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE session_id = $1`,
    [sessionId],
  )
}

function mapDbUser(row) {
  if (!row) return null
  return {
    id: row.user_id,
    email: row.email || '',
    login: row.login || '',
    name: row.name || '',
    role: row.role,
    status: row.status,
    shared: row.shared === true,
    passwordHash: row.password_hash || '',
    passwordAlgo: row.password_algo || '',
  }
}

function migrationFrom(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  return { sharedLoginEnabled: parsed?.sharedLoginEnabled !== false }
}

export async function readDbUser(userId) {
  const rows = await shadowQuery(`SELECT * FROM staff_users WHERE user_id = $1`, [userId])
  return mapDbUser(rows?.[0])
}

export async function readDbLoginUser(identifier) {
  const wanted = String(identifier || '').trim()
  const rows = await shadowQuery(
    `SELECT u.*, m.value AS migration
     FROM staff_users u
     LEFT JOIN auth_meta m ON m.id = 'migration'
     WHERE (u.shared = false AND lower(u.email) = lower($1))
        OR (u.shared = true AND u.login = $1)
     LIMIT 1`,
    [wanted],
  )
  const row = rows?.[0]
  if (!row) return null
  return { user: mapDbUser(row), migration: migrationFrom(row.migration) }
}

/** One round trip for session checks: user, session, and migration flag. */
export async function readDbAuthContext(userId, sessionId) {
  const rows = await shadowQuery(
    `SELECT
       u.user_id, u.email, u.login, u.name, u.role, u.status, u.shared,
       u.password_hash, u.password_algo,
       s.session_id, s.user_id AS session_user_id, s.revoked_at, s.expires_at,
       m.value AS migration
     FROM staff_users u
     LEFT JOIN sessions s ON s.session_id = $2
     LEFT JOIN auth_meta m ON m.id = 'migration'
     WHERE u.user_id = $1`,
    [userId, sessionId || ''],
  )
  const row = rows?.[0]
  if (!row) return null
  const sessionLive = Boolean(
    row.session_id
    && !row.revoked_at
    && !(row.expires_at && new Date(row.expires_at).getTime() <= Date.now()),
  )
  return {
    user: mapDbUser(row),
    session: sessionLive ? { id: row.session_id, userId: row.session_user_id } : null,
    migration: migrationFrom(row.migration),
  }
}

export async function readDbSession(sessionId) {
  const rows = await shadowQuery(
    `SELECT session_id, user_id, revoked_at, expires_at FROM sessions WHERE session_id = $1`,
    [sessionId],
  )
  const row = rows?.[0]
  if (!row || row.revoked_at) return null
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null
  return { id: row.session_id, userId: row.user_id }
}

export async function readDbPermissions() {
  const rows = await shadowQuery(`SELECT policy FROM permissions WHERE id = 'jvisaPermissions'`)
  const raw = rows?.[0]?.policy
  const parsed = normalizePermissions(typeof raw === 'string' ? JSON.parse(raw) : raw)
  return parsed
}

export async function readDbMigration() {
  const rows = await shadowQuery(`SELECT value FROM auth_meta WHERE id = 'migration'`)
  return migrationFrom(rows?.[0]?.value)
}

export async function backfillAuthFromBlob() {
  const state = await getStaffStore().read()
  await dualWriteStaffState(state)
  const users = await shadowQuery(`SELECT COUNT(*)::int AS n FROM staff_users`)
  const sessions = await shadowQuery(`SELECT COUNT(*)::int AS n FROM sessions WHERE revoked_at IS NULL`)
  return {
    ok: true,
    users: Number(users?.[0]?.n || 0),
    activeSessions: Number(sessions?.[0]?.n || 0),
  }
}

export async function compareAuthStores() {
  const state = await getStaffStore().read()
  const dbUsers = await shadowQuery(`SELECT user_id, role, status, shared FROM staff_users`)
  const dbById = new Map((dbUsers || []).map((row) => [row.user_id, row]))
  const missingInDb = []
  const mismatches = []
  for (const user of state.users || []) {
    const db = dbById.get(user.id)
    if (!db) {
      missingInDb.push({ userId: user.id })
      continue
    }
    dbById.delete(user.id)
    const fields = []
    if (String(db.role || '') !== String(user.role || '')) fields.push('role')
    if (String(db.status || '') !== String(user.status || '')) fields.push('status')
    if ((db.shared === true) !== (user.shared === true)) fields.push('shared')
    if (fields.length) mismatches.push({ userId: user.id, fields })
  }
  const edge = await loadPermissions()
  const dbPerms = await readDbPermissions()
  return {
    ok: true,
    users: {
      blob: (state.users || []).length,
      db: (dbUsers || []).length,
      missingInDb,
      extraInDb: [...dbById.keys()].map((userId) => ({ userId })),
      mismatches,
    },
    permissions: {
      edgeRevision: edge.ok ? edge.policy.revision : null,
      dbRevision: dbPerms.ok ? dbPerms.policy.revision : null,
      match: edge.ok && dbPerms.ok && edge.policy.revision === dbPerms.policy.revision,
    },
  }
}
