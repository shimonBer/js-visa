/**
 * Staff activation and reset mail. Uses Resend when configured.
 * Tests inject a sender. Links are never returned to the public login form.
 */

let sender = defaultSend

async function defaultSend({ to, subject, text }) {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  const from = process.env.STAFF_MAIL_FROM?.trim() || process.env.DS160_FILL_EMAIL_FROM?.trim()
  if (!apiKey || !from) return { ok: false, skipped: true, reason: 'mail_unconfigured' }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: [to], subject, text }),
  })
  if (!response.ok) return { ok: false, reason: `mail_http_${response.status}` }
  return { ok: true }
}

export function setStaffMailerForTests(fn) {
  sender = typeof fn === 'function' ? fn : defaultSend
}

export function staffMailConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && (process.env.STAFF_MAIL_FROM?.trim() || process.env.DS160_FILL_EMAIL_FROM?.trim()))
}

export async function sendStaffLink({ to, purpose, url }) {
  const activation = purpose === 'activate'
  const subject = activation ? 'הפעלת חשבון JVISA' : 'איפוס סיסמה ל-JVISA'
  const text = activation
    ? `לקביעת סיסמה ראשונה לפורטל JVISA:\n${url}\nהקישור תקף ל-30 דקות.`
    : `לאיפוס הסיסמה לפורטל JVISA:\n${url}\nהקישור תקף ל-30 דקות.`
  try {
    return await sender({ to, subject, text, purpose, url })
  } catch (err) {
    console.warn('[staff-mail] send failed', err?.message || err)
    return { ok: false, reason: 'mail_failed' }
  }
}

export function portalOrigin(req) {
  if (process.env.PORTAL_BASE_URL) return String(process.env.PORTAL_BASE_URL).replace(/\/+$/, '')
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  const proto = String(req?.headers?.['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim()
  return host ? `${proto}://${host}` : ''
}

export function actionLink(origin, purpose, token) {
  const path = purpose === 'activate' ? '/activate' : '/reset'
  return `${origin}${path}?token=${encodeURIComponent(token)}`
}
