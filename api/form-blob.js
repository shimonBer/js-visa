import { put, list, get } from '@vercel/blob'
import { verifyRequest } from '../lib/verifyToken.js'
import { fillStatusOnSave, normalizeFillStatus, signupStatusFields } from '../lib/applicantFillStatus.js'
import {
  pipelineSnapshot,
  readApplicantFillStatus,
  readStatusIndex as readSharedStatusIndex,
  setApplicantFillStatus,
} from '../lib/formStatusIndex.js'
import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { mondayItemIdForSave } from '../lib/mondayTarget.js'
import { mondayIndexFields } from '../lib/mondayFormLink.js'
import { hasDs160AutofillSuccess } from '../lib/ds160SubmittedPdfs.js'
import { resolveCreatedAt, resolveUpdatedAt } from '../lib/formTimestamps.js'

const PREFIX = 'forms/'
const STATUS_PATH = 'forms-meta/status.json'

function blobToken() {
  return process.env.BLOB_READ_WRITE_TOKEN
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

/** slug for path segment: spaces → underscores; strip unsafe chars (keep Hebrew/Latin letters, digits, underscore) */
function slugSegment(str) {
  let s = String(str ?? '').trim()
  if (!s) return ''
  s = s.replace(/\s+/g, '_')
  s = s.replace(/[/\\?*:|"<>]/g, '')
  s = s.replace(/[^\w\u0590-\u05FF.-]/g, '_')
  return s.replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 80)
}

/**
 * Readable path under forms/: forms/{first}_{last}_{formId}.json
 * formId = UUID (new forms) | passportId_date (legacy) | incomplete
 */
function blobPathnameForPayload(payload) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {}
  const first = slugSegment(data.firstName) || 'unnamed'
  const last = slugSegment(data.lastName) || 'unnamed'

  // UUID-based (new format)
  if (typeof data.formUUID === 'string' && data.formUUID.trim()) {
    return `${PREFIX}${first}_${last}_${data.formUUID.trim()}.json`
  }

  // Legacy: passportId_date
  const fidRaw =
    payload?.formId != null && String(payload.formId).trim() !== ''
      ? String(payload.formId).trim()
      : 'incomplete'
  return `${PREFIX}${first}_${last}_${fidRaw}.json`
}

/** Parse new-style filename; returns null if not matched */
function parseReadableFilename(inner) {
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
async function readStatusIndex(token) {
  try {
    const result = await get(STATUS_PATH, { access: 'private', token })
    if (!result || result.statusCode !== 200 || !result.stream) return {}
    const text = await streamToUtf8(result.stream)
    return JSON.parse(text)
  } catch {
    return {}
  }
}

async function readPayload(token, pathname) {
  const result = await get(pathname, { access: 'private', token })
  if (!result || result.statusCode !== 200 || !result.stream) return null
  const text = await streamToUtf8(result.stream)
  return JSON.parse(text)
}

/**
 * Fill createdAt for forms that predate the timestamp index.
 * Newest forms first. Stops after a few seconds so the list request still returns.
 */
async function backfillCreatedAt(token, forms, statusIndex) {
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
          const payload = await readPayload(token, f.pathname)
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
async function writeStatusIndex(token, index) {
  try {
    await put(STATUS_PATH, JSON.stringify(index), {
      access: 'private',
      token,
      contentType: 'application/json',
      allowOverwrite: true,
    })
  } catch (e) {
    console.warn('[form-blob] status index write failed:', e?.message)
  }
}

/** @param {import('http').IncomingMessage} req */
export default async function handler(req, res) {
  const token = blobToken()
  if (!token) {
    res.status(503).json({ error: 'Blob not configured', code: 'BLOB_DISABLED' })
    return
  }

  // All endpoints require a valid admin session
  const auth = verifyRequest(req)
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
          res.status(404).json({ error: 'Form not found' })
          return
        }
        res.status(200).json(row)
        return
      }
      if (url.searchParams.get('pipeline') === '1') {
        const index = await readSharedStatusIndex(token)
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

        const result = await get(pathname, { access: 'private', token })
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
        res.status(200).json({ payload, pathname })
        return
      }

      // List all forms and merge completeness from status index
      const [blobPage, statusIndex] = await Promise.all([
        (async () => {
          const out = []
          let cursor
          let hasMore = true
          while (hasMore) {
            const page = await list({ prefix: PREFIX, token, cursor, limit: 1000 })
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
        readStatusIndex(token),
      ])

      blobPage.sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')))

      // Backfill completeness for forms missing from the status index (up to 15, in parallel).
      const missing = blobPage.filter((f) => statusIndex[f.pathname] === undefined)
      let statusDirty = false
      if (missing.length > 0) {
        const toFetch = missing.slice(0, 15)
        const backfilled = await Promise.allSettled(
          toFetch.map(async (f) => {
            try {
              const result = await get(f.pathname, { access: 'private', token })
              if (!result || result.statusCode !== 200 || !result.stream) return null
              const text = await streamToUtf8(result.stream)
              const payload = JSON.parse(text)
              const formData =
                payload?.data && typeof payload.data === 'object' ? payload.data : {}
              const { isComplete, missingFields } = calculateCompleteness(formData)
              const prev = statusIndex[f.pathname] || {}
              const mondayItemId = typeof formData.mondayItemId === 'string' ? formData.mondayItemId.trim() : ''
              const formKey =
                (typeof formData.formUUID === 'string' && formData.formUUID.trim()) ||
                f.formId ||
                ''
              statusIndex[f.pathname] = {
                ...prev,
                isComplete,
                missingCount: missingFields.length,
                guestToken: prev.guestToken ?? null,
                completedAt: isComplete ? (prev.completedAt || null) : null,
                mondayItemId: mondayItemId || prev.mondayItemId || null,
                mondaySentAt: mondayItemId ? (prev.mondaySentAt || null) : (prev.mondaySentAt || null),
                ...mondayIndexFields(formData, prev),
                ds160FilledAt: prev.ds160FilledAt
                  || (hasDs160AutofillSuccess(payload.s3Documents, formKey) ? new Date().toISOString() : null),
                ...fillStatusOnSave({
                  ...prev,
                  ds160FilledAt: prev.ds160FilledAt
                    || (hasDs160AutofillSuccess(payload.s3Documents, formKey) ? new Date().toISOString() : null),
                }),
                parentId: storedParentId(formData),
                createdAt: resolveCreatedAt(prev, payload, null),
                updatedAt: resolveUpdatedAt(prev, { uploadedAt: f.uploadedAt }),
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

      if (await backfillCreatedAt(token, blobPage, statusIndex)) statusDirty = true
      if (statusDirty) await writeStatusIndex(token, statusIndex)

      const forms = blobPage.map((f) => {
        const status = statusIndex[f.pathname]
        return {
          ...f,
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
          parentId: typeof status?.parentId === 'string' ? status.parentId : '',
          createdAt: status?.createdAt ?? null,
          updatedAt: resolveUpdatedAt(status, { uploadedAt: f.uploadedAt }),
        }
      })

      res.status(200).json({ forms })
      return
    }

    if (req.method === 'POST') {
      const body = await readBodyJson(req)
      if (body?.fillStatus && typeof body.fillStatus === 'object' && body.payload == null) {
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
      const { payload, pathname: pathnameOverride } = body
      if (!payload || typeof payload !== 'object') {
        res.status(400).json({ error: 'Missing payload' })
        return
      }
      const isValidOverride =
        typeof pathnameOverride === 'string' &&
        pathnameOverride.startsWith('forms/') &&
        pathnameOverride.endsWith('.json')
      const pathname = isValidOverride ? pathnameOverride : blobPathnameForPayload(payload)

      // Calculate completeness and attach to payload
      const formData = payload?.data && typeof payload.data === 'object' ? payload.data : {}
      const completeness = calculateCompleteness(formData)
      const nowIso = new Date().toISOString()
      const statusIndex = await readStatusIndex(token)
      const prev = statusIndex[pathname] || {}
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
      await put(pathname, json, {
        access: 'private',
        token,
        contentType: 'application/json',
        allowOverwrite: true,
      })

      const formKey =
        (typeof formData.formUUID === 'string' && formData.formUUID.trim()) ||
        (typeof payload.formId === 'string' && payload.formId.trim()) ||
        ''
      statusIndex[pathname] = {
        isComplete: completeness.isComplete,
        missingCount: completeness.missingFields.length,
        guestToken: prev.guestToken ?? null,
        completedAt: completeness.isComplete
          ? (prev.completedAt || nowIso)
          : null,
        mondayItemId: mondayItemId || prev.mondayItemId || null,
        mondaySentAt: mondayItemId ? (prev.mondaySentAt || nowIso) : (prev.mondaySentAt || null),
        ...mondayIndexFields(formData, prev),
        ds160FilledAt: prev.ds160FilledAt
          || (hasDs160AutofillSuccess(payload.s3Documents, formKey) ? nowIso : null),
        ...(() => {
          const kept = fillStatusOnSave({
            ...prev,
            ds160FilledAt: prev.ds160FilledAt
              || (hasDs160AutofillSuccess(payload.s3Documents, formKey) ? nowIso : null),
          })
          return {
            fillStatus: kept.fillStatus,
            fillStatusAt: kept.fillStatusAt || nowIso,
            fillDetail: kept.fillDetail,
            ...signupStatusFields(prev),
          }
        })(),
        parentId: storedParentId(formData),
        createdAt,
        updatedAt,
      }
      if (!parentId && mondayItemId) {
        copyMondayItemToChildren(statusIndex, parseListEntry(pathname).formId, mondayItemId, nowIso)
      }
      await writeStatusIndex(token, statusIndex)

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
