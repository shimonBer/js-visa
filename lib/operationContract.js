/**
 * Operation contract for bot dispatches and coordinator status echoes.
 * Adding operationId never changes a status that arrives without one.
 */
import crypto from 'node:crypto'

import { fillStatusRank, normalizeFillStatus } from './applicantFillStatus.js'
import { safeShadowMessage, shadowQuery, withShadowTimeout } from './shadowDb.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

let rejectReader = defaultRejectReader
let rejectCache = { at: 0, value: null }

async function defaultRejectReader() {
  if (!process.env.EDGE_CONFIG) return false
  const { get } = await import('@vercel/edge-config')
  const raw = await get('rejectStaleStatus')
  return raw === true || raw === 'true'
}

export function setRejectStaleReaderForTests(reader) {
  rejectReader = typeof reader === 'function' ? reader : defaultRejectReader
  rejectCache = { at: 0, value: null }
}

export function normalizeOperationId(value) {
  const id = String(value || '').trim()
  return UUID_RE.test(id) ? id.toLowerCase() : ''
}

export async function isRejectStaleStatusOn() {
  const now = Date.now()
  if (rejectCache.value != null && now - rejectCache.at < 15_000) return rejectCache.value
  try {
    const on = (await rejectReader()) === true
    rejectCache = { at: now, value: on }
    return on
  } catch (err) {
    console.warn('[jvisa-contract] rejectStaleStatus unread', err?.message || err)
    rejectCache = { at: now, value: false }
    return false
  }
}

export async function beginDispatchOperation({ kind, formId, applicantName }) {
  const operationId = crypto.randomUUID()
  let attempt = 1
  try {
    const rows = await withShadowTimeout(() => shadowQuery(
      `SELECT COALESCE(MAX(attempt), 0) AS attempt FROM operations WHERE form_id = $1 AND kind = $2`,
      [formId, kind],
    ), 1200)
    attempt = Number(rows?.[0]?.attempt || 0) + 1
  } catch {
    attempt = 1
  }
  try {
    await withShadowTimeout(async () => {
      await shadowQuery(
        `INSERT INTO operations (operation_id, kind, form_id, applicant_name, status, attempt, status_token_kind, enqueued_at, updated_at)
         VALUES ($1,$2,$3,$4,'enqueued',$5,$2,now(),now())
         ON CONFLICT (operation_id) DO NOTHING`,
        [operationId, kind, formId, String(applicantName || '').slice(0, 160) || null, attempt],
      )
      await shadowQuery(
        `INSERT INTO operation_attempts (attempt_id, operation_id, attempt_no, status)
         VALUES ($1,$2,$3,'enqueued')
         ON CONFLICT (operation_id, attempt_no) DO NOTHING`,
        [crypto.randomUUID(), operationId, attempt],
      )
      await shadowQuery(
        `INSERT INTO operation_events (operation_id, form_id, kind, status, source)
         VALUES ($1,$2,$3,'enqueued','portal')`,
        [operationId, formId, kind],
      )
    }, 1500)
  } catch (err) {
    console.warn('[jvisa-contract] operation record failed', {
      formId,
      kind,
      message: safeShadowMessage(err),
    })
  }
  return { operationId, attempt }
}

export function withOperationFields(post, operation) {
  return {
    ...post,
    operationId: operation.operationId,
    attempt: operation.attempt,
  }
}

function isOutOfOrder(current, next) {
  const cur = normalizeFillStatus(current)
  const wanted = normalizeFillStatus(next)
  if (!cur || !wanted || cur === wanted) return false
  if (wanted === 'finished_failure') return false
  if (cur === 'finished_success' || cur === 'sent_to_monday') return true
  const curRank = fillStatusRank(cur)
  const nextRank = fillStatusRank(wanted)
  if (curRank >= 0 && nextRank >= 0 && nextRank < curRank) return true
  return false
}

