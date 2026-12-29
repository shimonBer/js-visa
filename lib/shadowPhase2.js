/**
 * Phase 2A shadow copies for the remaining design tables.
 * Called only after the live S3/Blob write succeeded. Never throws to callers.
 */
import crypto from 'node:crypto'

import { isDbShadowWriteOn } from './shadowFlags.js'
import { safeShadowMessage, shadowQuery, withShadowTimeout, writeAuditEvent } from './shadowDb.js'

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

function parsePayload(body) {
  try {
    const payload = typeof body === 'string' ? JSON.parse(body) : body
    return payload && typeof payload === 'object' ? payload : null
  } catch {
    return null
  }
}

function revisionAnswers(payload) {
  const copy = { ...payload }
  delete copy.guestToken
  return copy
}

async function runShadow(label, formId, work) {
  try {
    if (!(await isDbShadowWriteOn())) return
    await withShadowTimeout(work, 2500)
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

export async function shadowFormGraph(pathname, body) {
  const payload = parsePayload(body)
  if (!payload) return
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {}
  const formId = String(data.formUUID || payload.formId || '').trim().slice(0, 120)
  if (!formId) return
  const json = typeof body === 'string' ? body : JSON.stringify(payload)
  const sha = crypto.createHash('sha256').update(json).digest('hex')
  await runShadow('form-graph', formId, async () => {
    const existing = await shadowQuery(
      `SELECT revision_no FROM application_revisions WHERE form_id = $1 AND payload_sha256 = $2 LIMIT 1`,
      [formId, sha],
    )
    let revisionNo = existing?.[0]?.revision_no
    if (!revisionNo) {
      const maxRows = await shadowQuery(
        `SELECT COALESCE(MAX(revision_no), 0) AS revision_no FROM application_revisions WHERE form_id = $1`,
        [formId],
      )
      revisionNo = Number(maxRows?.[0]?.revision_no || 0) + 1
      await shadowQuery(
        `INSERT INTO application_revisions (revision_id, form_id, revision_no, answers, payload_sha256)
         VALUES ($1,$2,$3,$4::jsonb,$5)
         ON CONFLICT (form_id, revision_no) DO NOTHING`,
        [crypto.randomUUID(), formId, revisionNo, JSON.stringify(revisionAnswers(payload)), sha],
      )
    }
    const parentId = String(data.parentId || '').trim().slice(0, 80)
    const groupId = parentId || (data.familyShell === true ? formId : '')
    await shadowQuery(
      `UPDATE applications SET current_revision_no = $2, group_id = $3, shadow_written_at = now() WHERE form_id = $1`,
      [formId, revisionNo, groupId || null],
    )
    if (!parentId && data.familyShell === true) {
      await shadowQuery(
        `INSERT INTO traveler_groups (group_id, parent_form_id, monday_item_id, group_name, updated_at)
         VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (group_id) DO UPDATE SET
           monday_item_id = COALESCE(EXCLUDED.monday_item_id, traveler_groups.monday_item_id),
           group_name = COALESCE(EXCLUDED.group_name, traveler_groups.group_name),
           updated_at = now()`,
        [formId, formId, String(data.mondayItemId || '').trim() || null, String(payload.groupName || '').trim() || null],
      )
    }
    if (parentId) {
      await shadowQuery(
        `INSERT INTO traveler_groups (group_id, parent_form_id, updated_at)
         VALUES ($1,$1,now())
         ON CONFLICT (group_id) DO NOTHING`,
        [parentId],
      )
    }
    const mondayItemId = String(data.mondayItemId || '').trim()
    if (mondayItemId) {
      const boardId = String(data.mondayBoardId || data.mondaySubitemBoardId || '').trim()
      const linkKind = parentId ? 'subitem' : (data.familyShell === true ? 'group' : 'item')
      await shadowQuery(
        `INSERT INTO monday_links (link_id, board_id, item_id, link_kind, form_id, group_id, item_url, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (board_id, item_id, link_kind) DO UPDATE SET
           form_id = EXCLUDED.form_id,
           group_id = COALESCE(EXCLUDED.group_id, monday_links.group_id),
           item_url = COALESCE(EXCLUDED.item_url, monday_links.item_url),
           updated_at = now()`,
        [
          `${boardId}:${mondayItemId}:${linkKind}`,
          boardId,
          mondayItemId,
          linkKind,
          formId,
          groupId || null,
          String(data.mondayItemUrl || '').trim() || null,
        ],
      )
    }
    const guestToken = String(payload.guestToken || '').trim()
    if (guestToken) {
      await shadowQuery(
        `INSERT INTO applicant_links (link_id, form_id, token_hash, purpose)
         VALUES ($1,$2,$3,'guest_fill')
         ON CONFLICT (token_hash) DO UPDATE SET form_id = EXCLUDED.form_id, revoked_at = NULL`,
        [crypto.randomUUID(), formId, hashToken(guestToken)],
      )
    }
    const submissions = Array.isArray(payload.submissions) ? payload.submissions : []
    for (let i = 0; i < submissions.length; i += 1) {
      const row = submissions[i] && typeof submissions[i] === 'object' ? submissions[i] : {}
      const cycle = Number.isInteger(row.round) ? row.round : i + 1
      await shadowQuery(
        `INSERT INTO submissions (submission_id, form_id, cycle_no, revision_no, status, opened_at)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6::timestamptz, now()))
         ON CONFLICT (form_id, cycle_no) DO UPDATE SET
           status = EXCLUDED.status,
           revision_no = COALESCE(EXCLUDED.revision_no, submissions.revision_no)`,
        [
          crypto.randomUUID(),
          formId,
          cycle,
          revisionNo,
          String(row.status || 'recorded').slice(0, 40),
          row.at || row.submittedAt || null,
        ],
      )
    }
    for (const doc of Array.isArray(payload.s3Documents) ? payload.s3Documents : []) {
      const key = String(doc?.key || '').trim()
      if (!key) continue
      await shadowQuery(
        `INSERT INTO document_versions (version_id, form_id, object_key, file_name, state)
         VALUES ($1,$2,$3,$4,'verified')
         ON CONFLICT (object_key) DO NOTHING`,
        [crypto.randomUUID(), formId, key.slice(0, 920), key.includes('/') ? key.slice(key.lastIndexOf('/') + 1) : key],
      )
    }
  })
}

export async function shadowDocumentVersion({ formId, fileName, contentType, sizeBytes, key, bytes }) {
  const id = String(formId || '').trim()
  const objectKey = String(key || '').trim()
  if (!id || !objectKey) return
  const digest = bytes ? crypto.createHash('sha256').update(bytes).digest('hex') : null
  await runShadow('document-version', id, async () => {
    await shadowQuery(
      `INSERT INTO document_versions (version_id, form_id, object_key, file_name, content_type, size_bytes, content_sha256, state)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'verified')
       ON CONFLICT (object_key) DO UPDATE SET
         content_type = COALESCE(EXCLUDED.content_type, document_versions.content_type),
         size_bytes = COALESCE(EXCLUDED.size_bytes, document_versions.size_bytes),
         content_sha256 = COALESCE(EXCLUDED.content_sha256, document_versions.content_sha256)`,
      [
        crypto.randomUUID(),
        id,
        objectKey.slice(0, 920),
        String(fileName || '').slice(0, 180),
        contentType ? String(contentType).slice(0, 120) : null,
        Number.isFinite(sizeBytes) ? sizeBytes : null,
        digest,
      ],
    )
    await shadowQuery(
      `INSERT INTO upload_intents (intent_id, form_id, object_key, file_name, state, completed_at)
       VALUES ($1,$2,$3,$4,'completed',now())`,
      [crypto.randomUUID(), id, objectKey.slice(0, 920), String(fileName || '').slice(0, 180)],
    )
  })
}

export async function shadowSubmissionCycle(formId) {
  const id = String(formId || '').trim()
  if (!id) return
  await runShadow('submission-cycle', id, async () => {
    const maxRows = await shadowQuery(
      `SELECT COALESCE(MAX(cycle_no), 0) AS cycle_no FROM submissions WHERE form_id = $1`,
      [id],
    )
    const cycle = Number(maxRows?.[0]?.cycle_no || 0) + 1
    await shadowQuery(
      `INSERT INTO submissions (submission_id, form_id, cycle_no, status)
       VALUES ($1,$2,$3,'open')
       ON CONFLICT (form_id, cycle_no) DO NOTHING`,
      [crypto.randomUUID(), id, cycle],
    )
  })
}

export async function shadowMondayInbox(event, result) {
  const itemId = String(event?.pulseId ?? event?.itemId ?? '').trim()
  const boardId = String(event?.boardId ?? '').trim()
  const eventId = String(event?.triggerUuid || event?.originalTriggerUuid || `${boardId}:${itemId}:${event?.columnId || ''}:${event?.value?.label?.text || ''}`).slice(0, 180)
  if (!eventId) return
  await runShadow('monday-inbox', null, async () => {
    await shadowQuery(
      `INSERT INTO inbox_events (event_id, source, board_id, item_id, event_kind, processed_at, result)
       VALUES ($1,'monday',$2,$3,$4,now(),$5)
       ON CONFLICT (event_id) DO UPDATE SET processed_at = now(), result = EXCLUDED.result`,
      [eventId, boardId || null, itemId || null, String(event?.type || 'status').slice(0, 80), String(result || '').slice(0, 80)],
    )
  })
}

export async function shadowOutbox({ operationId, kind, formId, payload }) {
  if (!operationId || !formId || !kind) return
  await runShadow('outbox', formId, async () => {
    await shadowQuery(
      `INSERT INTO outbox (outbox_id, operation_id, kind, form_id, payload, published_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,now())`,
      [crypto.randomUUID(), operationId, kind, formId, JSON.stringify(payload || {})],
    )
    await shadowQuery(
      `INSERT INTO operation_attempts (attempt_id, operation_id, attempt_no, status)
       VALUES ($1,$2,$3,'enqueued')
       ON CONFLICT (operation_id, attempt_no) DO NOTHING`,
      [crypto.randomUUID(), operationId, Number(payload?.attempt) || 1],
    )
  })
}
