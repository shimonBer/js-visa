/**
 * Protect ops endpoints. Cron uses CRON_SECRET. Staff must be a personal admin
 * session with settingsManage. Guest tokens are not accepted.
 */
import { authorizeStaff } from './staffAuthorize.js'

function bearerToken(req) {
  const auth = String(req.headers?.authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

function cronSecretMatches(req) {
  const secret = String(process.env.CRON_SECRET || '').trim()
  if (!secret) return false
  const got = bearerToken(req)
  if (!got || got.length !== secret.length) return false
  let diff = 0
  for (let i = 0; i < secret.length; i += 1) diff |= got.charCodeAt(i) ^ secret.charCodeAt(i)
  return diff === 0
}

/**
 * @param {import('http').IncomingMessage} req
 */
export async function authorizeOpsRequest(req) {
  if (cronSecretMatches(req)) return { ok: true, via: 'cron' }
  const staff = await authorizeStaff(req, 'settingsManage')
  if (!staff.ok) return staff
  if (!staff.isAdmin) {
    return { ok: false, status: 403, error: 'אין הרשאה לפעולה זו' }
  }
  return { ok: true, via: 'admin', userId: staff.userId }
}
