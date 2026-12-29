/**
 * Postgres copy of the staff list and status badges.
 * S3/Blob stays the write source of truth. These rows are updated after each
 * store write so a later DB read can see that write.
 */
import { listFormObjects, getFormObject, statFormObject } from './formObjectStore.js'
import { readStatusIndex, pipelineSnapshot, readApplicantFillStatus } from './formStatusIndex.js'
import { parseListEntry } from './formListParse.js'
import { mergeListedForm } from './formListMerge.js'
import { compareFormsByLastModifiedDesc } from './formTimestamps.js'
import { decorateFormsWithAgents } from './performingAgent.js'
import { pathnameMatchesFormId } from './ds160SubmittedPdfs.js'
import { isDbShadowWriteOn } from './shadowFlags.js'
import { safeShadowMessage, shadowQuery, shadowTransaction, withShadowTimeout } from './shadowDb.js'
import { scheduleAuthBackground } from './authBackground.js'
import { readListMode } from './readListFlags.js'

const LIST_SYNC_TIMEOUT_MS = 2000
const LIST_READ_TIMEOUT_MS = 2000
const FORM_PREFIX = 'forms/'

function iso(value) {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? String(value) : new Date(ms).toISOString()
}

function statusObject(value) {
  if (!value) return null
  if (typeof value === 'string') {
    try { return JSON.parse(value) } catch { return null }
  }
  return typeof value === 'object' ? value : null
}

async function syncFormRow(pathname, body) {
  const parsed = parseListEntry(pathname)
  // The list shows the store object's LastModified, not the clock time of this write.
  const stat = await statFormObject(pathname)
  const uploadedAt = stat?.uploadedAt ? iso(stat.uploadedAt) : new Date().toISOString()
  const size = Number.isFinite(stat?.size)
    ? stat.size
    : Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body ?? ''))
  await shadowQuery(
    `INSERT INTO application_read_rows (
       pathname, form_id, in_list, display_name, uploaded_at, size_bytes, deleted_at, updated_at
     ) VALUES ($1,$2,true,$3,$4,$5,NULL,now())
     ON CONFLICT (pathname) DO UPDATE SET
       form_id = EXCLUDED.form_id,
       in_list = true,
       display_name = EXCLUDED.display_name,
       uploaded_at = EXCLUDED.uploaded_at,
       size_bytes = EXCLUDED.size_bytes,
       deleted_at = NULL,
       updated_at = now()`,
    [pathname, parsed.formId || null, parsed.displayName || null, uploadedAt, size],
  )
}

async function syncStatusIndex(index) {
  const entries = Object.entries(index || {}).filter(([pathname]) => pathname.startsWith(FORM_PREFIX))
  const statements = [
    [`UPDATE application_read_rows SET status_row = NULL, updated_at = now() WHERE status_row IS NOT NULL`, []],
  ]
  for (const [pathname, row] of entries) {
    const parsed = parseListEntry(pathname)
    statements.push([
      `INSERT INTO application_read_rows (pathname, form_id, in_list, display_name, status_row, deleted_at, updated_at)
       VALUES ($1,$2,false,$3,$4::jsonb,NULL,now())
       ON CONFLICT (pathname) DO UPDATE SET
         form_id = COALESCE(application_read_rows.form_id, EXCLUDED.form_id),
         status_row = EXCLUDED.status_row,
         deleted_at = NULL,
         updated_at = now()`,
      [pathname, parsed.formId || null, parsed.displayName || null, JSON.stringify(row || {})],
    ])
  }
  await shadowTransaction(statements)
}

async function markDeleted(pathname) {
  await shadowQuery(
    `UPDATE application_read_rows
     SET in_list = false, deleted_at = now(), updated_at = now()
     WHERE pathname = $1`,
    [pathname],
  )
}

/** Awaited after the S3/Blob write. A failure is logged and does not fail the write. */
export async function syncListProjectionAfterWrite(pathname, body) {
  const path = String(pathname || '')
  try {
    if (!(await isDbShadowWriteOn())) return
    await withShadowTimeout(async () => {
      if (path === 'forms-meta/status.json') {
        const parsed = typeof body === 'string' ? JSON.parse(body) : body
        await syncStatusIndex(parsed)
        return
      }
      if (path.startsWith(FORM_PREFIX) && path.endsWith('.json')) await syncFormRow(path, body)
    }, LIST_SYNC_TIMEOUT_MS)
  } catch (err) {
    console.warn('[jvisa-list-sync] write sync failed', { message: safeShadowMessage(err) })
  }
}

export async function syncListProjectionAfterDelete(pathname) {
  const path = String(pathname || '')
  if (!path.startsWith(FORM_PREFIX)) return
  try {
    if (!(await isDbShadowWriteOn())) return
    await withShadowTimeout(() => markDeleted(path), LIST_SYNC_TIMEOUT_MS)
  } catch (err) {
    console.warn('[jvisa-list-sync] delete sync failed', { message: safeShadowMessage(err) })
  }
}

