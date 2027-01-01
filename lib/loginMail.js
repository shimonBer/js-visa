/**
 * Staff login-code mail through the Resend HTTP API.
 * Tests inject a sender. Production never logs the code.
 */

const DEFAULT_FROM = 'JVisa <login@jvisa.app>'

let sender = defaultSend
let fetchImpl = null

export function loginMailFrom() {
  return (process.env.EMAIL_FROM || DEFAULT_FROM).trim() || DEFAULT_FROM
}

export function loginMailConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim())
}

export function isProductionRuntime() {
  return process.env.VERCEL_ENV === 'production'
}

/** Production needs a Resend key. Preview and local may log the code. */
export function emailCodeDeliveryAvailable() {
  if (loginMailConfigured()) return true
  return !isProductionRuntime()
}

export function setLoginMailerForTests(fn) {
  sender = typeof fn === 'function' ? fn : defaultSend
}

export function setLoginMailFetchForTests(fn) {
  fetchImpl = typeof fn === 'function' ? fn : null
}

function mailFetch() {
  return fetchImpl || fetch
}

export function loginCodeEmailCopy(code) {
  const subject = 'קוד הכניסה ל-JVisa'
  const text = `קוד הכניסה לפורטל JVisa הוא ${code}. הקוד תקף ל-10 דקות וניתן לשימוש פעם אחת.`
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;text-align:right;line-height:1.6"><p>קוד הכניסה לפורטל JVisa הוא <strong>${code}</strong>.</p><p>הקוד תקף ל-10 דקות וניתן לשימוש פעם אחת.</p></div>`
  return { subject, text, html }
}

async function defaultSend({ to, subject, text, html, code }) {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey) {
    if (!isProductionRuntime()) {
      console.info(`[email-code-login] ${to} code ${code}`)
      return { ok: true, logged: true }
    }
    console.error('[email-code-login] RESEND_API_KEY is missing; login code was not sent')
    return { ok: false, skipped: true, reason: 'mail_unconfigured' }
  }
  const response = await mailFetch()('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: loginMailFrom(),
      to: [to],
      subject,
      text,
      html,
    }),
  })
  if (!response.ok) return { ok: false, reason: `mail_http_${response.status}` }
  return { ok: true }
}

export async function sendLoginCodeEmail(to, code) {
  const copy = loginCodeEmailCopy(code)
  try {
    return await sender({ to, code, ...copy })
  } catch (err) {
    console.warn('[email-code-login] send failed', err?.message || err)
    return { ok: false, reason: 'mail_failed' }
  }
}