export async function classifyOperationStatus({ operationId, formId, kind, status }) {
  const id = normalizeOperationId(operationId)
  if (!id) return { present: false, stale: false, reason: '' }
  try {
    const rows = await withShadowTimeout(() => shadowQuery(
      `SELECT operation_id, form_id, kind, status FROM operations WHERE operation_id = $1`,
      [id],
    ), 1200)
    const op = rows?.[0]
    if (!op) return { present: true, stale: true, reason: 'unknown_operation' }
    if (String(op.form_id) !== String(formId) || String(op.kind) !== String(kind)) {
      return { present: true, stale: true, reason: 'operation_mismatch' }
    }
    const latest = await shadowQuery(
      `SELECT operation_id FROM operations WHERE form_id = $1 AND kind = $2 ORDER BY enqueued_at DESC LIMIT 1`,
      [formId, kind],
    )
    if (latest?.[0]?.operation_id && String(latest[0].operation_id) !== id) {
      return { present: true, stale: true, reason: 'not_latest_operation' }
    }
    if (isOutOfOrder(op.status, status)) {
      return { present: true, stale: true, reason: 'out_of_order' }
    }
    return { present: true, stale: false, reason: '' }
  } catch (err) {
    console.warn('[jvisa-contract] stale check failed', { formId, kind, message: safeShadowMessage(err) })
    return { present: true, stale: false, reason: 'check_failed' }
  }
}

export async function recordOperationStatus({ operationId, formId, kind, status, stale, reason }) {
  const id = normalizeOperationId(operationId)
  if (!id) return
  try {
    await withShadowTimeout(async () => {
      await shadowQuery(
        `INSERT INTO operation_events (operation_id, form_id, kind, status, source, stale, stale_reason)
         VALUES ($1,$2,$3,$4,'coordinator',$5,$6)`,
        [id, formId, kind, String(status || '').slice(0, 80), stale === true, reason || null],
      )
      if (!stale) {
        await shadowQuery(
          `UPDATE operations SET status = $2, updated_at = now() WHERE operation_id = $1`,
          [id, String(status || '').slice(0, 80)],
        )
      }
    }, 1200)
  } catch (err) {
    console.warn('[jvisa-contract] status record failed', { formId, kind, message: safeShadowMessage(err) })
  }
}

/**
 * @returns {Promise<null | { status: 409, body: object }>}
 * null means the caller should apply the status as today.
 */
export async function guardOperationStatus({ operationId, formId, kind, status }) {
  const verdict = await classifyOperationStatus({ operationId, formId, kind, status })
  if (!verdict.present) return null
  await recordOperationStatus({
    operationId,
    formId,
    kind,
    status,
    stale: verdict.stale,
    reason: verdict.reason,
  })
  if (!verdict.stale) return null
  const reject = await isRejectStaleStatusOn()
  console.warn('[jvisa-contract] would-reject', {
    formId,
    kind,
    operationId: normalizeOperationId(operationId),
    status,
    reason: verdict.reason,
    applied: !reject,
  })
  if (!reject) return null
  return {
    status: 409,
    body: { ok: false, error: 'stale_status', reason: verdict.reason },
  }
}

export async function readOperationStatus(operationId) {
  const id = normalizeOperationId(operationId)
  if (!id) return null
  const rows = await shadowQuery(
    `SELECT operation_id, kind, form_id, status, attempt, enqueued_at, updated_at
     FROM operations WHERE operation_id = $1`,
    [id],
  )
  const op = rows?.[0]
  if (!op) return null
  const events = await shadowQuery(
    `SELECT status, source, stale, stale_reason, created_at
     FROM operation_events WHERE operation_id = $1 ORDER BY id ASC`,
    [id],
  )
  return {
    operationId: op.operation_id,
    kind: op.kind,
    formId: op.form_id,
    status: op.status,
    attempt: op.attempt,
    enqueuedAt: op.enqueued_at,
    updatedAt: op.updated_at,
    events: (events || []).map((event) => ({
      status: event.status,
      source: event.source,
      stale: event.stale === true,
      reason: event.stale_reason || '',
      at: event.created_at,
    })),
  }
}