export async function rebuildListProjectionFromStore() {
  const index = await readStatusIndex()
  const files = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: FORM_PREFIX, cursor, limit: 1000 })
    for (const blob of page.blobs || []) files.push(blob)
    hasMore = Boolean(page.hasMore)
    cursor = page.cursor
  }
  await shadowQuery(`UPDATE application_read_rows SET in_list = false, deleted_at = COALESCE(deleted_at, now()), updated_at = now()`)
  for (const blob of files) {
    const parsed = parseListEntry(blob.pathname)
    await shadowQuery(
      `INSERT INTO application_read_rows (
         pathname, form_id, in_list, display_name, uploaded_at, size_bytes, deleted_at, updated_at
       ) VALUES ($1,$2,true,$3,$4,$5,NULL,now())
       ON CONFLICT (pathname) DO UPDATE SET
         form_id = EXCLUDED.form_id,
         in_list = true,
         display_name = EXCLUDED.display_name,
         uploaded_at = EXCLUDED.uploaded_at,
         size_bytes = EXCLUDED.size_bytes,
         deleted_at = NULL,
         updated_at = now()`,
      [
        blob.pathname,
        parsed.formId || null,
        parsed.displayName || null,
        iso(blob.uploadedAt),
        Number.isFinite(blob.size) ? blob.size : null,
      ],
    )
  }
  await syncStatusIndex(index)
  return { ok: true, files: files.length, statusRows: Object.keys(index || {}).length }
}

async function readProjectionRows() {
  return shadowQuery(
    `SELECT pathname, form_id, in_list, display_name, uploaded_at, size_bytes, status_row
     FROM application_read_rows
     WHERE deleted_at IS NULL AND (in_list = true OR status_row IS NOT NULL)`,
  )
}

export async function readDbFormList() {
  const rows = await readProjectionRows()
  const listed = (rows || []).filter((row) => row.in_list === true)
  if (!listed.length) {
    const err = new Error('list projection empty')
    err.code = 'LIST_PROJECTION_EMPTY'
    throw err
  }
  const statusIndex = {}
  for (const row of rows || []) {
    const status = statusObject(row.status_row)
    if (status) statusIndex[row.pathname] = status
  }
  const forms = listed.map((row) => mergeListedForm({
    pathname: row.pathname,
    displayName: row.display_name || parseListEntry(row.pathname).displayName,
    formId: row.form_id || parseListEntry(row.pathname).formId,
    uploadedAt: iso(row.uploaded_at),
    size: row.size_bytes ?? null,
  }, statusIndex[row.pathname]))
  forms.sort(compareFormsByLastModifiedDesc)
  return { forms: await decorateFormsWithAgents(forms) }
}

export async function readDbPipeline() {
  const rows = await shadowQuery(
    `SELECT pathname, status_row FROM application_read_rows
     WHERE deleted_at IS NULL AND status_row IS NOT NULL AND pathname LIKE 'forms/%'`,
  )
  const index = {}
  for (const row of rows || []) index[row.pathname] = statusObject(row.status_row) || {}
  if (!Object.keys(index).length) {
    const err = new Error('status projection empty')
    err.code = 'LIST_PROJECTION_EMPTY'
    throw err
  }
  return { statuses: pipelineSnapshot(index) }
}

export async function readDbFillStatus(formId) {
  const id = String(formId || '').trim()
  const rows = await shadowQuery(
    `SELECT pathname, status_row, in_list FROM application_read_rows
     WHERE deleted_at IS NULL AND in_list = true`,
  )
  const index = {}
  for (const row of rows || []) {
    const status = statusObject(row.status_row)
    if (status) index[row.pathname] = status
  }
  let pathname = null
  for (const path of Object.keys(index)) {
    if (pathnameMatchesFormId(path, id)) {
      pathname = path
      break
    }
  }
  if (!pathname) {
    const match = (rows || []).find((row) => pathnameMatchesFormId(row.pathname, id))
    pathname = match?.pathname || null
  }
  if (!pathname) return null
  const row = index[pathname] || {}
  const { resolveShownFillStatus, signupStatusFields, i94StatusFields, paymentStatusFields } = await import('./applicantFillStatus.js')
  const fillStatus = resolveShownFillStatus(row)
  return {
    fillStatus,
    fillStatusAt: row.fillStatusAt || null,
    fillDetail: fillStatus === 'finished_failure' ? String(row.fillDetail || '') : '',
    ...signupStatusFields(row),
    ...i94StatusFields(row),
    ...paymentStatusFields(row),
  }
}

function fieldDiffs(left, right, prefix = '') {
  const fields = []
  const keys = new Set([...Object.keys(left || {}), ...Object.keys(right || {})])
  for (const key of keys) {
    const a = left?.[key]
    const b = right?.[key]
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) {
      fields.push(...fieldDiffs(a, b, prefix ? `${prefix}.${key}` : key))
      continue
    }
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) fields.push(prefix ? `${prefix}.${key}` : key)
  }
  return fields
}

