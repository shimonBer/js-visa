import { authorizeStaff } from '../lib/staffAuthorize.js'
import { applyCreatorAssignment, assignmentFields, decorateFormsWithAgents } from '../lib/performingAgent.js'
import { deleteFormObject, formStoreMode, formStoreReady, getFormObject, listFormObjects, putFormObject } from '../lib/formObjectStore.js'
import { pathnameForSave } from '../lib/formPathname.js'
import { effectiveDs160FilledAt, fillStatusOnSave, i94StatusFields, normalizeFillStatus, paymentStatusFields, signupStatusFields } from '../lib/applicantFillStatus.js'
import {
  payloadHasTranslation,
  pipelineSnapshot,
  readApplicantFillStatus,
  readStatusIndex as readSharedStatusIndex,
  resetApplicantSteps,
  setApplicantFillStatus,
  setGroupName,
} from '../lib/formStatusIndex.js'
import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { mondayItemIdForSave } from '../lib/mondayTarget.js'
import { mondayIndexFields } from '../lib/mondayFormLink.js'
import { hasDs160AutofillSuccess } from '../lib/ds160SubmittedPdfs.js'
import { compareFormsByLastModifiedDesc, resolveCreatedAt, resolveUpdatedAt } from '../lib/formTimestamps.js'
import { isHebrewFullName, isPlaceholderApplicantName, nextStoredName, shownApplicantName } from '../lib/applicantListName.js'
import { syncAttendedHighSchool } from '../lib/syncAttendedHighSchool.js'

const PREFIX = 'forms/'
const STATUS_PATH = 'forms-meta/status.json'

function keptDs160FilledAt(prev, documents, formId, nowIso) {
  const existing = effectiveDs160FilledAt(prev)
  if (existing) return existing
  if (String(prev?.roundStartedAt || '').trim()) return null
  return hasDs160AutofillSuccess(documents, formId) ? nowIso : null
}

function storedParentId(data) {
  return String(data?.parentId || '').trim().slice(0, 80)
}

function mondayItemOnIndex(statusIndex, formId) {
  const id = String(formId || '').trim()
  if (!id) return ''
  for (const [path, row] of Object.entries(statusIndex || {})) {
    if (parseListEntry(path).formId !== id) continue
    return typeof row?.mondayItemId === 'string' ? row.mondayItemId.trim() : ''
  }
  return ''
}

function copyMondayItemToChildren(statusIndex, leaderFormId, mondayItemId, nowIso) {
  const leaderId = String(leaderFormId || '').trim()
  const itemId = String(mondayItemId || '').trim()
  if (!leaderId || !itemId) return
  for (const [path, row] of Object.entries(statusIndex || {})) {
    if (String(row?.parentId || '').trim() !== leaderId) continue
    if (String(row?.mondayItemId || '').trim()) continue
    statusIndex[path] = {
      ...row,
      mondayItemId: itemId,
      mondaySentAt: row.mondaySentAt || nowIso,
    }
  }
}

/** Parse new-style filename; returns null if not matched */
function parseReadableFilename(inner) {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inner)) {
    return { displayName: '', formId: inner }
  }
  if (inner.endsWith('_incomplete')) {
    const namePart = inner.slice(0, -'_incomplete'.length)
    return {
      displayName: namePart.replace(/_/g, ' ').trim() || 'ללא שם',
      formId: 'incomplete',
    }
  }

  // UUID format: <name>_<uuid>  e.g. שם_משפחה_a1b2c3d4-e5f6-7890-abcd-ef1234567890
  const uuidRe = /^(.+)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
  const um = inner.match(uuidRe)
  if (um) {
    return {
      displayName: um[1].replace(/_/g, ' ').trim() || 'ללא שם',
      formId: um[2],
    }
  }

  const dateRe = /_(\d{4}-\d{2}-\d{2})$/
  const dm = inner.match(dateRe)
  if (!dm) return null

  const date = dm[1]
  const beforeDate = inner.slice(0, inner.length - dm[0].length)
  const pm = beforeDate.match(/^(.*)_([A-Za-z0-9]+)$/)
  if (!pm) return null

  const namePart = pm[1]
  const passport = pm[2]
  const formId = `${passport}_${date}`
  const displayName = namePart.replace(/_/g, ' ').trim() || 'ללא שם'
  return { displayName, formId }
}

