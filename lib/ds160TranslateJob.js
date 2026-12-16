/**
 * DS-160 translation jobs. The portal posts a job to the translation routine
 * and stores the callback here. Tokens are kept only as sha256 hashes.
 */
import crypto from 'node:crypto'

import { isDs160SubmittedPdfField } from './ds160SubmittedPdfs.js'
import { TRANSLATION_PDF_FIELD } from './translationPdf.js'

export const TRANSLATE_SCHEMA = 'ds160_israel_form_v1'
export const IDEMPOTENCY_MS = 10 * 60 * 1000
export const QUEUED_TIMEOUT_MS = 3 * 60 * 1000
export const VALIDATING_TIMEOUT_MS = 10 * 60 * 1000
export const INLINE_BODY_LIMIT = 1_000_000

const FINAL_STATUSES = new Set(['invalid', 'valid', 'error'])

export function translateMode(env = process.env) {
  return String(env.DS160_TRANSLATE_MODE || '').trim().toLowerCase() === 'openai' ? 'openai' : 'routine'
}

export function portalBaseUrl(env = process.env) {
  const explicit = String(env.PORTAL_BASE_URL || '').trim().replace(/\/+$/, '')
  if (explicit) return explicit
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
  if (env.VERCEL_URL) return `https://${env.VERCEL_URL}`
  return ''
}

export function safeFormId(value) {
  const id = String(value || '').trim()
  if (!id || id === 'incomplete' || !/^[a-zA-Z0-9_-]{1,120}$/.test(id)) return ''
  return id
}

