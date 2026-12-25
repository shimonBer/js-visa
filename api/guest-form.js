/**
 * /api/guest-form
 *
 * POST ?action=login  (public)
 *   Body: { userId, password }
 *   → Validates against the staff users stored in Vercel Blob, returns { token, isAdmin }
 *
 * POST ?action=generate  (admin token required)
 *   Body: { pathname: string }
 *   → Adds a guestToken to the blob, updates the status index, returns { guestLink, guestToken }
 *
 * GET ?token=<guestToken>  (public)
 *   → Returns { formContext: { name }, missingFields: [{field, label, type, options?}] }
 *
 * PATCH ?token=<guestToken>  (public)
 *   Body: { answers: { [field]: value } }
 *   → Merges only the allowed missing fields into the blob, saves it back
 */
import crypto from 'crypto'
import { verifyRequest } from '../lib/verifyToken.js'
import { deleteFormObject, formStoreReady, getFormObject, listFormObjects, putFormObject } from '../lib/formObjectStore.js'
import { pathnameForSave } from '../lib/formPathname.js'
import { findStaffUser, verifyPassword } from '../lib/staffAuth.js'
import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { resolveCreatedAt, resolveUpdatedAt } from '../lib/formTimestamps.js'
import { nextStoredName } from '../lib/applicantListName.js'
import { fillStatusOnSave, i94StatusFields, paymentStatusFields, resolveShownFillStatus, signupStatusFields } from '../lib/applicantFillStatus.js'
import { mondayIndexFields } from '../lib/mondayFormLink.js'
import { mergeGuestPayload } from '../lib/guestFormSave.js'

function buildToken(userId, isAdmin) {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET not configured')
  const exp = Date.now() + 8 * 60 * 60 * 1000
  const payload = Buffer.from(JSON.stringify({ u: userId, a: isAdmin, e: exp })).toString('base64')
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64')
  return `${payload}.${sig}`
}

const PREFIX = 'forms/'
const STATUS_PATH = 'forms-meta/status.json'

async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return {}
  }
}

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

async function readStatusIndex() {
  try {
    const result = await getFormObject(STATUS_PATH)
    if (!result || result.statusCode !== 200 || !result.stream) return {}
    return JSON.parse(await streamToUtf8(result.stream))
  } catch {
    return {}
  }
}

async function writeStatusIndex(index) {
  try {
    await putFormObject(STATUS_PATH, JSON.stringify(index), { allowOverwrite: true })
  } catch (e) {
    console.warn('[guest-form] status index write failed:', e?.message)
  }
}

async function readBlob(pathname) {
  const result = await getFormObject(pathname)
  if (!result || result.statusCode !== 200 || !result.stream) return null
  return JSON.parse(await streamToUtf8(result.stream))
}

/** Find the form pathname for a given guestToken by scanning the status index. */
async function findPathnameByToken(guestToken) {
  const index = await readStatusIndex()
  for (const [pathname, entry] of Object.entries(index)) {
    if (entry.guestToken === guestToken) return { pathname, entry }
  }
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: PREFIX, cursor, limit: 1000 })
    for (const b of page.blobs) {
      try {
        const payload = await readBlob(b.pathname)
        if (payload?.guestToken === guestToken) return { pathname: b.pathname, entry: {} }
      } catch {
        // skip
      }
    }
    hasMore = page.hasMore
    cursor = page.cursor
  }
  return null
}

