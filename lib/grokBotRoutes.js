import { verifyRequest } from './verifyToken.js'
import { buildGrokWebhookPayload, GROK_PDF_MAX_BYTES, verifyGrokCallbackToken } from './grokBotFill.js'

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  return JSON.parse(raw)
}

async function readBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function callbackOrigin(req) {
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  return host ? `${proto}://${host}` : ''
}

function bearerToken(req) {
  const auth = String(req.headers?.authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

/**
 * POST /api/upload?grok=fill
 * Body: { formId, reviewText, firstName, lastName }
 */
export async function handleGrokFill(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { started: false, error: 'Method not allowed' })
  }

  const auth = verifyRequest(req)
  if (!auth.ok) return json(res, auth.status, { started: false, error: auth.error })

  const webhookUrl = process.env.GROK_BOT_WEBHOOK_URL?.trim()
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!webhookUrl || !secret) {
    return json(res, 503, { started: false, error: 'Grok Bot is not configured' })
  }

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { started: false, error: 'Invalid JSON body' })
  }

  const built = buildGrokWebhookPayload({
    formId: input.formId,
    reviewText: input.reviewText,
    firstName: input.firstName,
    lastName: input.lastName,
    callbackUrl: `${callbackOrigin(req)}/api/upload?grok=result`,
    secret,
  })
  if (!built.ok) return json(res, 400, { started: false, error: built.error })

  try {
    const grok = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(built.body),
      signal: AbortSignal.timeout(20_000),
    })
    if (!grok.ok) {
      console.error('[grok-bot-fill] webhook rejected', grok.status)
      return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
    }
    return json(res, 200, { started: true })
  } catch (err) {
    console.error('[grok-bot-fill] webhook failed', err?.message || err)
    return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
  }
}

/**
 * POST /api/upload?grok=result
 * Raw PDF body. Headers: Authorization Bearer callback token, X-Form-Id, X-File-Name.
 * @param {Function} storeFormUpload
 */
export async function handleGrokResult(req, res, storeFormUpload) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }

  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  const formId = String(req.headers['x-form-id'] || '').trim()
  const fileName = String(req.headers['x-file-name'] || '').trim()
  const check = verifyGrokCallbackToken(bearerToken(req), { secret, formId, fileName })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })

  let body
  try {
    body = await readBodyBuffer(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Could not read body' })
  }
  if (body.length > GROK_PDF_MAX_BYTES) return json(res, 413, { ok: false, error: 'File too large' })

  const stored = await storeFormUpload({
    formId,
    fileName,
    contentType: 'application/pdf',
    body,
  })
  if (!stored.ok) {
    return json(res, stored.status, { ok: false, error: stored.error })
  }
  return json(res, 200, { ok: true, key: stored.key })
}