/** Legacy: encodeURIComponent(fullName)__formId.json */
function parseLegacyFilename(inner) {
  const sep = '__'
  const idx = inner.indexOf(sep)
  if (idx === -1) return null
  const encodedName = inner.slice(0, idx)
  const formId = inner.slice(idx + sep.length)
  let displayName = encodedName
  try {
    displayName = decodeURIComponent(encodedName)
  } catch {
    /* keep */
  }
  return { displayName, formId }
}

function parseListEntry(pathname) {
  if (!pathname.startsWith(PREFIX) || !pathname.endsWith('.json')) {
    return { pathname, displayName: pathname, formId: '' }
  }
  const inner = pathname.slice(PREFIX.length, -'.json'.length)

  const readable = parseReadableFilename(inner)
  if (readable) {
    return { pathname, displayName: readable.displayName, formId: readable.formId }
  }

  const legacy = parseLegacyFilename(inner)
  if (legacy) {
    return { pathname, displayName: legacy.displayName, formId: legacy.formId }
  }

  return { pathname, displayName: inner.replace(/_/g, ' '), formId: '' }
}

async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  const chunks = []
  for await (const chunk of req) {
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  return JSON.parse(raw)
}

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

/** Read the forms-meta/status.json index. Returns {} on any error. */
async function readStatusIndex() {
  try {
    const result = await getFormObject(STATUS_PATH)
    if (!result || result.statusCode !== 200 || !result.stream) return {}
    const text = await streamToUtf8(result.stream)
    return JSON.parse(text)
  } catch {
    return {}
  }
}

async function readPayload(pathname) {
  const result = await getFormObject(pathname)
  if (!result || result.statusCode !== 200 || !result.stream) return null
  const text = await streamToUtf8(result.stream)
  return JSON.parse(text)
}

/**
 * Fill createdAt for forms that predate the timestamp index.
 * Newest forms first. Stops after a few seconds so the list request still returns.
 */
async function backfillCreatedAt(forms, statusIndex) {
  const deadline = Date.now() + 4000
  const pending = forms.filter(
    (f) => !statusIndex[f.pathname]?.createdAt && !statusIndex[f.pathname]?.createdAtChecked,
  )
  let changed = false
  const CHUNK = 20
  for (let i = 0; i < pending.length && Date.now() < deadline; i += CHUNK) {
    const slice = pending.slice(i, i + CHUNK)
    const rows = await Promise.all(
      slice.map(async (f) => {
        try {
          const payload = await readPayload(f.pathname)
          const createdAt = payload ? resolveCreatedAt(statusIndex[f.pathname], payload, null) : null
          return { pathname: f.pathname, createdAt, uploadedAt: f.uploadedAt, checked: true }
        } catch {
          return { pathname: f.pathname, createdAt: null, uploadedAt: f.uploadedAt, checked: false }
        }
      }),
    )
    for (const row of rows) {
      if (!row || statusIndex[row.pathname]?.createdAt) continue
      const prev = statusIndex[row.pathname] || {}
      statusIndex[row.pathname] = {
        ...prev,
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        ...(row.checked && !row.createdAt ? { createdAtChecked: true } : {}),
        updatedAt: resolveUpdatedAt(prev, { uploadedAt: row.uploadedAt }),
      }
      changed = true
    }
  }
  return changed
}

/** Write the forms-meta/status.json index. Failures are non-fatal. */
async function writeStatusIndex(index) {
  try {
    await putFormObject(STATUS_PATH, JSON.stringify(index), { allowOverwrite: true })
  } catch (e) {
    console.warn('[form-blob] status index write failed:', e?.message)
  }
}

