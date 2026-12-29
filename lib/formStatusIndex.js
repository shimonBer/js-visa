import { effectiveDs160FilledAt, i94StatusFields, nextFillStatus, nextSignupStatus, normalizeFillStatus, paymentStatusFields, resolveShownFillStatus, signupStatusFields } from './applicantFillStatus.js'
import {
  ds160SubmittedPdfField,
  ds160SubmittedPdfKeys,
  pathnameMatchesFormId,
  replaceSubmittedPdfDocument,
} from './ds160SubmittedPdfs.js'
import { formStoreReady, getFormObject, listFormObjects, putFormObject } from './formObjectStore.js'
import { shadowStatusUpdate } from './shadowWrite.js'
import { shadowSubmissionCycle } from './shadowPhase2.js'
import { syncAttendedHighSchool } from './syncAttendedHighSchool.js'

export const FORM_STATUS_PATH = 'forms-meta/status.json'
const FORM_PREFIX = 'forms/'

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

export class StatusIndexReadError extends Error {
  constructor(message) {
    super(message)
    this.name = 'StatusIndexReadError'
    this.code = 'STATUS_INDEX_UNREADABLE'
  }
}

function missingStatusIndex(error) {
  if (!error) return false
  if (error.name === 'BlobNotFoundError' || error.name === 'NoSuchKey') return true
  if (error.statusCode === 404 || error.status === 404) return true
  if (error.code === 'NoSuchKey' || error.code === 'NotFound') return true
  return false
}

/**
 * The index is one object for every case. A missing object is an empty index.
 * A failed or unreadable object must not look empty, or the next write would
 * keep only the row the caller just built.
 */
export async function readStatusIndex() {
  let result
  try {
    result = await getFormObject(FORM_STATUS_PATH)
  } catch (error) {
    if (missingStatusIndex(error)) return {}
    throw new StatusIndexReadError(error?.message || 'status index read failed')
  }
  if (!result || result.statusCode === 404) return {}
  if (result.statusCode !== 200 || !result.stream) {
    throw new StatusIndexReadError(`Unexpected status index read status: ${result?.statusCode}`)
  }
  try {
    const parsed = JSON.parse(await streamToUtf8(result.stream))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new StatusIndexReadError('status index has an unexpected shape')
    }
    return parsed
  } catch (error) {
    if (error instanceof StatusIndexReadError) throw error
    throw new StatusIndexReadError('status index is not valid JSON')
  }
}

export async function writeStatusIndex(index) {
  await putFormObject(FORM_STATUS_PATH, JSON.stringify(index), { allowOverwrite: true })
}

/** A group title typed by staff. Empty when the text is blank or too long. */
export function cleanGroupName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) return ''
  return name
}

/** Store a group title on the parent form. A linked child cannot carry the title. */
export async function setGroupName(parentId, name) {
  const id = String(parentId || '').trim().slice(0, 80)
  const groupName = cleanGroupName(name)
  if (!id || !groupName) return { ok: false, status: 400, error: 'שם הקבוצה לא תקין' }
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname || !index[pathname]) return { ok: false, status: 404, error: 'הקבוצה לא נמצאה' }
  if (String(index[pathname].parentId || '').trim()) {
    return { ok: false, status: 400, error: 'אפשר לשנות שם רק לקבוצה' }
  }
  index[pathname] = { ...index[pathname], groupName, updatedAt: new Date().toISOString() }
  await writeStatusIndex(index)
  return { ok: true, pathname, groupName }
}

async function formPathExists(pathname) {
  try {
    const result = await getFormObject(pathname)
    return Boolean(result && result.statusCode === 200 && result.stream)
  } catch {
    return false
  }
}

async function findFormPathname(formId, index) {
  for (const pathname of Object.keys(index || {})) {
    if (!pathnameMatchesFormId(pathname, formId)) continue
    if (await formPathExists(pathname)) return pathname
  }
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: FORM_PREFIX, cursor, limit: 1000 })
    const match = page.blobs.find((blob) => pathnameMatchesFormId(blob.pathname, formId))
    if (match) return match.pathname
    hasMore = page.hasMore
    cursor = page.cursor
  }
  return null
}

