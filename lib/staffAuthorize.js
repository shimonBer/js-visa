/**
 * Shared staff authorization: session → live user → Edge Config permission.
 * Role and capabilities are loaded on every request.
 */
import { capabilitiesFor, loadPermissions, PERMISSION_DENIED, roleAllows } from './permissions.js'
import { readSessionToken, requestSessionToken } from './staffSession.js'
import {
  findLiveSession,
  findUserById,
  getStaffStore,
} from './staffStore.js'
import { ensureSharedAccount } from './staffUsers.js'

export async function resolveStaffSession(req) {
  const token = requestSessionToken(req)
  if (!token) return { ok: false, status: 401, error: 'Authentication required' }
  const parsed = readSessionToken(token)
  if (!parsed.ok) return parsed

  const { isAuthFromDbOn, readDbAuthContext } = await import('./authDb.js')
  if (await isAuthFromDbOn()) {
    const started = Date.now()
    try {
      let context = await readDbAuthContext(parsed.userId, parsed.sessionId)
      if (!context && !parsed.sessionId && parsed.userId) {
        context = await readDbAuthContext('shared-admin2026', '')
      }
      const user = context?.user
      if (!user) return { ok: false, status: 401, error: 'Authentication required' }
      if (user.status !== 'active') return { ok: false, status: 401, error: 'החשבון אינו פעיל' }
      if (parsed.sessionId) {
        if (!context.session || context.session.userId !== user.id) {
          return { ok: false, status: 401, error: 'החיבור בוטל' }
        }
      } else if (!user.shared) {
        return { ok: false, status: 401, error: 'Authentication required' }
      }
      if (user.shared && context.migration.sharedLoginEnabled === false) {
        return { ok: false, status: 401, error: 'הכניסה המשותפת הושבתה' }
      }
      console.log('[jvisa-auth-timing]', JSON.stringify({
        action: 'session',
        dbMode: true,
        dbMs: Date.now() - started,
      }))
      return {
        ok: true,
        userId: user.id,
        user,
        shared: user.shared === true,
        role: user.shared ? 'AGENT' : user.role,
        sessionId: parsed.sessionId,
        isAdmin: user.role === 'ADMIN' && user.shared !== true,
        migration: context.migration,
      }
    } catch (err) {
      console.warn('[jvisa-auth] db session read failed', err?.message || err)
      return { ok: false, status: 503, error: 'לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע' }
    }
  }

  const store = getStaffStore()
  const state = await store.read()
  const hadShared = state.users.some((row) => row.shared === true)
  await ensureSharedAccount(state)
  if (!hadShared) await store.write(state)
  let user = findUserById(state, parsed.userId)
  if (!user && !parsed.sessionId && parsed.userId) {
    // Existing portal sessions still carry the shared username until the next login.
    user = findUserById(state, 'shared-admin2026')
  }
  if (!user) return { ok: false, status: 401, error: 'Authentication required' }
  if (user.status !== 'active') return { ok: false, status: 401, error: 'החשבון אינו פעיל' }

  if (parsed.sessionId) {
    const session = findLiveSession(state, parsed.sessionId)
    if (!session || session.userId !== user.id) {
      return { ok: false, status: 401, error: 'החיבור בוטל' }
    }
  } else if (!user.shared) {
    // Legacy tokens issued before personal sessions stay valid only for the shared migration account.
    return { ok: false, status: 401, error: 'Authentication required' }
  }

  if (user.shared && state.migration.sharedLoginEnabled === false) {
    return { ok: false, status: 401, error: 'הכניסה המשותפת הושבתה' }
  }

  return {
    ok: true,
    userId: user.id,
    user,
    shared: user.shared === true,
    role: user.shared ? 'AGENT' : user.role,
    sessionId: parsed.sessionId,
    isAdmin: user.role === 'ADMIN' && user.shared !== true,
  }
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {string} permission
 * @param {{ store?: object }} [opts]
 */
export async function authorizeStaff(req, permission) {
  const [session, loaded] = await Promise.all([resolveStaffSession(req), loadPermissions()])
  if (!session.ok) return session

  if (!loaded.ok) {
    return { ok: false, status: loaded.status, error: loaded.error }
  }

  const allowed = roleAllows(loaded.policy, session.role, permission)
  if (!allowed) {
    console.warn('[staff-auth] permission denied', {
      actorId: session.userId,
      actorKind: session.shared ? 'shared' : 'staff',
      action: permission,
      revision: loaded.policy.revision,
      role: session.role,
    })
    return {
      ok: false,
      status: 403,
      error: PERMISSION_DENIED,
      revision: loaded.policy.revision,
    }
  }

  return {
    ...session,
    permissions: capabilitiesFor(loaded.policy, session.role),
    revision: loaded.policy.revision,
  }
}

export async function staffCapabilities(req) {
  const [session, loaded] = await Promise.all([resolveStaffSession(req), loadPermissions()])
  if (!session.ok) return session
  if (!loaded.ok) return { ok: false, status: loaded.status, error: loaded.error }
  return {
    ...session,
    permissions: capabilitiesFor(loaded.policy, session.role),
    revision: loaded.policy.revision,
  }
}

/** Guest and bot callbacks stay on their own tokens. A staff session is checked when present. */
export async function authorizeStaffIfPresent(req, permission) {
  const { requestSessionToken } = await import('./staffSession.js')
  if (!requestSessionToken(req)) return { ok: true, guest: true }
  return authorizeStaff(req, permission)
}

/** Adapter so older handlers can await either a sync mock or the live check. */
export async function authorizeStaffRequest(req, permission, override) {
  if (typeof override === 'function') {
    const result = await Promise.resolve(override(req))
    if (result?.ok) {
      return {
        ...result,
        user: result.user || { id: result.userId, shared: false, role: result.isAdmin ? 'ADMIN' : 'AGENT' },
        shared: result.shared === true,
        role: result.role || (result.isAdmin ? 'ADMIN' : 'AGENT'),
      }
    }
    return result
  }
  return authorizeStaff(req, permission)
}
