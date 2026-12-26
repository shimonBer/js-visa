/**
 * Signed staff session tokens. Role is never taken from the token.
 * Cookie `jvisa_session` is preferred; Bearer remains accepted for the portal client.
 */
import crypto from 'node:crypto'
import { SESSION_TTL_MS } from './staffStore.js'

export const SESSION_COOKIE = 'jvisa_session'

export function buildSessionToken({ userId, sessionId, expiresAt }) {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET not configured')
  const payload = Buffer.from(JSON.stringify({
    u: userId,
    s: sessionId,
    e: expiresAt || (Date.now() + SESSION_TTL_MS),
  })).toString('base64')
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64')
  return `${payload}.${sig}`
}

export function readSessionToken(token) {
  const secret = process.env.JWT_SECRET
  if (!secret) return { ok: false, status: 503, error: 'JWT_SECRET not configured' }
  const raw = String(token || '')
  const dotIdx = raw.lastIndexOf('.')
  if (dotIdx < 1) return { ok: false, status: 401, error: 'Invalid token' }
  const payloadB64 = raw.slice(0, dotIdx)
  const sig = raw.slice(dotIdx + 1)
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64')
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return { ok: false, status: 401, error: 'Invalid token signature' }
    }
  } catch {
    return { ok: false, status: 401, error: 'Invalid token' }
  }
  let payload
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8'))
  } catch {
    return { ok: false, status: 401, error: 'Invalid token payload' }
  }
  if (typeof payload.e !== 'number' || Date.now() >= payload.e) {
    return { ok: false, status: 401, error: 'Token expired' }
  }
  return {
    ok: true,
    userId: payload.u,
    sessionId: payload.s || '',
    expiresAt: payload.e,
  }
}

export function cookieValue(req, name) {
  const header = String(req?.headers?.cookie || '')
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 1) continue
    if (part.slice(0, idx).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(idx + 1).trim())
    } catch {
      return part.slice(idx + 1).trim()
    }
  }
  return ''
}

export function requestSessionToken(req) {
  const auth = String(req?.headers?.authorization || '')
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim()
  return cookieValue(req, SESSION_COOKIE)
}

export function sessionCookieHeader(token, { clear = false, secure = true } = {}) {
  const parts = [
    `${SESSION_COOKIE}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ]
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function requestIsSecure(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim()
  if (proto) return proto === 'https'
  return process.env.VERCEL === '1' || process.env.NODE_ENV === 'production'
}

export function requestSource(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim()
  return forwarded || String(req?.headers?.['x-real-ip'] || req?.socket?.remoteAddress || 'unknown')
}

export function applySessionCookie(res, req, token, { clear = false } = {}) {
  if (!res?.setHeader) return
  res.setHeader('Set-Cookie', sessionCookieHeader(token, { clear, secure: requestIsSecure(req) }))
}
