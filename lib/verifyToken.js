/**
 * Server-side token verification.
 * Reads the Bearer header or the HttpOnly session cookie. Role is not trusted from the token.
 */
import { readSessionToken, requestSessionToken } from './staffSession.js'

/**
 * Verify the staff session token from the Authorization header or cookie.
 * @param {import('http').IncomingMessage} req
 * @returns {{ ok: true, userId: string, sessionId: string, isAdmin: boolean } | { ok: false, status: number, error: string }}
 */
export function verifyRequest(req) {
  const token = requestSessionToken(req)
  if (!token) return { ok: false, status: 401, error: 'Authentication required' }
  const parsed = readSessionToken(token)
  if (!parsed.ok) return parsed
  return { ok: true, userId: parsed.userId, sessionId: parsed.sessionId, isAdmin: false }
}