export function safeJobId(value) {
  const id = String(value || '').trim()
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return ''
  return id
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

export function tokenMatches(token, hash) {
  const raw = String(token || '')
  const stored = String(hash || '')
  if (!raw || !/^[a-f0-9]{64}$/i.test(stored)) return false
  const got = crypto.createHash('sha256').update(raw).digest()
  const want = Buffer.from(stored, 'hex')
  if (got.length !== want.length) return false
  return crypto.timingSafeEqual(got, want)
}

export function currentJobKey(formId) {
  const id = safeFormId(formId)
  return id ? `forms-meta/ds160-translate/${id}.json` : ''
}

export function historyJobKey(jobId) {
  const id = safeJobId(jobId)
  return id ? `forms-meta/ds160-translate-jobs/${id}.json` : ''
}

export function applicantNameFromData(data) {
  const record = data && typeof data === 'object' ? data : {}
  const english = [record.firstNameEnglish, record.lastNameEnglish]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ')
  if (english) return english
  return [record.firstName, record.lastName]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ')
}

function mimeFromName(fileName) {
  const name = String(fileName || '').toLowerCase()
  if (name.endsWith('.pdf')) return 'application/pdf'
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  if (name.endsWith('.gif')) return 'image/gif'
  if (name.endsWith('.webp')) return 'image/webp'
  return 'application/octet-stream'
}

/** Intake scans the routine should read. Filled DS-160 PDFs and our own translation PDF stay out. */
export function intakeDocuments(s3Documents) {
  const out = []
  for (const doc of Array.isArray(s3Documents) ? s3Documents : []) {
    const field = String(doc?.field || '').trim()
    const key = String(doc?.key || '').trim()
    if (!field || !key || field === TRANSLATION_PDF_FIELD || isDs160SubmittedPdfField(field)) continue
    const fileName = key.includes('/') ? key.slice(key.lastIndexOf('/') + 1) : key
    out.push({
      field,
      key,
      fileName: fileName || `${field}.bin`,
      mimeType: mimeFromName(fileName),
    })
  }
  return out
}

export function reusableInFlightJob(job, now, force) {
  if (force || !job) return false
  if (job.status !== 'queued' && job.status !== 'validating') return false
  const started = Date.parse(job.startedAt)
  if (!Number.isFinite(started)) return false
  return now - started < IDEMPOTENCY_MS
}

/**
 * Read-time status. A late callback can still land because the stored status is left as-is.
 * @param {{ status?: string, startedAt?: string } | null | undefined} job
 * @param {number} [now]
 */
export function displayedStatus(job, now = Date.now()) {
  if (!job) return 'none'
  const started = Date.parse(job.startedAt || '')
  const age = Number.isFinite(started) ? now - started : 0
  if (job.status === 'queued' && age > QUEUED_TIMEOUT_MS) return 'timeout'
  if (job.status === 'validating' && age > VALIDATING_TIMEOUT_MS) return 'timeout'
  return job.status || 'none'
}

function timeoutDetail(job) {
  return job?.status === 'queued'
    ? 'הבדיקה לא התחילה בזמן.'
    : 'התרגום לא הסתיים בזמן.'
}

/**
 * Fields the staff UI may see. translatorNotes stay off this object.
 * `translated` is included on valid so Continue can hand the same text to the filler.
 */
export function clientJobView(job, now = Date.now(), { pdfUrl = '' } = {}) {
  if (!job) {
    return {
      status: 'none',
      jobId: null,
      issues: [],
      warnings: [],
      detail: '',
      fileName: '',
      pdfUrl: '',
      mondayUpload: '',
      mondayUploadError: '',
      translated: '',
    }
  }
  const status = displayedStatus(job, now)
  const valid = status === 'valid'
  return {
    status,
    jobId: job.jobId || null,
    issues: status === 'invalid' && Array.isArray(job.issues) ? job.issues : [],
    warnings: valid && Array.isArray(job.warnings) ? job.warnings : [],
    detail: status === 'timeout' ? timeoutDetail(job) : (status === 'error' ? String(job.detail || '') : ''),
    fileName: valid ? String(job.fileName || '') : '',
    pdfUrl: valid ? String(pdfUrl || '') : '',
    mondayUpload: valid ? String(job.mondayUpload || '') : '',
    mondayUploadError: valid ? String(job.mondayUploadError || '') : '',
    translated: valid ? String(job.translated || '') : '',
  }
}

export function decodePdfBase64(value) {
  const clean = String(value || '').replace(/\s/g, '').replace(/^data:application\/pdf;base64,/, '')
  if (!clean || clean.length > 6_500_000) return null
  const buf = Buffer.from(clean, 'base64')
  if (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') return null
  return buf
}

export function normalizeIssues(value) {
  if (!Array.isArray(value)) return []
  const items = value.map((item) => ({
    field: String(item?.field || '').slice(0, 200),
    label: String(item?.label || '').slice(0, 300),
    severity: item?.severity === 'warning' ? 'warning' : 'error',
    message: String(item?.message || '').slice(0, 2000),
  })).filter((item) => item.field || item.label || item.message)
  const rank = (item) => (item.severity === 'warning' ? 1 : 0)
  return items.sort((a, b) => rank(a) - rank(b))
}

export function translatorNoteList(value) {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 100)
}

/**
 * @returns {{ kind: 'ignore', httpStatus: number, response: object } | { kind: 'apply', patch: object }}
 */
export function planCallback(job, body) {
  const incomingJobId = String(body?.jobId || '')
  if (!incomingJobId || incomingJobId !== String(job?.jobId || '')) {
    return { kind: 'ignore', httpStatus: 200, response: { ignored: 'stale job' } }
  }
  const status = String(body?.status || '')
  if (status === 'validating' && FINAL_STATUSES.has(job.status)) {
    return { kind: 'ignore', httpStatus: 200, response: { ignored: 'late validating' } }
  }
  if (status === 'valid' && job.status === 'valid') {
    return { kind: 'ignore', httpStatus: 200, response: { ok: true } }
  }
  if (job.status === 'valid') {
    return { kind: 'ignore', httpStatus: 200, response: { ignored: 'already valid' } }
  }
  if (status === 'validating') {
    return { kind: 'apply', patch: { status: 'validating' } }
  }
  if (status === 'invalid') {
    return { kind: 'apply', patch: { status: 'invalid', issues: normalizeIssues(body.issues) } }
  }
  if (status === 'error') {
    return {
      kind: 'apply',
      patch: { status: 'error', detail: String(body?.detail || '').slice(0, 500) },
    }
  }
  if (status === 'valid') {
    return { kind: 'apply', patch: { status: 'valid' } }
  }
  return { kind: 'ignore', httpStatus: 400, response: { error: 'Unknown status' } }
}

export function buildWebhookBody(input, { inlineLimit = INLINE_BODY_LIMIT } = {}) {
  const body = {
    task: 'translate',
    jobId: input.jobId,
    formId: input.formId,
    applicantName: input.applicantName || '',
    schema: TRANSLATE_SCHEMA,
    data: input.data,
    completeness: input.completeness,
    documents: input.documents || [],
    callbackUrl: input.callbackUrl,
    callbackToken: input.callbackToken,
  }
  if (input.mondayItemId) body.mondayItemId = input.mondayItemId
  if (JSON.stringify(body).length <= inlineLimit) {
    return { body, payloadSnapshot: null }
  }
  const remote = {
    task: 'translate',
    jobId: input.jobId,
    formId: input.formId,
    applicantName: input.applicantName || '',
    schema: TRANSLATE_SCHEMA,
    payloadUrl: input.payloadUrl,
    payloadToken: input.payloadToken,
    callbackUrl: input.callbackUrl,
    callbackToken: input.callbackToken,
  }
  if (input.mondayItemId) remote.mondayItemId = input.mondayItemId
  return {
    body: remote,
    payloadSnapshot: {
      formId: input.formId,
      data: input.data,
      completeness: input.completeness,
      documents: input.documents || [],
    },
  }
}

export function memoryJobStore() {
  /** @type {Map<string, object>} */
  const jobs = new Map()
  return {
    async get(formId) {
      const row = jobs.get(String(formId || ''))
      return row ? structuredClone(row) : null
    },
    async put(job) {
      const copy = structuredClone(job)
      delete copy.callbackToken
      delete copy.payloadToken
      delete copy.pdfBase64
      jobs.set(String(copy.formId || ''), copy)
      return structuredClone(copy)
    },
  }
}
