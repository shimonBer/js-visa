import { uploadGrokPdfToMonday } from './grokMondayUpload.js'
import { verifyRequest } from './verifyToken.js'
import {
  buildGrokFillPackage,
  GROK_PAYLOAD_FILE,
  GROK_PDF_MAX_BYTES,
  verifyGrokCallbackToken,
  verifyGrokPayloadToken,
} from './grokBotFill.js'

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
 * Stores the full review, then posts only a pointer to the webhook.
 * @param {Function} storeFormUpload
 */
export async function handleGrokFill(req, res, storeFormUpload) {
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

  const built = buildGrokFillPackage({
    formId: input.formId,
    reviewText: input.reviewText,
    firstName: input.firstName,
    lastName: input.lastName,
    publicOrigin: callbackOrigin(req),
    secret,
  })
  if (!built.ok) return json(res, 400, { started: false, error: built.error })

  const saved = await storeFormUpload({
    formId: built.stored.formId,
    fileName: GROK_PAYLOAD_FILE,
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify(built.stored)),
  })
  if (!saved.ok) {
    return json(res, saved.status === 400 ? 500 : saved.status, { started: false, error: 'Could not store the DS-160 review' })
  }

  try {
    const grok = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(built.post),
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
 * GET /api/upload?grok=payload&formId=
 * Authorization: Bearer <payloadToken>
 * @param {Function} readFormUpload
 */
export async function handleGrokPayload(req, res, readFormUpload) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }

  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { error: 'Grok Bot is not configured' })

  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const formId = String(requestUrl.searchParams.get('formId') || '').trim()
  const check = verifyGrokPayloadToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { error: check.error })

  const loaded = await readFormUpload({ formId, fileName: GROK_PAYLOAD_FILE })
  if (!loaded.ok) {
    const status = loaded.status === 404 ? 404 : loaded.status
    return json(res, status, { error: status === 404 ? 'DS-160 review not found' : 'Could not load the DS-160 review' })
  }

  let stored
  try {
    stored = JSON.parse(loaded.body.toString('utf8'))
  } catch {
    return json(res, 500, { error: 'Stored DS-160 review is unreadable' })
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end()
    return
  }
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'private, no-store')
  res.end(JSON.stringify(stored))
}

/**
 * POST /api/upload?grok=result
 * Raw PDF body. Headers: Authorization Bearer callback token, X-Form-Id, X-File-Name.
 * @param {Function} storeFormUpload
 * @param {Function} readFormUpload
 */
export async function handleGrokResult(req, res, storeFormUpload, readFormUpload) {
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

  let monday = { uploaded: false, reason: 'skipped' }
  try {
    monday = await uploadGrokPdfToMonday({
      formId,
      fileName,
      objectKey: stored.key,
      pdf: body,
      readFormUpload,
    })
  } catch (err) {
    console.warn('[grok monday] upload failed', err?.message || err)
    monday = { uploaded: false, reason: 'error' }
  }
  return json(res, 200, { ok: true, key: stored.key, monday })
}