/** @param {import('http').IncomingMessage} req */
export default async function handler(req, res) {
  if (!formStoreReady()) {
    const onS3 = formStoreMode() === 's3'
    res.status(503).json({
      error: onS3 ? 'Form store is not configured' : 'Blob not configured',
      code: onS3 ? 'FORM_STORE_DISABLED' : 'BLOB_DISABLED',
    })
    return
  }

  const permission = req.method === 'GET' ? 'casesRead' : 'casesEdit'
  const auth = await authorizeStaff(req, permission)
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error })
  }

  try {
    if (req.method === 'GET') {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
      const fillStatusId = String(url.searchParams.get('fillStatus') || '').trim()
      if (fillStatusId) {
        const row = await readApplicantFillStatus(fillStatusId)
        if (!row) {
          // The form editor polls this before a status row exists.
          res.status(200).json({ found: false })
          return
        }
        res.status(200).json(row)
        return
      }
      if (url.searchParams.get('pipeline') === '1') {
        const index = await readSharedStatusIndex()
        res.status(200).json({ statuses: pipelineSnapshot(index) })
        return
      }
      const rawPath = url.searchParams.get('pathname')
      if (rawPath) {
        let pathname = rawPath
        try {
          pathname = decodeURIComponent(rawPath)
        } catch {
          pathname = rawPath
        }

        const result = await getFormObject(pathname)
        if (!result || result.statusCode !== 200 || !result.stream) {
          res.status(404).json({ error: 'Blob not found', pathname })
          return
        }
        const text = await streamToUtf8(result.stream)
        let payload
        try {
          payload = JSON.parse(text)
        } catch {
          res.status(500).json({ error: 'Invalid JSON in blob' })
          return
        }
        const status = (await readStatusIndex())[pathname] || {}
        const [decorated] = await decorateFormsWithAgents([{ pathname, ...assignmentFields(status) }])
        res.status(200).json({
          payload: {
            ...payload,
            ...assignmentFields(status),
            performingAgentEmail: decorated?.performingAgentEmail || '',
            performingAgentLabel: decorated?.performingAgentLabel || 'טרם שויך',
          },
          pathname,
        })
        return
      }

      // List all forms and merge completeness from status index
      const [blobPage, statusIndex] = await Promise.all([
        (async () => {
          const out = []
          let cursor
          let hasMore = true
          while (hasMore) {
            const page = await listFormObjects({ prefix: PREFIX, cursor, limit: 1000 })
            for (const b of page.blobs) {
              const parsed = parseListEntry(b.pathname)
              out.push({
                pathname: b.pathname,
                displayName: parsed.displayName,
                formId: parsed.formId,
                uploadedAt: b.uploadedAt?.toISOString?.() ?? null,
                size: b.size,
              })
            }
            hasMore = page.hasMore
            cursor = page.cursor
          }
          return out
        })(),
        readStatusIndex(),
      ])

      // Rewrite stored English titles from the questionnaire, newest first.
      // A small unordered batch left the cards on screen in English.
      const missing = blobPage.filter((f) => statusIndex[f.pathname] === undefined)
      const needsHebrewName = blobPage.filter((f) => {
        if (statusIndex[f.pathname] === undefined) return false
        const row = statusIndex[f.pathname]
        const stored = String(row?.displayName || '').trim()
        if (row?.nameLanguage === 'he' || row?.nameLanguage === 'en' || row?.nameLanguage === 'none') return false
        if (isHebrewFullName(stored)) return false
        if (row?.nameResolved && isPlaceholderApplicantName(stored)) return false
        return true
      })
      const rowTime = (f) => {
        const raw = statusIndex[f.pathname]?.updatedAt || f.uploadedAt || ''
        const ms = Date.parse(raw)
        return Number.isNaN(ms) ? 0 : ms
      }
      needsHebrewName.sort((a, b) => rowTime(b) - rowTime(a))
      const queued = new Set([...needsHebrewName, ...missing].map((f) => f.pathname))
      const needsTranslationFlag = blobPage.filter((f) => {
        const row = statusIndex[f.pathname]
        return row?.isComplete === true && row.hasTranslation === undefined && !queued.has(f.pathname)
      })
      let statusDirty = false
      const toRead = [...needsHebrewName, ...missing, ...needsTranslationFlag].slice(0, 80)
      if (toRead.length > 0) {
        const toFetch = toRead
        const backfilled = await Promise.allSettled(
          toFetch.map(async (f) => {
            try {
              const result = await getFormObject(f.pathname)
              if (!result || result.statusCode !== 200 || !result.stream) return null
              const text = await streamToUtf8(result.stream)
              const payload = JSON.parse(text)
              const formData =
                payload?.data && typeof payload.data === 'object' ? payload.data : {}
              const { isComplete, missingFields } = calculateCompleteness(formData)
              const prev = statusIndex[f.pathname] || {}
              const mondayItemId = typeof formData.mondayItemId === 'string' ? formData.mondayItemId.trim() : ''
              const storedName = nextStoredName(prev, formData)
              const formKey =
                (typeof formData.formUUID === 'string' && formData.formUUID.trim()) ||
                f.formId ||
                ''
              statusIndex[f.pathname] = {
                ...prev,
                isComplete,
                missingCount: missingFields.length,
                hasTranslation: payloadHasTranslation(payload),
                guestToken: prev.guestToken ?? null,
                completedAt: isComplete ? (prev.completedAt || null) : null,
                mondayItemId: mondayItemId || prev.mondayItemId || null,
                mondaySentAt: mondayItemId ? (prev.mondaySentAt || null) : (prev.mondaySentAt || null),
                ...mondayIndexFields(formData, prev),
                ds160FilledAt: keptDs160FilledAt(prev, payload.s3Documents, formKey, new Date().toISOString()),
                roundStartedAt: prev.roundStartedAt || null,
                ...fillStatusOnSave({
                  ...prev,
                  ds160FilledAt: keptDs160FilledAt(prev, payload.s3Documents, formKey, new Date().toISOString()),
                }),
                parentId: storedParentId(formData),
                groupName: typeof prev.groupName === 'string' ? prev.groupName : '',
                createdAt: resolveCreatedAt(prev, payload, null),
                updatedAt: resolveUpdatedAt(prev, { uploadedAt: f.uploadedAt }),
                ...storedName,
                ...assignmentFields(prev),
              }
              return f.pathname
            } catch {
              return null
            }
          }),
        )
        const anyUpdated = backfilled.some((r) => r.status === 'fulfilled' && r.value != null)
        if (anyUpdated) statusDirty = true
      }

      if (await backfillCreatedAt(blobPage, statusIndex)) statusDirty = true
      if (statusDirty) await writeStatusIndex(statusIndex)

      const forms = blobPage.map((f) => {
        const status = statusIndex[f.pathname]
        return {
          ...f,
          displayName: shownApplicantName(status?.displayName, f.displayName),
          isComplete: status?.isComplete ?? null,
          missingCount: status?.missingCount ?? null,
          guestToken: status?.guestToken ?? null,
          completedAt: status?.completedAt ?? null,
          mondayItemId: status?.mondayItemId ?? null,
          mondaySentAt: status?.mondaySentAt ?? null,
          ...mondayIndexFields({}, status),
          ds160FilledAt: status?.ds160FilledAt ?? null,
          fillStatus: status ? fillStatusOnSave(status).fillStatus : 'draft',
          fillStatusAt: status?.fillStatusAt ?? null,
          fillDetail: status ? fillStatusOnSave(status).fillDetail : '',
          ...signupStatusFields(status),
          ...i94StatusFields(status),
          ...paymentStatusFields(status),
          translationRunning: status?.translationRunning === true,
          hasTranslation: status?.hasTranslation === true,
          parentId: typeof status?.parentId === 'string' ? status.parentId : '',
          groupName: typeof status?.groupName === 'string' ? status.groupName : '',
          createdAt: status?.createdAt ?? null,
          updatedAt: resolveUpdatedAt(status, { uploadedAt: f.uploadedAt }),
          ...assignmentFields(status),
        }
      })

      forms.sort(compareFormsByLastModifiedDesc)

      res.status(200).json({ forms: await decorateFormsWithAgents(forms) })
      return
    }

    if (req.method === 'POST') {
      const body = await readBodyJson(req)
      if (body?.resetSteps && typeof body.resetSteps === 'object' && body.payload == null) {
        const renewAuth = await authorizeStaff(req, 'renew')
        if (!renewAuth.ok) {
          res.status(renewAuth.status).json({ error: renewAuth.error })
          return
        }
        const saved = await resetApplicantSteps(body.resetSteps.formId)
        if (!saved.ok) {
          res.status(saved.status || 500).json({ error: saved.error || 'Could not reset steps' })
          return
        }
        res.status(200).json({ ok: true, fillStatus: saved.fillStatus, roundStartedAt: saved.roundStartedAt })
        return
      }
      if (body?.fillStatus && typeof body.fillStatus === 'object' && body.payload == null) {
        const fillAuth = await authorizeStaff(req, 'fillDS160')
        if (!fillAuth.ok) {
          res.status(fillAuth.status).json({ error: fillAuth.error })
          return
        }
        const requested = normalizeFillStatus(body.fillStatus.status)
        if (requested !== 'draft' && requested !== 'submitted_for_autofill') {
          res.status(400).json({ error: 'Status must be draft or submitted_for_autofill' })
          return
        }
        const saved = await setApplicantFillStatus(body.fillStatus.formId, requested, {
          restart: body.fillStatus.restart === true,
        })
        if (!saved.ok) {
          res.status(saved.status || 500).json({ error: saved.error || 'Could not update status' })
          return
        }
        res.status(200).json({ ok: true, fillStatus: saved.fillStatus, unchanged: Boolean(saved.unchanged) })
        return
      }
      if (body?.renameGroup && typeof body.renameGroup === 'object' && body.payload == null) {
        const renameAuth = await authorizeStaff(req, 'groupUpdate')
        if (!renameAuth.ok) {
          res.status(renameAuth.status).json({ error: renameAuth.error })
          return
        }
        const saved = await setGroupName(body.renameGroup.parentId, body.renameGroup.name)
        if (!saved.ok) {
          res.status(saved.status || 500).json({ error: saved.error || 'Could not rename group' })
          return
        }
        res.status(200).json({ ok: true, groupName: saved.groupName })
        return
      }
      const { payload, pathname: pathnameOverride } = body
      if (!payload || typeof payload !== 'object') {
        res.status(400).json({ error: 'Missing payload' })
        return
      }
      const requested = typeof pathnameOverride === 'string' ? pathnameOverride : ''
      const pathname = pathnameForSave(requested, payload)
      const existingIndex = await readStatusIndex()
      const isCreate = !existingIndex[pathname] && !(requested && existingIndex[requested])
      if (isCreate) {
        const createAuth = await authorizeStaff(req, 'casesCreate')
        if (!createAuth.ok) {
          res.status(createAuth.status).json({ error: createAuth.error })
          return
        }
      }

      // Calculate completeness and attach to payload
      const formData = payload?.data && typeof payload.data === 'object' ? payload.data : {}
      formData.spouseBirthCountryNA = false
      syncAttendedHighSchool(payload)
      const completeness = calculateCompleteness(formData)
      const nowIso = new Date().toISOString()
      const statusIndex = await readStatusIndex()
      const prev = statusIndex[pathname] || (requested && statusIndex[requested]) || {}
      const parentId = storedParentId(formData)
      const mondayItemId = mondayItemIdForSave(
        typeof formData.mondayItemId === 'string' ? formData.mondayItemId.trim() : '',
        parentId ? mondayItemOnIndex(statusIndex, parentId) : '',
        Boolean(parentId),
      ) || (typeof prev.mondayItemId === 'string' ? prev.mondayItemId.trim() : '')
      if (mondayItemId) formData.mondayItemId = mondayItemId
      const createdAt = resolveCreatedAt(prev, payload, nowIso)
      const updatedAt = nowIso
      const enriched = { ...payload, completeness, createdAt, updatedAt }

      const json = JSON.stringify(enriched)
      await putFormObject(pathname, json, { allowOverwrite: true })

      const formKey =
        (typeof formData.formUUID === 'string' && formData.formUUID.trim()) ||
        (typeof payload.formId === 'string' && payload.formId.trim()) ||
        ''
      statusIndex[pathname] = {
        isComplete: completeness.isComplete,
        missingCount: completeness.missingFields.length,
        hasTranslation: payloadHasTranslation(payload),
        guestToken: prev.guestToken ?? null,
        completedAt: completeness.isComplete
          ? (prev.completedAt || nowIso)
          : null,
        mondayItemId: mondayItemId || prev.mondayItemId || null,
        mondaySentAt: mondayItemId ? (prev.mondaySentAt || nowIso) : (prev.mondaySentAt || null),
        ...mondayIndexFields(formData, prev),
        ds160FilledAt: keptDs160FilledAt(prev, payload.s3Documents, formKey, nowIso),
        roundStartedAt: prev.roundStartedAt || null,
        ...(() => {
          const kept = fillStatusOnSave({
            ...prev,
            ds160FilledAt: keptDs160FilledAt(prev, payload.s3Documents, formKey, nowIso),
          })
          return {
            fillStatus: kept.fillStatus,
            fillStatusAt: kept.fillStatusAt || nowIso,
            fillDetail: kept.fillDetail,
            ...signupStatusFields(prev),
            ...i94StatusFields(prev),
            ...paymentStatusFields(prev),
          }
        })(),
        parentId: storedParentId(formData),
        groupName: typeof prev.groupName === 'string' ? prev.groupName : '',
        createdAt,
        updatedAt,
        ...nextStoredName(prev, formData),
        ...assignmentFields(
          isCreate
            ? applyCreatorAssignment({ createdSource: 'portal' }, auth.user)
            : { ...prev, lastEditorUserId: auth.userId },
        ),
      }
      if (!parentId && mondayItemId) {
        copyMondayItemToChildren(statusIndex, parseListEntry(pathname).formId, mondayItemId, nowIso)
      }
      if (requested && requested !== pathname) delete statusIndex[requested]
      await writeStatusIndex(statusIndex)
      if (requested && requested !== pathname) {
        await deleteFormObject(requested).catch((err) => {
          console.warn('[form-blob] old placeholder delete failed:', err?.message)
        })
      }

      res.status(200).json({ pathname, ok: true })
      return
    }

    res.setHeader('Allow', 'GET, POST')
    res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    console.error('[form-blob]', e)
    res.status(500).json({ error: e?.message || 'Blob error' })
  }
}