export function diffListResponses(storeBody, dbBody) {
  const diffs = []
  const storeForms = storeBody?.forms || []
  const dbForms = dbBody?.forms || []
  if (storeForms.length !== dbForms.length) {
    diffs.push({ formId: null, fields: ['forms.length'] })
  }
  const dbByPath = new Map(dbForms.map((form) => [form.pathname, form]))
  for (const form of storeForms) {
    const other = dbByPath.get(form.pathname)
    if (!other) {
      diffs.push({ formId: form.formId || null, fields: ['missingInDb'] })
      continue
    }
    const fields = fieldDiffs(form, other).filter((field) => field !== 'pathname')
    if (fields.length) diffs.push({ formId: form.formId || null, fields })
  }
  for (const form of dbForms) {
    if (!storeForms.some((row) => row.pathname === form.pathname)) {
      diffs.push({ formId: form.formId || null, fields: ['extraInDb'] })
    }
  }
  return diffs
}

export function scheduleListCompare(kind, storeBody, formId = null) {
  scheduleAuthBackground(async () => {
    const started = Date.now()
    try {
      const dbRaw = kind === 'pipeline'
        ? await readDbPipeline()
        : kind === 'fillStatus'
          ? await readDbFillStatus(formId)
          : await readDbFormList()
      const dbBody = kind === 'fillStatus' ? (dbRaw || { found: false }) : dbRaw
      const diffs = kind === 'list'
        ? diffListResponses(storeBody, dbBody)
        : fieldDiffs(storeBody, dbBody).map((field) => ({ formId: formId || null, fields: [field] }))
      console.log('[jvisa-read-compare]', JSON.stringify({
        kind,
        dbMs: Date.now() - started,
        diffCount: diffs.length,
        diffs: diffs.slice(0, 40),
      }))
    } catch (err) {
      console.warn('[jvisa-read-compare] failed', { kind, message: safeShadowMessage(err) })
    }
  })
}

export async function readListFromDbOrFallback(kind, fallback, formId) {
  const mode = await readListMode()
  if (mode === 'off') return { mode, source: 'store', body: await fallback() }
  if (mode === 'compare') {
    const body = await fallback()
    scheduleListCompare(kind, body, formId)
    return { mode, source: 'store', body }
  }
  const started = Date.now()
  try {
    const body = await withShadowTimeout(() => {
      if (kind === 'pipeline') return readDbPipeline()
      if (kind === 'fillStatus') return readDbFillStatus(formId)
      return readDbFormList()
    }, LIST_READ_TIMEOUT_MS)
    console.log('[jvisa-list-timing]', JSON.stringify({ kind, source: 'db', ms: Date.now() - started }))
    return { mode, source: 'db', body }
  } catch (err) {
    console.warn('[jvisa-read-list] db read failed, serving store', { kind, message: safeShadowMessage(err) })
    const body = await fallback()
    return { mode, source: 'store-fallback', body }
  }
}

export async function compareListSources() {
  const s3Started = Date.now()
  const index = await readStatusIndex()
  const files = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: FORM_PREFIX, cursor, limit: 1000 })
    for (const blob of page.blobs || []) {
      const parsed = parseListEntry(blob.pathname)
      files.push({
        pathname: blob.pathname,
        displayName: parsed.displayName,
        formId: parsed.formId,
        uploadedAt: blob.uploadedAt?.toISOString?.() ?? blob.uploadedAt ?? null,
        size: blob.size,
      })
    }
    hasMore = Boolean(page.hasMore)
    cursor = page.cursor
  }
  const storeForms = files.map((file) => mergeListedForm(file, index[file.pathname]))
  storeForms.sort(compareFormsByLastModifiedDesc)
  const storeList = { forms: await decorateFormsWithAgents(storeForms) }
  const storePipeline = { statuses: pipelineSnapshot(index) }
  const s3Ms = Date.now() - s3Started

  const dbStarted = Date.now()
  const dbList = await readDbFormList()
  const dbPipeline = await readDbPipeline()
  const dbMs = Date.now() - dbStarted

  const { loadPermissions } = await import('./permissions.js')
  const loaded = await loadPermissions()
  const permissionLevels = ['ADMIN', 'AGENT'].map((role) => ({
    role,
    casesRead: loaded.ok ? loaded.policy?.[role]?.casesRead === true : null,
    listFiltered: false,
  }))

  const listDiffs = diffListResponses(storeList, dbList)
  const pipelineFields = fieldDiffs(storePipeline, dbPipeline)
  return {
    ok: true,
    s3Ms,
    dbMs,
    storeForms: storeList.forms.length,
    dbForms: dbList.forms.length,
    permissionLevels,
    listDiffs: listDiffs.slice(0, 100),
    pipelineDiffFields: pipelineFields.slice(0, 40),
    match: listDiffs.length === 0 && pipelineFields.length === 0,
  }
}

export { readApplicantFillStatus, getFormObject }
