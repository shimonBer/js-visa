/**
 * Staff users, sessions, activation tokens, and the security log.
 * Production keeps them in private Vercel Blob. Tests inject a memory store.
 */
import crypto from 'node:crypto'
import { get, put } from '@vercel/blob'

export const STAFF_STORE_PATH = 'auth/staff.json'
export const SHARED_USER_ID = 'shared-admin2026'
export const SHARED_LOGIN = 'admin2026'

const TOKEN_TTL_MS = 30 * 60 * 1000
const SESSION_TTL_MS = 8 * 60 * 60 * 1000
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const LOGIN_MAX = 8
const LINK_WINDOW_MS = 15 * 60 * 1000
const LINK_MAX = 5

function emptyState() {
  return {
    schemaVersion: 2,
    users: [],
    sessions: [],
    tokens: [],
    audit: [],
    rateLimits: {},
    migration: { sharedLoginEnabled: true, endedAt: null, endedBy: null },
    bootstrap: { adminUserId: null, createdAt: null },
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

const staffEtags = new WeakMap()

export function rememberStaffEtag(state, etag) {
  if (state && typeof state === 'object') staffEtags.set(state, etag ?? null)
  return state
}

export function staffEtagOf(state) {
  return staffEtags.has(state) ? staffEtags.get(state) : undefined
}

export function staffConflict(message = 'staff store changed') {
  const error = new Error(message)
  error.code = 'STAFF_CONFLICT'
  return error
}

function isStaffConflict(error) {
  if (!error) return false
  if (error.code === 'STAFF_CONFLICT') return true
  const status = Number(error.statusCode || error.status || 0)
  if (status === 412 || status === 409) return true
  const name = String(error.name || '')
  if (name.includes('Precondition') || name.includes('Conflict')) return true
  // @vercel/blob throws BlobPreconditionFailedError, but Error subclasses keep name "Error".
  const message = String(error.message || '')
  return message.includes('ETag mismatch') || message.includes('Precondition failed')
}

function normalizeEtag(etag) {
  return String(etag || '').trim().replace(/^W\//, '').replace(/^"|"$/g, '')
}

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`
}

export function memoryStaffStore(seed) {
  let state = seed ? clone(seed) : emptyState()
  let currentEtag = null
  return {
    kind: 'memory',
    async read() {
      return rememberStaffEtag(clone(state), currentEtag)
    },
    async write(next) {
      const expected = staffEtagOf(next)
      if (currentEtag !== null && expected !== currentEtag) throw staffConflict()
      state = clone(next)
      currentEtag = String((Number(currentEtag) || 0) + 1)
      rememberStaffEtag(next, currentEtag)
      return rememberStaffEtag(clone(state), currentEtag)
    },
  }
}

export function blobStaffStore(token = process.env.BLOB_READ_WRITE_TOKEN, blobApi = { get, put }) {
  return {
    kind: 'blob',
    async read() {
      if (!token) return emptyState()
      try {
        // auth/staff.json is overwritten in place on login and session writes.
        // Default private reads can return the previous CDN copy for up to ~60s.
        const result = await blobApi.get(STAFF_STORE_PATH, { access: 'private', token, useCache: false })
        if (!result || result.statusCode === 404) {
          return rememberStaffEtag(emptyState(), null)
        }
        if (result.statusCode === 200 && result.stream) {
          const parsed = JSON.parse(await streamToUtf8(result.stream))
          const etag = result.blob?.etag || result.headers?.get?.('etag') || null
          if (!etag) throw new Error('Staff store read did not include an etag')
          return rememberStaffEtag(normalizeState(parsed), etag)
        }
        throw new Error(`Unexpected staff store read status: ${result.statusCode}`)
      } catch (error) {
        if (isMissingStaffBlob(error)) {
          return rememberStaffEtag(emptyState(), null)
        }
        console.warn('[staff-store] read failed:', error?.message)
        throw error
      }
    },
    async write(next, options = {}) {
      if (!token) throw new Error('Blob not configured')
      const expected = staffEtagOf(next)
      const state = normalizeState(next)
      const putOnce = async (ifMatch) => blobApi.put(STAFF_STORE_PATH, JSON.stringify(state), {
        access: 'private',
        token,
        contentType: 'application/json',
        allowOverwrite: true,
        ...(ifMatch ? { ifMatch } : {}),
      })
      try {
        let putResult
        try {
          putResult = await putOnce(expected)
        } catch (error) {
          const bare = normalizeEtag(expected)
          if (!isStaffConflict(error) || !expected || bare === expected) throw error
          // A quoted or weak ETag from get() can fail ifMatch even when the blob did not change.
          const fresh = await blobApi.get(STAFF_STORE_PATH, { access: 'private', token, useCache: false })
          const freshEtag = fresh?.blob?.etag || fresh?.headers?.get?.('etag') || ''
          if (normalizeEtag(freshEtag) !== bare) throw error
          putResult = await putOnce(bare)
        }
        const etag = putResult?.etag || null
        if (!etag) throw new Error('Staff store write did not include an etag')
        rememberStaffEtag(next, etag)
        const written = rememberStaffEtag(state, etag)
        if (options.dualWrite !== false) {
          const { dualWriteStaffState } = await import('./authDb.js')
          await dualWriteStaffState(written)
        }
        return written
      } catch (error) {
        if (isStaffConflict(error)) throw staffConflict()
        throw error
      }
    },
  }
}

function isMissingStaffBlob(error) {
  if (!error) return false
  if (error.name === 'BlobNotFoundError') return true
  if (error.statusCode === 404 || error.status === 404) return true
  return false
}

function normalizeState(value) {
  const base = emptyState()
  if (!value || typeof value !== 'object') return base
  return {
    schemaVersion: 2,
    users: Array.isArray(value.users) ? value.users : [],
    sessions: Array.isArray(value.sessions) ? value.sessions : [],
    tokens: Array.isArray(value.tokens) ? value.tokens : [],
    audit: Array.isArray(value.audit) ? value.audit.slice(-2000) : [],
    rateLimits: value.rateLimits && typeof value.rateLimits === 'object' ? value.rateLimits : {},
    migration: {
      sharedLoginEnabled: value.migration?.sharedLoginEnabled !== false,
      endedAt: value.migration?.endedAt || null,
      endedBy: value.migration?.endedBy || null,
    },
    bootstrap: {
      adminUserId: value.bootstrap?.adminUserId || null,
      createdAt: value.bootstrap?.createdAt || null,
    },
  }
}

let activeStore = null

export function setStaffStoreForTests(store) {
  activeStore = store
}

export function getStaffStore() {
  if (activeStore) return activeStore
  return blobStaffStore()
}

export function publicUser(user) {
  if (!user) return null
  return {
    id: user.id,
    name: user.name,
    email: user.email || '',
    login: user.shared ? user.login : user.email,
    role: user.role,
    status: user.status,
    shared: user.shared === true,
    activatedAt: user.activatedAt || null,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt || null,
  }
}

export function findUserById(state, id) {
  const wanted = String(id || '').trim()
  return state.users.find((user) => user.id === wanted) || null
}

export function findUserByEmail(state, email) {
  const wanted = String(email || '').trim().toLowerCase()
  if (!wanted) return null
  return state.users.find((user) => !user.shared && String(user.email || '').toLowerCase() === wanted) || null
}

export function findSharedUser(state) {
  return state.users.find((user) => user.shared === true) || null
}

export function findAdmin(state) {
  return state.users.find((user) => user.role === 'ADMIN' && user.shared !== true) || null
}

export function appendAudit(state, event) {
  const row = {
    at: new Date().toISOString(),
    actorId: event.actorId || null,
    actorKind: event.actorKind || 'system',
    action: event.action,
    targetId: event.targetId || null,
    result: event.result || 'ok',
    detail: event.detail || '',
  }
  state.audit.push(row)
  if (state.audit.length > 2000) state.audit = state.audit.slice(-2000)
  return row
}

function pruneRate(state, now) {
  for (const [key, row] of Object.entries(state.rateLimits || {})) {
    if (!row || now - Number(row.start || 0) > Math.max(LOGIN_WINDOW_MS, LINK_WINDOW_MS)) {
      delete state.rateLimits[key]
    }
  }
}

export function hitRateLimit(state, key, { windowMs, max }, now = Date.now()) {
  pruneRate(state, now)
  const row = state.rateLimits[key]
  if (!row || now - row.start > windowMs) {
    state.rateLimits[key] = { start: now, count: 1 }
    return false
  }
  row.count += 1
  return row.count > max
}

export function loginRateLimited(state, account, source) {
  const now = Date.now()
  const a = hitRateLimit(state, `login:acct:${account}`, { windowMs: LOGIN_WINDOW_MS, max: LOGIN_MAX }, now)
  const b = hitRateLimit(state, `login:src:${source}`, { windowMs: LOGIN_WINDOW_MS, max: LOGIN_MAX * 3 }, now)
  return a || b
}

export function linkRateLimited(state, account, source) {
  const now = Date.now()
  const a = hitRateLimit(state, `link:acct:${account}`, { windowMs: LINK_WINDOW_MS, max: LINK_MAX }, now)
  const b = hitRateLimit(state, `link:src:${source}`, { windowMs: LINK_WINDOW_MS, max: LINK_MAX * 3 }, now)
  return a || b
}

export function revokeUserSessions(state, userId) {
  const now = Date.now()
  for (const session of state.sessions) {
    if (session.userId === userId && !session.revokedAt) session.revokedAt = now
  }
}

export function revokeUserTokens(state, userId) {
  const now = Date.now()
  for (const token of state.tokens) {
    if (token.userId === userId && !token.usedAt) token.usedAt = now
  }
}

export function createSession(state, user, { shared = false } = {}) {
  const now = Date.now()
  const session = {
    id: newId('ses'),
    userId: user.id,
    shared: shared === true,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    revokedAt: null,
  }
  state.sessions.push(session)
  user.lastLoginAt = new Date(now).toISOString()
  return session
}

export function findLiveSession(state, sessionId) {
  const now = Date.now()
  const session = state.sessions.find((row) => row.id === sessionId)
  if (!session || session.revokedAt || session.expiresAt <= now) return null
  return session
}

export function issueActionToken(state, user, purpose) {
  const now = Date.now()
  for (const token of state.tokens) {
    if (token.userId === user.id && token.purpose === purpose && !token.usedAt) token.usedAt = now
  }
  const raw = crypto.randomBytes(32).toString('base64url')
  const record = {
    id: newId('tok'),
    userId: user.id,
    purpose,
    tokenHash: hashToken(raw),
    expiresAt: now + TOKEN_TTL_MS,
    usedAt: null,
    createdAt: now,
  }
  state.tokens.push(record)
  return { raw, record }
}

export function findLiveToken(state, raw, purpose) {
  const digest = hashToken(raw)
  const now = Date.now()
  return state.tokens.find((token) => (
    token.tokenHash === digest
    && token.purpose === purpose
    && !token.usedAt
    && token.expiresAt > now
  )) || null
}

export { SESSION_TTL_MS, TOKEN_TTL_MS, emptyState }