async function readFormAtPath(pathname) {
  const result = await getFormObject(pathname)
  if (!result || result.statusCode !== 200 || !result.stream) return null
  const payload = JSON.parse(await streamToUtf8(result.stream))
  return { pathname, payload }
}

export async function loadFormById(formId) {
  const id = String(formId || '').trim()
  if (!formStoreReady() || !id) return null
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return null
  try {
    return await readFormAtPath(pathname)
  } catch {
    return null
  }
}

/** Load the stored file the caller named, when it belongs to this form id. */
export async function loadFormByPathname(pathname, formId) {
  const path = String(pathname || '').trim()
  const id = String(formId || '').trim()
  if (!formStoreReady() || !path.startsWith(FORM_PREFIX) || !path.endsWith('.json') || path.includes('..')) {
    return null
  }
  if (id && !pathnameMatchesFormId(path, id) && path !== `${FORM_PREFIX}${id}.json`) return null
  try {
    return await readFormAtPath(path)
  } catch {
    return null
  }
}

/** Drop one pathname from the status index after that form file is deleted. */
export async function removeStatusIndexPath(pathname) {
  const path = String(pathname || '').trim()
  if (!formStoreReady() || !path) return false
  const index = await readStatusIndex()
  if (!Object.prototype.hasOwnProperty.call(index, path)) return false
  delete index[path]
  await writeStatusIndex(index)
  return true
}

/** True when the payload holds a saved English translation. */
export function payloadHasTranslation(payload) {
  return Boolean(String(payload?.translation?.translated || '').trim())
}

export async function saveFormPayload(pathname, payload) {
  const path = String(pathname || '').trim()
  if (!formStoreReady() || !path.startsWith(FORM_PREFIX)) return false
  if (payload && typeof payload === 'object') syncAttendedHighSchool(payload)
  await putFormObject(path, JSON.stringify(payload), { allowOverwrite: true })
  const hasTranslation = payloadHasTranslation(payload)
  const index = await readStatusIndex()
  const prev = index[path]
  if (prev && prev.hasTranslation !== hasTranslation) {
    index[path] = { ...prev, hasTranslation }
    await writeStatusIndex(index)
  }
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
      translationRunning: row?.translationRunning === true,
      hasTranslation: row?.hasTranslation === true,
      ...signupStatusFields(row),
      ...i94StatusFields(row),
      ...paymentStatusFields(row),
    }
  }
  return statuses
}

export async function readApplicantFillStatus(formId) {
  const id = String(formId || '').trim()
  if (!formStoreReady() || !id) return null
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return null
  const row = index[pathname] || {}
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

/** Move one applicant forward. A lower status leaves the stored one in place. */
export async function setApplicantFillStatus(formId, requested, { restart = false, detail = '' } = {}) {
  const id = String(formId || '').trim()
  if (!formStoreReady()) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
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
    await writeStatusIndex(index)
  }
  await shadowStatusUpdate({ formId: id, field: 'fillStatus', status: applied.status })
  return {
    ok: true,
    fillStatus: applied.status,
    fillStatusAt: index[pathname].fillStatusAt || null,
    fillDetail: index[pathname].fillDetail || '',
    unchanged: applied.unchanged,
  }
}

const SIGNUP_RESTART_FROM = new Set(['finished_failure', 'finished_success'])

