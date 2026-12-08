import { get, list, put } from '@vercel/blob'
import { nextFillStatus, resolveShownFillStatus, signupStatusFields } from './applicantFillStatus.js'
import { pathnameMatchesFormId } from './ds160SubmittedPdfs.js'

export const FORM_STATUS_PATH = 'forms-meta/status.json'
const FORM_PREFIX = 'forms/'

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

export async function readStatusIndex(token) {
  try {
    const result = await get(FORM_STATUS_PATH, { access: 'private', token })
    if (!result || result.statusCode !== 200 || !result.stream) return {}
    return JSON.parse(await streamToUtf8(result.stream))
  } catch {
    return {}
  }
}

export async function writeStatusIndex(token, index) {
  await put(FORM_STATUS_PATH, JSON.stringify(index), {
    access: 'private',
    token,
    contentType: 'application/json',
    allowOverwrite: true,
  })
}

async function findFormPathname(token, formId, index) {
  const fromIndex = Object.keys(index).find((pathname) => pathnameMatchesFormId(pathname, formId))
  if (fromIndex) return fromIndex
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await list({ prefix: FORM_PREFIX, token, cursor, limit: 1000 })
    const match = page.blobs.find((blob) => pathnameMatchesFormId(blob.pathname, formId))
    if (match) return match.pathname
    hasMore = page.hasMore
    cursor = page.cursor
  }
  return null
}

export async function loadFormById(formId) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const id = String(formId || '').trim()
  if (!token || !id) return null
  const index = await readStatusIndex(token)
  const pathname = await findFormPathname(token, id, index)
  if (!pathname) return null
  try {
    const result = await get(pathname, { access: 'private', token })
    if (!result || result.statusCode !== 200 || !result.stream) return null
    const payload = JSON.parse(await streamToUtf8(result.stream))
    return { pathname, payload }
  } catch {
    return null
  }
}

export async function saveFormPayload(pathname, payload) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const path = String(pathname || '').trim()
  if (!token || !path.startsWith(FORM_PREFIX)) return false
  await put(path, JSON.stringify(payload), {
    access: 'private',
    token,
    contentType: 'application/json',
    allowOverwrite: true,
  })
  return true
}

export function pipelineSnapshot(index) {
  const statuses = {}
  for (const [pathname, row] of Object.entries(index || {})) {
    if (!String(pathname).startsWith(FORM_PREFIX)) continue
    const fillStatus = resolveShownFillStatus(row)
    statuses[pathname] = {
      fillStatus,
      fillStatusAt: row?.fillStatusAt || null,
      fillDetail: fillStatus === 'finished_failure' ? String(row?.fillDetail || '') : '',
      ...signupStatusFields(row),
    }
  }
  return statuses
}

export async function readApplicantFillStatus(formId) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const id = String(formId || '').trim()
  if (!token || !id) return null
  const index = await readStatusIndex(token)
  const pathname = await findFormPathname(token, id, index)
  if (!pathname) return null
  const row = index[pathname] || {}
  const fillStatus = resolveShownFillStatus(row)
  return {
    fillStatus,
    fillStatusAt: row.fillStatusAt || null,
    fillDetail: fillStatus === 'finished_failure' ? String(row.fillDetail || '') : '',
    ...signupStatusFields(row),
  }
}

/** Move one applicant forward. A lower status leaves the stored one in place. */
export async function setApplicantFillStatus(formId, requested, { restart = false, detail = '' } = {}) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const id = String(formId || '').trim()
  if (!token) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex(token)
  const pathname = await findFormPathname(token, id, index)
  if (!pathname) return { ok: false, status: 404, error: 'Form not found' }
  const prev = index[pathname] || {}
  const applied = nextFillStatus(prev.fillStatus, requested, { restart })
  if (!applied.ok) return { ok: false, status: 400, error: applied.error }
  if (!applied.unchanged) {
    const note = applied.status === 'finished_failure' ? String(detail || '').trim().slice(0, 300) : ''
    index[pathname] = {
      ...prev,
      fillStatus: applied.status,
      fillStatusAt: new Date().toISOString(),
      fillDetail: note,
    }
    await writeStatusIndex(token, index)
  }
  return {
    ok: true,
    fillStatus: applied.status,
    fillStatusAt: index[pathname].fillStatusAt || null,
    fillDetail: index[pathname].fillDetail || '',
    unchanged: applied.unchanged,
  }
}

/** Move the US sign-up stage. A lower status leaves the stored one in place. */
export async function setApplicantSignupStatus(formId, requested, { detail = '' } = {}) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const id = String(formId || '').trim()
  if (!token) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex(token)
  const pathname = await findFormPathname(token, id, index)
  if (!pathname) return { ok: false, status: 404, error: 'Form not found' }
  const prev = index[pathname] || {}
  const applied = nextFillStatus(prev.signupStatus, requested)
  if (!applied.ok) return { ok: false, status: 400, error: applied.error }
  if (!applied.unchanged) {
    const note = applied.status === 'finished_failure' ? String(detail || '').trim().slice(0, 300) : ''
    index[pathname] = {
      ...prev,
      signupStatus: applied.status,
      signupStatusAt: new Date().toISOString(),
      signupDetail: note,
    }
    await writeStatusIndex(token, index)
  }
  const row = index[pathname]
  return {
    ok: true,
    signupStatus: applied.status,
    signupStatusAt: row.signupStatusAt || null,
    signupDetail: applied.status === 'finished_failure' ? (row.signupDetail || '') : '',
    unchanged: applied.unchanged,
  }
}

/** Stamp portal status when CEAC confirmation/application PDFs land in S3. */
export async function stampDs160FilledAt(formId) {
  const token = process.env.BLOB_READ_WRITE_TOKEN
  const id = String(formId || '').trim()
  if (!token || !id) return false
  const index = await readStatusIndex(token)
  const pathname = await findFormPathname(token, id, index)
  if (!pathname) return false
  const prev = index[pathname] || {}
  if (prev.ds160FilledAt) return false
  index[pathname] = { ...prev, ds160FilledAt: new Date().toISOString() }
  await writeStatusIndex(token, index)
  return true
}
