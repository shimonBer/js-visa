/**
 * Queue consumer. Logs the delivery and POSTs the signed minimal body to
 * JVISA_QUEUE_SHADOW_URL. It never starts a DS-160, I-94, visa, payment, or
 * translation job.
 */
import { handleCallback } from '@vercel/queue'

import { deliverQueueShadow } from '../../lib/shadowQueue.js'

export const config = {
  maxDuration: 30,
}

const consume = handleCallback(async (message) => {
  await deliverQueueShadow(message)
})

async function toWebRequest(req) {
  const chunks = []
  if (req.body != null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    chunks.push(Buffer.from(JSON.stringify(req.body)))
  } else if (Buffer.isBuffer(req.body)) {
    chunks.push(req.body)
  } else if (typeof req.body === 'string') {
    chunks.push(Buffer.from(req.body))
  } else {
    for await (const chunk of req) chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks)
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers || {})) {
    if (value == null) continue
    headers.set(key, Array.isArray(value) ? value.join(',') : String(value))
  }
  const host = String(req.headers?.host || 'localhost')
  return new Request(`https://${host}${req.url || '/'}`, {
    method: req.method || 'POST',
    headers,
    body: raw.length ? raw : undefined,
  })
}

export default async function handler(req, res) {
  const request = await toWebRequest(req)
  const response = await consume(request)
  res.statusCode = response.status
  response.headers.forEach((value, key) => {
    res.setHeader(key, value)
  })
  res.end(Buffer.from(await response.arrayBuffer()))
}
