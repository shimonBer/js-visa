import { GROK_PDF_MAX_BYTES, verifyGrokCallbackToken } from '../lib/grokBotFill.js'
import { storeFormUpload } from './upload.js'

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function readBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function bearerToken(req) {
  const auth = String(req.headers?.authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

/**
 * POST /api/grok-bot-result
 * Raw PDF body. Headers: Authorization Bearer callback token, X-Form-Id, X-File-Name.
 */
export default async function handler(req, res) {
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
