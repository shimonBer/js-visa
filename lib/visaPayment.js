import crypto from 'node:crypto'

export const VISA_PAYMENT_TTL_MS = 6 * 60 * 60 * 1000

function sanitizeFormId(formId) {
  const id = String(formId ?? '').trim().slice(0, 120)
  if (!id || id === 'incomplete' || !/^[a-zA-Z0-9_-]+$/.test(id)) return ''
  return id
}

function signToken(claims, secret) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

function readToken(token, secret) {
  const raw = String(token || '')
  const dot = raw.lastIndexOf('.')
  if (dot < 1 || !secret) return { ok: false, error: 'Invalid token' }
  const payloadPart = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  const expected = crypto.createHmac('sha256', secret).update(payloadPart).digest('base64url')
  const got = Buffer.from(sig)
  const want = Buffer.from(expected)
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return { ok: false, error: 'Invalid token' }
  }
  try {
    return { ok: true, payload: JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) }
  } catch {
    return { ok: false, error: 'Invalid token' }
  }
}

function text(value) {
  return String(value || '').trim()
}

/** Display name the payment bot is allowed to receive with the form id. */
export function visaPaymentApplicantName(data) {
  const form = data && typeof data === 'object' ? data : {}
  const first = text(form.firstNameEnglish || form.firstName)
  const last = text(form.lastNameEnglish || form.lastName)
  return [first, last].filter(Boolean).join(' ')
}

/**
 * Portal → JVisa body for task payment.
 * The payment bot itself is started later with formId and applicantName only.
 * @param {{ formId: string, data?: object, publicOrigin: string, secret: string, now?: number }} input
 */
export function buildVisaPaymentPost({
  formId,
  data,
  publicOrigin,
  secret,
  now = Date.now(),
} = {}) {
  const id = sanitizeFormId(formId)
  const origin = String(publicOrigin || '').trim().replace(/\/+$/, '')
  if (!id) return { ok: false, error: 'Missing form id' }
  if (!secret) return { ok: false, error: 'Grok Bot is not configured' }
  if (!origin) return { ok: false, error: 'Missing payload URL' }
  const applicantName = visaPaymentApplicantName(data)
  if (!applicantName) return { ok: false, error: 'Missing applicant name' }
  const exp = now + VISA_PAYMENT_TTL_MS
  const post = {
    task: 'payment',
    formId: id,
    applicantName,
    paymentStatusUpdate: {
      url: `${origin}/api/upload?grok=payment-status`,
      token: signToken({ purpose: 'payment-status', formId: id, exp }, secret),
    },
  }
  return { ok: true, post }
}

/** Fields JVisa may forward to the payment bot. Nothing else starts a run. */
export function visaPaymentBotStart(post) {
  return {
    formId: String(post?.formId || ''),
    applicantName: String(post?.applicantName || ''),
  }
}

export function verifyVisaPaymentStatusToken(token, { secret, formId, now = Date.now() } = {}) {
  const id = sanitizeFormId(formId)
  const parsed = readToken(token, secret)
  if (!parsed.ok) return { ok: false, error: 'Invalid status token' }
  const claims = parsed.payload || {}
  if (claims.purpose !== 'payment-status' || claims.formId !== id) {
    return { ok: false, error: 'Invalid status token' }
  }
  if (!Number.isFinite(claims.exp) || claims.exp < now) return { ok: false, error: 'Status token expired' }
  return { ok: true, formId: id }
}
