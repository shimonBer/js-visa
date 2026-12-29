/**
 * Read-only comparison of S3/Blob form records against Postgres shadow rows.
 */
import crypto from 'node:crypto'

import { getFormObject, listFormObjects } from './formObjectStore.js'
import { readStatusIndex } from './formStatusIndex.js'
import { applicationRecordFromSave, fillStatusFromIndexRow } from './shadowWrite.js'
import { pathnameMatchesFormId } from './ds160SubmittedPdfs.js'
import { safeShadowMessage, shadowQuery } from './shadowDb.js'

const PREFIX = 'forms/'
const KEY_FIELDS = ['pathname', 'isComplete', 'hasTranslation', 'payloadSha256', 'fillStatus']

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

async function listAllForms() {
  const out = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: PREFIX, cursor, limit: 1000 })
    for (const blob of page.blobs || []) out.push(blob)
    hasMore = Boolean(page.hasMore)
    cursor = page.cursor
  }
  return out
}

function fillStatusOf(row) {
  return fillStatusFromIndexRow(row)
}

function statusRowForForm(index, formId, pathname) {
  if (index?.[pathname]) return index[pathname]
  for (const [path, row] of Object.entries(index || {})) {
    if (pathnameMatchesFormId(path, formId) || path === `forms/${formId}.json`) return row
  }
  return null
}

function chooseCanonical(copies, dbPathname, index) {
  const byDb = copies.find((copy) => copy.pathname === dbPathname)
  if (byDb) return byDb
  const indexed = copies.find((copy) => index?.[copy.pathname])
  if (indexed) return indexed
  return copies[0]
}

export async function buildReconciliationReport() {
  const startedAt = new Date().toISOString()
  const [blobs, index, dbRows] = await Promise.all([
    listAllForms(),
    readStatusIndex(),
    shadowQuery(`SELECT form_id, pathname, is_complete, has_translation, payload_sha256, fill_status, deleted_at FROM applications`),
  ])
  const dbById = new Map()
  for (const row of dbRows || []) {
    if (row.deleted_at) continue
    dbById.set(row.form_id, row)
  }

  const missingInDb = []
  const mismatches = []
  const duplicateCopies = []
  let compared = 0
  let storeReadFailures = 0
  const copiesById = new Map()

  for (const blob of blobs) {
    const pathname = blob.pathname
    let payload = null
    try {
      const result = await getFormObject(pathname)
      if (result?.statusCode === 200 && result.stream) {
        payload = JSON.parse(await streamToUtf8(result.stream))
      }
    } catch {
      storeReadFailures += 1
      continue
    }
    const record = applicationRecordFromSave(pathname, payload)
    if (!record) continue
    const list = copiesById.get(record.formId) || []
    list.push({ ...record, uploadedAt: blob.uploadedAt || null })
    copiesById.set(record.formId, list)
  }

  for (const [formId, copies] of copiesById) {
    compared += 1
    const db = dbById.get(formId)
    const canonical = chooseCanonical(copies, db?.pathname, index)
    if (copies.length > 1) {
      duplicateCopies.push({
        formId,
        keptPathname: canonical.pathname,
        extraPathnames: copies.filter((copy) => copy.pathname !== canonical.pathname).map((copy) => copy.pathname),
      })
    }
    if (!db) {
      missingInDb.push({ formId, pathname: canonical.pathname })
      continue
    }
    dbById.delete(formId)
    const storeView = {
      pathname: canonical.pathname,
      isComplete: canonical.isComplete,
      hasTranslation: canonical.hasTranslation,
      payloadSha256: canonical.payloadSha256,
      fillStatus: fillStatusOf(statusRowForForm(index, formId, canonical.pathname)),
    }
    const dbView = {
      pathname: db.pathname,
      isComplete: db.is_complete === true,
      hasTranslation: db.has_translation === true,
      payloadSha256: db.payload_sha256,
      fillStatus: fillStatusOf({ fillStatus: db.fill_status }),
    }
    const fields = KEY_FIELDS.filter((field) => String(storeView[field] ?? '') !== String(dbView[field] ?? ''))
    if (fields.length) mismatches.push({ formId, fields })
  }

  const extraInDb = [...dbById.keys()].map((formId) => ({ formId }))
  const tableCounts = {}
  for (const table of [
    'application_revisions',
    'traveler_groups',
    'monday_links',
    'inbox_events',
    'document_versions',
    'upload_intents',
    'operation_attempts',
    'outbox',
    'submissions',
    'applicant_links',
    'documents',
  ]) {
    try {
      const rows = await shadowQuery(`SELECT COUNT(*)::int AS n FROM ${table}`)
      tableCounts[table] = Number(rows?.[0]?.n || 0)
    } catch {
      tableCounts[table] = null
    }
  }
  const missingRevisions = []
  try {
    const revRows = await shadowQuery(
      `SELECT a.form_id FROM applications a
       LEFT JOIN application_revisions r ON r.form_id = a.form_id
       WHERE a.deleted_at IS NULL AND r.form_id IS NULL
       LIMIT 200`,
    )
    for (const row of revRows || []) missingRevisions.push({ formId: row.form_id })
  } catch {
    /* table may not exist yet */
  }
  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    sourceOfTruth: 's3-or-blob',
    counts: {
      storeForms: blobs.length,
      compared,
      dbApplications: (dbRows || []).filter((row) => !row.deleted_at).length,
      missingInDb: missingInDb.length,
      extraInDb: extraInDb.length,
      mismatches: mismatches.length,
      duplicateCopies: duplicateCopies.length,
      storeReadFailures,
      missingRevisions: missingRevisions.length,
      tables: tableCounts,
    },
    missingInDb: missingInDb.slice(0, 200),
    extraInDb: extraInDb.slice(0, 200),
    mismatches: mismatches.slice(0, 200),
    duplicateCopies: duplicateCopies.slice(0, 200),
    missingRevisions,
    reportId: crypto.randomUUID(),
  }
  return report
}

export async function runAndStoreReconciliation() {
  const report = await buildReconciliationReport()
  await shadowQuery(
    `INSERT INTO reconciliation_reports (report) VALUES ($1::jsonb)`,
    [JSON.stringify(report)],
  )
  console.log('[jvisa-reconcile]', {
    compared: report.counts.compared,
    missingInDb: report.counts.missingInDb,
    mismatches: report.counts.mismatches,
  })
  return report
}

export async function readLatestReconciliationReport() {
  const rows = await shadowQuery(
    `SELECT id, created_at, report FROM reconciliation_reports ORDER BY id DESC LIMIT 1`,
  )
  const row = rows?.[0]
  if (!row) return null
  return {
    id: row.id,
    createdAt: row.created_at,
    report: typeof row.report === 'string' ? JSON.parse(row.report) : row.report,
  }
}

export function reconcileError(err) {
  return safeShadowMessage(err)
}
