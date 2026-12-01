import { verifyRequest } from '../lib/verifyToken.js'
import { buildGrokWebhookPayload } from '../lib/grokBotFill.js'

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

function callbackOrigin(req) {
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  return host ? `${proto}://${host}` : ''
}

/**
 * POST /api/grok-bot-fill
 * Body: { formId, reviewText, firstName, lastName }
 * Starts a Grok Bot routine. The bearer key stays on the server.
 */
export default async function handler(req, res) {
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
    callbackUrl: `${callbackOrigin(req)}/api/grok-bot-result`,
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
