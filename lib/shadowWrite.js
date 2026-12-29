/**
 * Best-effort Postgres copies after S3/Blob already succeeded.
 * Failures never change the user-facing result.
 */
import crypto from 'node:crypto'

import { isDbShadowWriteOn } from './shadowFlags.js'
import { safeShadowMessage, shadowQuery, withShadowTimeout, writeAuditEvent } from './shadowDb.js'
import { shadowFormGraph } from './shadowPhase2.js'
import { resolveShownFillStatus } from './applicantFillStatus.js'

const FORM_PREFIX = 'forms/'

function asIso(value) {
  const raw = String(value || '').trim()
  if (!raw) return null
  const ms = Date.parse(raw)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

function formIdFromPathname(pathname) {
  const base = String(pathname || '').split('/').pop() || ''
  const inner = base.replace(/\.json$/i, '')
  const uuid = inner.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)
  if (uuid) return uuid[1]
  return inner.slice(0, 120)
}

export function applicationRecordFromSave(pathname, body) {
  const path = String(pathname || '').trim()
  if (!path.startsWith(FORM_PREFIX) || !path.endsWith('.json')) return null
  let payload
  try {
    payload = typeof body === 'string' ? JSON.parse(body) : body
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {}
  const formId = String(data.formUUID || payload.formId || formIdFromPathname(path) || '').trim().slice(0, 120)
  if (!formId) return null
  const json = typeof body === 'string' ? body : JSON.stringify(payload)
  const display = [data.firstName, data.lastName].map((part) => String(part || '').trim()).filter(Boolean).join(' ')
  return {
    formId,
    pathname: path,
    displayName: display.slice(0, 160) || null,
    parentId: String(data.parentId || '').trim().slice(0, 80) || null,
    mondayItemId: String(data.mondayItemId || '').trim().slice(0, 80) || null,
    isComplete: payload.completeness?.isComplete === true,
    missingCount: Array.isArray(payload.completeness?.missingFields)
      ? payload.completeness.missingFields.length
      : (Number.isInteger(payload.completeness?.missingCount) ? payload.completeness.missingCount : null),
    hasTranslation: Boolean(String(payload.translation?.translated || '').trim()),
    payloadSha256: crypto.createHash('sha256').update(json).digest('hex'),
    createdAt: asIso(payload.createdAt),
    updatedAt: asIso(payload.updatedAt) || new Date().toISOString(),
    documents: Array.isArray(payload.s3Documents) ? payload.s3Documents : [],
  }
}

async function upsertApplication(record) {
  await shadowQuery(
    `INSERT INTO applications (
        form_id, pathname, display_name, parent_id, monday_item_id,
        is_complete, missing_count, has_translation, payload_sha256,
        created_at, updated_at, deleted_at, shadow_written_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,now())
      ON CONFLICT (form_id) DO UPDATE SET
        pathname = EXCLUDED.pathname,
        display_name = COALESCE(EXCLUDED.display_name, applications.display_name),
        parent_id = EXCLUDED.parent_id,
        monday_item_id = COALESCE(EXCLUDED.monday_item_id, applications.monday_item_id),
        is_complete = EXCLUDED.is_complete,
        missing_count = EXCLUDED.missing_count,
        has_translation = EXCLUDED.has_translation,
        payload_sha256 = EXCLUDED.payload_sha256,
        created_at = COALESCE(applications.created_at, EXCLUDED.created_at),
        updated_at = EXCLUDED.updated_at,
        deleted_at = NULL,
        shadow_written_at = now()`,
    [
      record.formId,
      record.pathname,
      record.displayName,
      record.parentId,
      record.mondayItemId,
      record.isComplete,
      record.missingCount,
      record.hasTranslation,
      record.payloadSha256,
      record.createdAt,
      record.updatedAt,
    ],
  )
}

async function upsertDocumentMeta(formId, doc) {
  const key = String(doc?.key || '').trim()
  if (!key || key.includes('..') || key.length > 920) return
  const fileName = key.includes('/') ? key.slice(key.lastIndexOf('/') + 1) : key
  await shadowQuery(
    `INSERT INTO documents (object_key, form_id, file_name, content_type, size_bytes, bucket, uploaded_at, deleted_at)
     VALUES ($1,$2,$3,$4,$5,$6,now(),NULL)
     ON CONFLICT (object_key) DO UPDATE SET
       form_id = EXCLUDED.form_id,
       file_name = EXCLUDED.file_name,
       bucket = COALESCE(EXCLUDED.bucket, documents.bucket),
       deleted_at = NULL`,
    [
      key.slice(0, 920),
      String(formId).slice(0, 120),
      fileName.slice(0, 180),
      null,
      null,
      doc?.bucket ? String(doc.bucket).slice(0, 80) : null,
    ],
  )
}

async function runShadow(label, formId, work) {
  try {
    if (!(await isDbShadowWriteOn())) return
    await withShadowTimeout(work)
  } catch (err) {
    const message = safeShadowMessage(err)
    console.warn(`[jvisa-shadow] ${label} failed`, { formId: formId || null, message })
    try {
      if (await isDbShadowWriteOn()) {
        await withShadowTimeout(() => writeAuditEvent({ kind: label, formId, message }), 800)
      }
    } catch {
      /* audit is best-effort */
    }
  }
}

export function fillStatusFromIndexRow(row) {
  return resolveShownFillStatus(row || {})
}

async function statusRowForForm(formId, pathname) {
  const { readStatusIndex } = await import('./formStatusIndex.js')
  const { pathnameMatchesFormId } = await import('./ds160SubmittedPdfs.js')
  const index = await readStatusIndex()
  if (index[pathname]) return index[pathname]
  for (const [path, row] of Object.entries(index || {})) {
    if (pathnameMatchesFormId(path, formId) || path === `forms/${formId}.json`) return row
  }
  return null
}

/** Copy pipeline statuses from the status index. Form JSON does not store fillStatus. */
export async function shadowApplicationStatus(formId, pathname) {
  const id = String(formId || '').trim()
  if (!id) return
  await runShadow('form-status', id, async () => {
    const row = await statusRowForForm(id, pathname)
    await shadowQuery(
      `UPDATE applications SET
         fill_status = $2,
         i94_status = $3,
         signup_status = $4,
         payment_status = $5,
         shadow_written_at = now()
       WHERE form_id = $1`,
      [
        id,
        fillStatusFromIndexRow(row),
        row?.i94Status ? String(row.i94Status).slice(0, 80) : null,
        row?.signupStatus ? String(row.signupStatus).slice(0, 80) : null,
        row?.paymentStatus ? String(row.paymentStatus).slice(0, 80) : null,
      ],
    )
  })
}

export async function shadowFormSave(pathname, body) {
  const record = applicationRecordFromSave(pathname, body)
  if (!record) return
  await runShadow('form-save', record.formId, async () => {
    await upsertApplication(record)
    for (const doc of record.documents) {
      await upsertDocumentMeta(record.formId, doc)
    }
  })
  await shadowApplicationStatus(record.formId, record.pathname)
  await shadowFormGraph(pathname, body)
}

export async function shadowFormDelete(pathname) {
  const path = String(pathname || '').trim()
  if (!path.startsWith(FORM_PREFIX)) return
  const formId = formIdFromPathname(path)
  await runShadow('form-delete', formId, async () => {
    await shadowQuery(
      `UPDATE applications SET deleted_at = now(), shadow_written_at = now()
       WHERE pathname = $1 OR form_id = $2`,
      [path, formId],
    )
  })
}

export async function shadowDocumentUpload({ formId, fileName, contentType, sizeBytes, bucket, key }) {
  const id = String(formId || '').trim()
  const objectKey = String(key || '').trim()
  if (!id || !objectKey) return
  await runShadow('document-upload', id, async () => {
    await shadowQuery(
      `INSERT INTO documents (object_key, form_id, file_name, content_type, size_bytes, bucket, uploaded_at, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,now(),NULL)
       ON CONFLICT (object_key) DO UPDATE SET
         form_id = EXCLUDED.form_id,
         file_name = EXCLUDED.file_name,
         content_type = EXCLUDED.content_type,
         size_bytes = EXCLUDED.size_bytes,
         bucket = EXCLUDED.bucket,
         uploaded_at = now(),
         deleted_at = NULL`,
      [
        objectKey.slice(0, 920),
        id.slice(0, 120),
        String(fileName || '').slice(0, 180),
        contentType ? String(contentType).slice(0, 120) : null,
        Number.isFinite(sizeBytes) ? sizeBytes : null,
        bucket ? String(bucket).slice(0, 80) : null,
      ],
    )
  })
}

const STATUS_KIND = {
  fillStatus: 'ds160',
  i94Status: 'i94',
  signupStatus: 'visa_account',
  paymentStatus: 'payment',
}

export async function shadowTranslateStatus({ formId, status }) {
  const id = String(formId || '').trim()
  const nextStatus = String(status || '').trim().slice(0, 80)
  if (!id || !nextStatus) return
  await runShadow('translate-status', id, async () => {
    const latest = await shadowQuery(
      `SELECT operation_id FROM operations WHERE form_id = $1 AND kind = $2 ORDER BY enqueued_at DESC LIMIT 1`,
      [id, 'translate'],
    )
    const operationId = latest?.[0]?.operation_id || null
    await shadowQuery(
      `INSERT INTO operation_events (operation_id, form_id, kind, status, source)
       VALUES ($1,$2,$3,$4,$5)`,
      [operationId, id, 'translate', nextStatus, 'coordinator'],
    )
    if (operationId) {
      await shadowQuery(
        `UPDATE operations SET status = $2, updated_at = now() WHERE operation_id = $1`,
        [operationId, nextStatus],
      )
    }
  })
}

export async function shadowStatusUpdate({ formId, field, status }) {
  const id = String(formId || '').trim()
  const column = {
    fillStatus: 'fill_status',
    i94Status: 'i94_status',
    signupStatus: 'signup_status',
    paymentStatus: 'payment_status',
  }[field]
  const kind = STATUS_KIND[field]
  if (!id || !column || !kind) return
  const nextStatus = String(status || '').trim().slice(0, 80)
  await runShadow('status-update', id, async () => {
    await shadowQuery(
      `UPDATE applications SET ${column} = $2, shadow_written_at = now() WHERE form_id = $1`,
      [id, nextStatus || null],
    )
    const latest = await shadowQuery(
      `SELECT operation_id FROM operations WHERE form_id = $1 AND kind = $2 ORDER BY enqueued_at DESC LIMIT 1`,
      [id, kind],
    )
    const operationId = latest?.[0]?.operation_id || latest?.rows?.[0]?.operation_id || null
    await shadowQuery(
      `INSERT INTO operation_events (operation_id, form_id, kind, status, source)
       VALUES ($1,$2,$3,$4,$5)`,
      [operationId, id, kind, nextStatus || 'unknown', 'coordinator'],
    )
    if (operationId && nextStatus) {
      await shadowQuery(
        `UPDATE operations SET status = $2, updated_at = now() WHERE operation_id = $1`,
        [operationId, nextStatus],
      )
    }
  })
}
