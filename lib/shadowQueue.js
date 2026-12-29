/**
 * Queue shadow path. Publishes a minimal job pointer. The consumer only logs
 * and POSTs to the coordinator shadow webhook. It never runs the bot job.
 */
import crypto from 'node:crypto'

import { isDbShadowWriteOn, isQueueShadowOn } from './shadowFlags.js'
import { safeShadowMessage, shadowQuery, withShadowTimeout, writeAuditEvent } from './shadowDb.js'
import { shadowOutbox } from './shadowPhase2.js'

export const QUEUE_SHADOW_TOPIC = 'jvisa-bot-shadow'
export const QUEUE_SHADOW_KINDS = new Set(['ds160', 'i94', 'visa_account', 'payment', 'translate'])

const ALLOWED_BODY_KEYS = ['operationId', 'kind', 'formId', 'applicantName', 'attempt', 'enqueuedAt']

export function queueShadowBody(input) {
  return {
    operationId: String(input.operationId || ''),
    kind: String(input.kind || ''),
    formId: String(input.formId || ''),
    applicantName: String(input.applicantName || '').slice(0, 160),
    attempt: Number.isInteger(input.attempt) && input.attempt > 0 ? input.attempt : 1,
    enqueuedAt: String(input.enqueuedAt || new Date().toISOString()),
  }
}

export function signQueueShadowBody(rawBody, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const t = String(nowSeconds)
  const v1 = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')
  return `t=${t},v1=${v1}`
}

export function verifyQueueShadowSignature(header, rawBody, secret, { nowSeconds = Math.floor(Date.now() / 1000), maxSkewSec = 300 } = {}) {
  const raw = String(header || '')
  const match = raw.match(/^t=(\d+),v1=([0-9a-f]+)$/i)
  if (!match || !secret) return false
  const t = Number(match[1])
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > maxSkewSec) return false
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')
  const got = Buffer.from(match[2], 'hex')
  const want = Buffer.from(expected, 'hex')
  return got.length === want.length && crypto.timingSafeEqual(got, want)
}

function assertMinimalBody(body) {
  const keys = Object.keys(body || {})
  return keys.length === ALLOWED_BODY_KEYS.length && ALLOWED_BODY_KEYS.every((key) => keys.includes(key))
}

async function nextAttempt(formId, kind) {
  try {
    const rows = await shadowQuery(
      `SELECT COALESCE(MAX(attempt), 0) AS attempt FROM operations WHERE form_id = $1 AND kind = $2`,
      [formId, kind],
    )
    const current = Number(rows?.[0]?.attempt ?? rows?.rows?.[0]?.attempt ?? 0)
    return current + 1
  } catch {
    return 1
  }
}

async function recordOperation(body) {
  await shadowQuery(
    `INSERT INTO operations (operation_id, kind, form_id, applicant_name, status, attempt, enqueued_at, updated_at)
     VALUES ($1,$2,$3,$4,'enqueued',$5,$6,now())
     ON CONFLICT (operation_id) DO NOTHING`,
    [body.operationId, body.kind, body.formId, body.applicantName || null, body.attempt, body.enqueuedAt],
  )
  await shadowQuery(
    `INSERT INTO operation_events (operation_id, form_id, kind, status, source)
     VALUES ($1,$2,$3,'enqueued','portal')`,
    [body.operationId, body.formId, body.kind],
  )
}

/**
 * After the live webhook dispatch succeeds. Never throws to the caller.
 */
export async function shadowQueueDispatch({ kind, formId, applicantName, operationId, attempt: givenAttempt }) {
  try {
    if (!(await isQueueShadowOn())) return
    const safeKind = String(kind || '').trim()
    const id = String(formId || '').trim()
    if (!QUEUE_SHADOW_KINDS.has(safeKind) || !id) return

    const dbOn = await isDbShadowWriteOn()
    const attempt = Number.isInteger(givenAttempt) && givenAttempt > 0
      ? givenAttempt
      : (dbOn ? await nextAttempt(id, safeKind) : 1)
    const body = queueShadowBody({
      operationId: operationId || crypto.randomUUID(),
      kind: safeKind,
      formId: id,
      applicantName,
      attempt,
      enqueuedAt: new Date().toISOString(),
    })

    if (dbOn) {
      try {
        await withShadowTimeout(() => recordOperation(body))
        await shadowOutbox({
          operationId: body.operationId,
          kind: body.kind,
          formId: body.formId,
          payload: body,
        })
      } catch (err) {
        const message = safeShadowMessage(err)
        console.warn('[jvisa-shadow] operation row failed', { formId: id, kind: safeKind, message })
        await writeAuditEvent({ kind: 'queue-operation', formId: id, message }).catch(() => {})
      }
    }

    await withShadowTimeout(async () => {
      const { send } = await import('@vercel/queue')
      await send(QUEUE_SHADOW_TOPIC, body, {
        region: process.env.VERCEL_REGION || 'arn1',
        idempotencyKey: body.operationId,
      })
    }, 2000)
  } catch (err) {
    console.warn('[jvisa-shadow] queue publish failed', {
      formId: String(formId || ''),
      kind: String(kind || ''),
      message: safeShadowMessage(err),
    })
  }
}

export async function deliverQueueShadow(message) {
  const body = queueShadowBody(message || {})
  if (!QUEUE_SHADOW_KINDS.has(body.kind) || !body.operationId || !body.formId) {
    console.warn('[jvisa-queue-shadow] ignored invalid message', {
      kind: body.kind || null,
      formId: body.formId || null,
    })
    return { ok: false, ignored: true }
  }
  if (!assertMinimalBody(body)) {
    console.warn('[jvisa-queue-shadow] refused extra fields')
    return { ok: false, ignored: true }
  }

  console.log('[jvisa-queue-shadow] received task, not executing', {
    operationId: body.operationId,
    kind: body.kind,
    formId: body.formId,
    attempt: body.attempt,
  })

  const url = String(process.env.JVISA_QUEUE_SHADOW_URL || '').trim()
  const secret = String(process.env.JVISA_QUEUE_SHADOW_SECRET || '').trim()
  if (!url || !secret) {
    console.warn('[jvisa-queue-shadow] shadow webhook is not configured')
    return { ok: false, configured: false }
  }

  const rawBody = JSON.stringify(body)
  const signature = signQueueShadowBody(rawBody, secret)
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-JVisa-Signature': signature,
    },
    body: rawBody,
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    const err = new Error(`shadow webhook ${response.status}`)
    err.code = 'SHADOW_WEBHOOK'
    throw err
  }
  return { ok: true }
}
