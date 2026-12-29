/**
 * Postgres copies of staff users, sessions, and permissions.
 * Dual-write never fails the Blob write. Reads from Postgres happen only
 * when authFromDb is on, and a DB failure fails closed.
 */
import { loadPermissions, normalizePermissions } from './permissions.js'
import { getStaffStore } from './staffStore.js'
import { safeShadowMessage, shadowQuery } from './shadowDb.js'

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
    for (const user of state?.users || []) {
      await shadowQuery(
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
      )
    }
    for (const session of state?.sessions || []) {
      await shadowQuery(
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
      )
    }
    await shadowQuery(
      `INSERT INTO auth_meta (id, value, updated_at)
       VALUES ('migration', $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(state?.migration || { sharedLoginEnabled: true })],
    )
    const edgePolicy = await readEdgePermissionsPolicy()
    if (edgePolicy) {
      await shadowQuery(
        `INSERT INTO permissions (id, policy, revision, updated_at)
         VALUES ('jvisaPermissions', $1::jsonb, $2, now())
         ON CONFLICT (id) DO UPDATE SET policy = EXCLUDED.policy, revision = EXCLUDED.revision, updated_at = now()`,
        [JSON.stringify(edgePolicy), edgePolicy.revision],
      )
    }
  } catch (err) {
    console.warn('[jvisa-auth] dual-write failed', safeShadowMessage(err))
  }
}

/** Record a login session only while the account is still active. */
export async function recordDbLogin(user, session) {
  const rows = await shadowQuery(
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
  )
  if (!rows?.[0]) return false
  await shadowQuery(
    `UPDATE staff_users SET last_login_at = now(), updated_at = now()
     WHERE user_id = $1 AND status = 'active'`,
    [user.id],
  )
  return true
}

export async function readDbUser(userId) {
  const rows = await shadowQuery(`SELECT * FROM staff_users WHERE user_id = $1`, [userId])
  const row = rows?.[0]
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
  const value = rows?.[0]?.value
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  return { sharedLoginEnabled: parsed?.sharedLoginEnabled !== false }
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