/** @param {import('http').IncomingMessage} req */
export default async function handler(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const action = url.searchParams.get('action')
  const guestToken = url.searchParams.get('token')

  try {
    // ── POST ?action=login ────────────────────────────────────────────────
    if (req.method === 'POST' && action === 'login') {
      const token = process.env.BLOB_READ_WRITE_TOKEN
      if (!token) return res.status(503).json({ error: 'Blob not configured' })
      const body = await readBodyJson(req)
      const { userId, password } = body
      if (!userId || !password) {
        return res.status(400).json({ error: 'Missing userId or password' })
      }
      const user = await findStaffUser(token, userId)
      if (!user || !verifyPassword(String(password), user.password_hash)) {
        return res.status(401).json({ error: 'שם משתמש או סיסמה שגויים' })
      }
      const sessionToken = buildToken(user.user_id, user.is_admin)
      return res.status(200).json({ token: sessionToken, isAdmin: user.is_admin })
    }

    // ── POST ?action=refresh ──────────────────────────────────────────────
    // Extends session: validates current Bearer token → issues fresh 8h token.
    if (req.method === 'POST' && action === 'refresh') {
      const auth = verifyRequest(req)
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error })
      const newToken = buildToken(auth.userId, auth.isAdmin)
      return res.status(200).json({ token: newToken })
    }

    if (!formStoreReady()) return res.status(503).json({ error: 'Form store is not configured' })

    // ── POST ?action=generate ─────────────────────────────────────────────
    if (req.method === 'POST' && action === 'generate') {
      const auth = verifyRequest(req)
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error })

      const body = await readBodyJson(req)
      const pathname =
        typeof body.pathname === 'string' && body.pathname.startsWith('forms/') ? body.pathname : null
      if (!pathname) return res.status(400).json({ error: 'Invalid pathname' })

      const payload = await readBlob(pathname)
      if (!payload) return res.status(404).json({ error: 'Form not found' })

      // Re-use existing token or generate new one
      const existingToken = payload.guestToken || null
      const newToken = existingToken || crypto.randomUUID()

      // Store the original list of invited fields so the client can see already-filled ones on return
      const formData = payload?.data && typeof payload.data === 'object' ? payload.data : {}
      const { missingFields: currentMissing } = calculateCompleteness(formData)
      // Preserve existing guestFields if re-generating for the same form
      const guestFields = payload.guestFields && payload.guestFields.length > 0
        ? payload.guestFields
        : currentMissing

      const enriched = { ...payload, guestToken: newToken, guestFields }
      await putFormObject(pathname, JSON.stringify(enriched), { allowOverwrite: true })

      const statusIndex = await readStatusIndex()
      statusIndex[pathname] = {
        ...(statusIndex[pathname] || {}),
        guestToken: newToken,
      }
      await writeStatusIndex(statusIndex)

      // VERCEL_PROJECT_PRODUCTION_URL is the stable custom/prod domain (e.g. js-visa.vercel.app).
      // VERCEL_URL is deployment-specific (preview URLs) — only use as fallback.
      const baseUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : url.origin
      const guestLink = `${baseUrl}/fill/${newToken}`

      return res.status(200).json({ guestLink, guestToken: newToken })
    }

    // ── POST ?action=save  (guest token, full questionnaire) ──────────────
    if (req.method === 'POST' && action === 'save') {
      const body = await readBodyJson(req)
      const saveToken = typeof body.token === 'string' ? body.token.trim() : ''
      if (!saveToken) return res.status(400).json({ error: 'חסר קישור' })
      const found = await findPathnameByToken(saveToken)
      if (!found) return res.status(404).json({ error: 'קישור לא תקף' })
      const stored = await readBlob(found.pathname)
      if (!stored) return res.status(404).json({ error: 'הטופס לא נמצא' })
      if (!body.payload || typeof body.payload !== 'object') {
        return res.status(400).json({ error: 'חסרים נתוני הטופס' })
      }

      const merged = mergeGuestPayload(stored, body.payload)
      const formData = merged.data && typeof merged.data === 'object' ? merged.data : {}
      formData.spouseBirthCountryNA = false
      const completeness = calculateCompleteness(formData)
      const nowIso = new Date().toISOString()
      const statusIndex = await readStatusIndex()
      const prev = statusIndex[found.pathname] || {}
      const createdAt = resolveCreatedAt(prev, stored, nowIso)
      const updated = { ...merged, completeness, createdAt, updatedAt: nowIso }
      const pathname = pathnameForSave(found.pathname, updated)
      await putFormObject(pathname, JSON.stringify(updated), { allowOverwrite: true })
      const kept = fillStatusOnSave(prev)
      statusIndex[pathname] = {
        ...prev,
        isComplete: completeness.isComplete,
        missingCount: completeness.missingFields.length,
        guestToken: saveToken,
        completedAt: completeness.isComplete ? (prev.completedAt || nowIso) : null,
        mondayItemId: typeof formData.mondayItemId === 'string' && formData.mondayItemId.trim()
          ? formData.mondayItemId.trim()
          : (prev.mondayItemId || null),
        ...mondayIndexFields(formData, prev),
        fillStatus: kept.fillStatus,
        fillStatusAt: kept.fillStatusAt || nowIso,
        fillDetail: kept.fillDetail,
        ...signupStatusFields(prev),
        ...i94StatusFields(prev),
        ...paymentStatusFields(prev),
        parentId: String(formData.parentId || '').trim().slice(0, 80),
        createdAt,
        updatedAt: resolveUpdatedAt(prev, { uploadedAt: nowIso }),
        ...nextStoredName(prev, formData),
      }
      if (pathname !== found.pathname) delete statusIndex[found.pathname]
      await writeStatusIndex(statusIndex)
      if (pathname !== found.pathname) {
        await deleteFormObject(found.pathname).catch(() => {})
      }
      return res.status(200).json({
        ok: true,
        pathname,
        isComplete: completeness.isComplete,
        missingCount: completeness.missingFields.length,
      })
    }

    // ── GET ?token=xxx ────────────────────────────────────────────────────
    if (req.method === 'GET' && guestToken) {
      const found = await findPathnameByToken(guestToken)
      if (!found) return res.status(404).json({ error: 'קישור לא תקף או שפג תוקפו' })

      const payload = await readBlob(found.pathname)
      if (!payload) return res.status(404).json({ error: 'הטופס לא נמצא' })

      const formData = payload?.data && typeof payload.data === 'object' ? payload.data : {}
      const name = [formData.firstName, formData.lastName].filter(Boolean).join(' ')

      // Use the stored original invited fields so returning clients see what they already filled.
      // Fall back to current missing fields for older tokens that predate guestFields storage.
      const { missingFields: currentMissing } = calculateCompleteness(formData)
      const baseFields = Array.isArray(payload.guestFields) && payload.guestFields.length > 0
        ? payload.guestFields
        : currentMissing

      // Annotate each field with its current saved value and whether it's already filled
      const missingFieldKeys = new Set(currentMissing.map((f) => f.field))
      const guestFields = baseFields.map((f) => {
        const rawVal = formData[f.field]
        const isFilled = !missingFieldKeys.has(f.field)
        const currentValue = rawVal != null ? rawVal : ''
        return { ...f, currentValue, isFilled }
      })

      const statusRow = (await readStatusIndex())[found.pathname] || {}
      const fillStatus = resolveShownFillStatus(statusRow)
      return res.status(200).json({
        formContext: { name: name || 'לקוח' },
        missingFields: currentMissing,
        guestFields,
        pathname: found.pathname,
        payload: {
          ...payload,
          fillStatus,
          ds160FilledAt: statusRow.ds160FilledAt || statusRow.fillStatusAt || payload.ds160FilledAt || '',
        },
      })
    }

    // ── PATCH ?token=xxx ──────────────────────────────────────────────────
    if (req.method === 'PATCH' && guestToken) {
      const found = await findPathnameByToken(guestToken)
      if (!found) return res.status(404).json({ error: 'קישור לא תקף' })

      const payload = await readBlob(found.pathname)
      if (!payload) return res.status(404).json({ error: 'הטופס לא נמצא' })

      const body = await readBodyJson(req)
      const answers = body?.answers && typeof body.answers === 'object' ? body.answers : {}

      const formData = payload?.data && typeof payload.data === 'object' ? payload.data : {}

      // Whitelist: only allow fields that were actually missing
      const { missingFields } = calculateCompleteness(formData)
      const allowedFields = new Set(missingFields.map((f) => f.field))

      const mergedData = { ...formData, spouseBirthCountryNA: false }
      for (const [field, value] of Object.entries(answers)) {
        if (allowedFields.has(field)) {
          mergedData[field] = value
        }
      }

      const newCompleteness = calculateCompleteness(mergedData)
      const nowIso = new Date().toISOString()
      const createdAt = resolveCreatedAt(payload, { ...payload, data: mergedData }, null)
      const updatedPayload = {
        ...payload,
        data: { ...payload.data, ...mergedData },
        completeness: newCompleteness,
        ...(createdAt ? { createdAt } : {}),
        updatedAt: nowIso,
        // Remove guestToken if form is now complete
        ...(newCompleteness.isComplete ? { guestToken: null } : {}),
      }

      const pathname = pathnameForSave(found.pathname, updatedPayload)
      await putFormObject(pathname, JSON.stringify(updatedPayload), { allowOverwrite: true })

      const statusIndex = await readStatusIndex()
      const prevStatus = statusIndex[pathname] || statusIndex[found.pathname] || {}
      statusIndex[pathname] = {
        ...prevStatus,
        isComplete: newCompleteness.isComplete,
        missingCount: newCompleteness.missingFields.length,
        guestToken: newCompleteness.isComplete ? null : guestToken,
        createdAt: resolveCreatedAt(prevStatus, updatedPayload, null),
        updatedAt: nowIso,
        ...nextStoredName(prevStatus, mergedData),
      }
      if (pathname !== found.pathname) delete statusIndex[found.pathname]
      await writeStatusIndex(statusIndex)
      if (pathname !== found.pathname) {
        await deleteFormObject(found.pathname).catch(() => {})
      }

      return res.status(200).json({
        ok: true,
        isComplete: newCompleteness.isComplete,
        remainingMissing: newCompleteness.missingFields.length,
      })
    }

    res.setHeader('Allow', 'GET, POST, PATCH')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    console.error('[guest-form]', e)
    return res.status(500).json({ error: e?.message || 'שגיאת שרת' })
  }
}