/** Move the US sign-up stage. A new run can start again after it finishes. */
export async function setApplicantSignupStatus(formId, requested, { restart = false, detail = '', username = '' } = {}) {
  const id = String(formId || '').trim()
  if (!formStoreReady()) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return { ok: false, status: 404, error: 'Form not found' }
  const prev = index[pathname] || {}
  const requestedStatus = normalizeFillStatus(requested)
  const current = normalizeFillStatus(prev.signupStatus)
  const cleanUsername = String(username || '').trim().slice(0, 120)
  const applied = restart && SIGNUP_RESTART_FROM.has(current) && requestedStatus
    ? { ok: true, status: requestedStatus, unchanged: false }
    : nextSignupStatus(prev.signupStatus, requested)
  if (!applied.ok) return { ok: false, status: 400, error: applied.error }
  const usernameChanged = Boolean(cleanUsername) && cleanUsername !== String(prev.visaAccountUsername || '')
  if (!applied.unchanged || usernameChanged) {
    const note = applied.status === 'finished_failure' ? String(detail || '').trim().slice(0, 300) : ''
    const keptUsername = cleanUsername || String(prev.visaAccountUsername || '').trim()
    index[pathname] = {
      ...prev,
      signupStatus: applied.status,
      signupStatusAt: applied.unchanged ? (prev.signupStatusAt || new Date().toISOString()) : new Date().toISOString(),
      signupDetail: note,
      ...(keptUsername ? { visaAccountUsername: keptUsername } : {}),
    }
    await writeStatusIndex(index)
  }
  await shadowStatusUpdate({ formId: id, field: 'signupStatus', status: applied.status })
  const row = index[pathname]
  return {
    ok: true,
    signupStatus: applied.status,
    signupStatusAt: row.signupStatusAt || null,
    signupDetail: applied.status === 'finished_failure' ? (row.signupDetail || '') : '',
    visaAccountUsername: String(row.visaAccountUsername || ''),
    unchanged: applied.unchanged && !usernameChanged,
    statusUnchanged: applied.unchanged,
  }
}

const PAYMENT_RESTART_FROM = new Set(['finished_failure', 'finished_success'])

/** Move the MRV fee payment stage. A new run can start again after it finishes. */
export async function setApplicantPaymentStatus(formId, requested, { restart = false, detail = '' } = {}) {
  const id = String(formId || '').trim()
  if (!formStoreReady()) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return { ok: false, status: 404, error: 'Form not found' }
  const prev = index[pathname] || {}
  const requestedStatus = normalizeFillStatus(requested)
  const current = normalizeFillStatus(prev.paymentStatus)
  const applied = restart && PAYMENT_RESTART_FROM.has(current) && requestedStatus
    ? { ok: true, status: requestedStatus, unchanged: false }
    : nextSignupStatus(prev.paymentStatus, requested)
  if (!applied.ok) return { ok: false, status: 400, error: applied.error }
  if (!applied.unchanged) {
    const note = applied.status === 'finished_failure' ? String(detail || '').trim().slice(0, 300) : ''
    index[pathname] = {
      ...prev,
      paymentStatus: applied.status,
      paymentStatusAt: new Date().toISOString(),
      paymentDetail: note,
    }
    await writeStatusIndex(index)
  }
  await shadowStatusUpdate({ formId: id, field: 'paymentStatus', status: applied.status })
  const row = index[pathname]
  return {
    ok: true,
    paymentStatus: applied.status,
    paymentStatusAt: row.paymentStatusAt || null,
    paymentDetail: applied.status === 'finished_failure' ? (row.paymentDetail || '') : '',
    unchanged: applied.unchanged,
  }
}

const I94_RESTART_FROM = new Set(['finished_failure', 'finished_success', 'sent_to_monday'])

/** Move the I-94 stage. A new run can start again after a finished lookup. */
export async function setApplicantI94Status(formId, requested, { restart = false, detail = '' } = {}) {
  const id = String(formId || '').trim()
  if (!formStoreReady()) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return { ok: false, status: 404, error: 'Form not found' }
  const prev = index[pathname] || {}
  const requestedStatus = normalizeFillStatus(requested)
  const current = normalizeFillStatus(prev.i94Status)
  let applied
  if (restart && I94_RESTART_FROM.has(current) && requestedStatus) {
    applied = { ok: true, status: requestedStatus, unchanged: false }
  } else {
    applied = nextFillStatus(prev.i94Status, requested)
  }
  if (!applied.ok) return { ok: false, status: 400, error: applied.error }
  if (!applied.unchanged) {
    const note = applied.status === 'finished_failure' ? String(detail || '').trim().slice(0, 300) : ''
    index[pathname] = {
      ...prev,
      i94Status: applied.status,
      i94StatusAt: new Date().toISOString(),
      i94Detail: note,
    }
    await writeStatusIndex(index)
  }
  await shadowStatusUpdate({ formId: id, field: 'i94Status', status: applied.status })
  const row = index[pathname]
  return {
    ok: true,
    i94Status: applied.status,
    i94StatusAt: row.i94StatusAt || null,
    i94Detail: applied.status === 'finished_failure' ? (row.i94Detail || '') : '',
    unchanged: applied.unchanged,
  }
}

