/**
 * Client-side staff session helpers.
 * The HttpOnly cookie is the server session. The token copy in sessionStorage
 * lets the existing Authorization header keep working for portal API calls.
 */

const TOKEN_KEY = 'ds160_auth_token'
const SESSION_KEY = 'jvisa_staff_session'

export function setToken(token) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token)
  } catch {
    // ignore (private browsing restrictions)
  }
}

export function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function clearToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(SESSION_KEY)
  } catch {
    // ignore
  }
}

export function setStaffSession(session) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session || {}))
  } catch {
    // ignore
  }
}

export function getStaffSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function decodePayload(token) {
  if (!token) return null
  try {
    const [payloadB64] = token.split('.')
    return JSON.parse(atob(payloadB64))
  } catch {
    return null
  }
}

export function isAuthenticated() {
  const token = getToken()
  if (!token) return false
  const payload = decodePayload(token)
  if (!payload || typeof payload.e !== 'number') return false
  return Date.now() < payload.e
}

export function isAdmin() {
  const session = getStaffSession()
  return session?.role === 'ADMIN' && session?.shared !== true
}

export function can(permission) {
  return getStaffSession()?.permissions?.[permission] === true
}

export function currentUserId() {
  return getStaffSession()?.user?.id || decodePayload(getToken())?.u || ''
}

export function authHeaders() {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function refreshStaffSession() {
  const res = await fetch('/api/staff?action=me', { headers: authHeaders(), credentials: 'include' })
  if (!res.ok) return null
  const json = await res.json()
  setStaffSession(json)
  return json
}
