/**
 * Staff email-code login. Codes last 10 minutes, are single-use, and only a
 * hash is stored. Unknown, disabled, and pending emails get the same reply.
 */
import crypto from 'node:crypto'
import { emailCodeDeliveryAvailable, sendLoginCodeEmail } from './loginMail.js'
import { isEmailCodeLoginSwitchOn } from './emailCodeFlags.js'
import { getEmailLoginStore } from './emailLoginStore.js'
import { isEmailLike, normalizeEmail } from './staffPassword.js'
import { newId } from './staffStore.js'

export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000
export const EMAIL_CODE_COOLDOWN_MS = 60 * 1000
export const EMAIL_CODE_MAX_ATTEMPTS = 5
export const EMAIL_REQUEST_WINDOW_MS = 15 * 60 * 1000
export const EMAIL_REQUEST_LIMIT = 5
export const IP_REQUEST_LIMIT = 20
export const EMAIL_CODE_SENT = 'אם הכתובת רשומה והחשבון זמין, נשלח קוד בן 6 ספרות'
export const EMAIL_CODE_BAD = 'הקוד שגוי או שפג תוקפו'

export async function emailCodeLoginAvailable() {
  if (!(await isEmailCodeLoginSwitchOn())) return false
  return emailCodeDeliveryAvailable()
}

export function hashLoginCode(email, code) {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET not configured')
  return crypto.createHmac('sha256', secret).update(`${normalizeEmail(email)}:${String(code)}`).digest('hex')
}

function safeEqualHex(left, right) {
  try {
    const a = Buffer.from(String(left || ''), 'hex')
    const b = Buffer.from(String(right || ''), 'hex')
    if (a.length !== b.length || a.length === 0) return false
    return crypto.timingSafeEqual(a, b)
  } catch {
    return false
  }
}

function genericSendResult() {
  return {
    ok: true,
    message: EMAIL_CODE_SENT,
    cooldownSeconds: Math.ceil(EMAIL_CODE_COOLDOWN_MS / 1000),
  }
}

function canReceiveLoginCode(user) {
  return Boolean(user && user.shared !== true && user.status === 'active' && user.email)
}

/**
 * @param {{ email: string, ip: string, findUser: (email: string) => Promise<object|null> }} input
 */
export async function requestStaffEmailCode(input) {
  const email = normalizeEmail(input.email)
  const ip = String(input.ip || 'unknown')
  const now = Date.now()
  const generic = genericSendResult()
  if (!email || !isEmailLike(email)) return { ...generic, audit: { result: 'ignored', detail: 'invalid' } }

  const store = getEmailLoginStore()
  const latest = await store.latestCode(email)
  if (latest && now - Date.parse(latest.createdAt) < EMAIL_CODE_COOLDOWN_MS) {
    return { ...generic, audit: { result: 'ignored', detail: 'cooldown' } }
  }

  const since = new Date(now - EMAIL_REQUEST_WINDOW_MS).toISOString()
  if ((await store.countRequests('email', email, since)) >= EMAIL_REQUEST_LIMIT) {
    return { ok: false, status: 429, error: 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות', audit: { result: 'deny', detail: 'email_rate' } }
  }
  if ((await store.countRequests('ip', ip, since)) >= IP_REQUEST_LIMIT) {
    return { ok: false, status: 429, error: 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות', audit: { result: 'deny', detail: 'ip_rate' } }
  }

  await store.insertRequest({ email, ip, createdAt: new Date(now).toISOString() })

  const user = await input.findUser(email)
  if (!canReceiveLoginCode(user)) {
    return { ...generic, audit: { result: 'ignored', detail: user ? 'unavailable' : 'unknown' } }
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  await store.consumeOpenCodes(email, new Date(now).toISOString())
  await store.insertCode({
    id: newId('elc'),
    email,
    userId: user.id,
    codeHash: hashLoginCode(email, code),
    expiresAt: new Date(now + EMAIL_CODE_TTL_MS).toISOString(),
    createdAt: new Date(now).toISOString(),
  })
  const mailed = await sendLoginCodeEmail(email, code)
  return {
    ...generic,
    audit: {
      result: mailed.ok ? 'issued' : 'mail_failed',
      detail: 'login',
      targetId: user.id,
    },
  }
}

/**
 * @param {{ email: string, code: string }} input
 */
export async function consumeStaffEmailCode(input) {
  const email = normalizeEmail(input.email)
  const code = String(input.code || '').trim()
  if (!email || !isEmailLike(email) || !/^\d{6}$/.test(code)) {
    return { ok: false, reason: 'invalid_code' }
  }
  const store = getEmailLoginStore()
  const latest = await store.latestCode(email)
  if (!latest) return { ok: false, reason: 'no_code' }
  if (latest.consumedAt) return { ok: false, reason: 'reused' }
  if (latest.locked) return { ok: false, reason: 'locked' }
  if (Date.parse(latest.expiresAt) <= Date.now()) return { ok: false, reason: 'expired' }
  if (!safeEqualHex(latest.codeHash, hashLoginCode(email, code))) {
    const attempts = latest.attempts + 1
    const locked = attempts >= EMAIL_CODE_MAX_ATTEMPTS
    await store.recordFailedAttempt(latest.id, attempts, locked)
    return { ok: false, reason: locked ? 'locked' : 'wrong_code' }
  }
  const consumed = await store.consumeCode(latest.id)
  if (!consumed) return { ok: false, reason: 'reused' }
  return { ok: true, email, userId: latest.userId }
}