/**
 * Point the form at the new confirmation or application PDF and return keys
 * the caller should delete. A re-run keeps one file of each kind.
 * @param {string} formId
 * @param {{ key: string, fileName: string, bucket?: string }} file
 * @returns {Promise<string[]>}
 */
export async function recordSubmittedPdf(formId, { key, fileName, bucket } = {}) {
  const id = String(formId || '').trim()
  const field = ds160SubmittedPdfField(fileName)
  const objectKey = String(key || '').trim()
  if (!formStoreReady() || !id || !field || !objectKey) return []
  const loaded = await loadFormById(id)
  if (!loaded?.pathname || !loaded.payload || typeof loaded.payload !== 'object') return []
  const data = loaded.payload.data && typeof loaded.payload.data === 'object' ? loaded.payload.data : {}
  const nameOptions = {
    firstName: data.firstNameEnglish || data.firstName,
    lastName: data.lastNameEnglish || data.lastName,
  }
  const { documents, removedKeys } = replaceSubmittedPdfDocument(loaded.payload.s3Documents, {
    field,
    key: objectKey,
    ...(bucket ? { bucket } : {}),
  })
  const alternates = [
    ...ds160SubmittedPdfKeys(id),
    ...ds160SubmittedPdfKeys(id, nameOptions),
  ]
    .filter((item) => item.field === field && item.key !== objectKey)
    .map((item) => item.key)
  const previous = Array.isArray(loaded.payload.s3Documents) ? loaded.payload.s3Documents : []
  loaded.payload.s3Documents = documents
  if (JSON.stringify(previous) !== JSON.stringify(documents)) {
    await saveFormPayload(loaded.pathname, loaded.payload)
  }
  return [...new Set([...removedKeys, ...alternates])]
}

/** Stamp portal status when CEAC confirmation/application PDFs land in S3. */
export async function stampDs160FilledAt(formId) {
  const id = String(formId || '').trim()
  if (!formStoreReady() || !id) return false
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return false
  const prev = index[pathname] || {}
  if (effectiveDs160FilledAt(prev)) return false
  index[pathname] = { ...prev, ds160FilledAt: new Date().toISOString() }
  await writeStatusIndex(index)
  return true
}

/**
 * Open a new DS-160 round. Questionnaire answers and the I-94 check stay.
 * Translation, official fill, Monday, embassy sign-up, and fee payment go back to the start.
 */
export async function resetApplicantSteps(formId) {
  const id = String(formId || '').trim()
  if (!formStoreReady()) return { ok: false, status: 503, error: 'Status store is not configured' }
  if (!id) return { ok: false, status: 400, error: 'Missing form id' }
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return { ok: false, status: 404, error: 'Form not found' }
  const prev = index[pathname] || {}
  const now = new Date().toISOString()
  index[pathname] = {
    ...prev,
    fillStatus: 'draft',
    fillStatusAt: now,
    fillDetail: '',
    ds160FilledAt: null,
    roundStartedAt: now,
    signupStatus: '',
    signupStatusAt: null,
    signupDetail: '',
    paymentStatus: '',
    paymentStatusAt: null,
    paymentDetail: '',
    translationRunning: false,
  }
  await writeStatusIndex(index)
  await shadowSubmissionCycle(id)
  return { ok: true, fillStatus: 'draft', fillStatusAt: now, roundStartedAt: now }
}

/** Share a running translation with every open portal. A finished job clears it. */
export async function setTranslationRunning(formId, running) {
  const id = String(formId || '').trim()
  if (!formStoreReady() || !id) return false
  const index = await readStatusIndex()
  const pathname = await findFormPathname(id, index)
  if (!pathname) return false
  const prev = index[pathname] || {}
  const next = running === true
  if (prev.translationRunning === true && next) return true
  if (prev.translationRunning !== true && !next) return true
  index[pathname] = { ...prev, translationRunning: next }
  await writeStatusIndex(index)
  return true
}
