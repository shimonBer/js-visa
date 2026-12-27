/**
 * DS-160 translation jobs (contract v2).
 * The portal posts only ids to the translation routine. The bot reads the
 * intake from the portal and calls back with JSON. Tokens are stored as sha256.
 */
import crypto from 'node:crypto'

import { isDs160SubmittedPdfField } from './ds160SubmittedPdfs.js'
import { TRANSLATION_PDF_FIELD } from './translationPdf.js'
import { syncAttendedHighSchool } from './syncAttendedHighSchool.js'

export const JOB_TIMEOUT_MS = 20 * 60 * 1000

const FINAL_STATUSES = new Set(['invalid', 'valid', 'error'])
const BULKY_KEYS = new Set(['translation', 'filemeta', 'attachments', 'pdfbase64', 's3documents'])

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

export function translationPdfFileName(applicantName, formId) {
  const name = String(applicantName || '').replace(/[^A-Za-z0-9]/g, '')
  const id = safeFormId(formId) || 'form'
  return `DS160_Translation_${name}${id}.pdf`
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

/**
 * Intake frozen onto the job. Fingerprints and other bulky metadata stay off
 * so the bot never receives the blob that truncated the v1 webhook.
 */
export function intakeSnapshot(data, s3Documents, completeness) {
  const source = data && typeof data === 'object' ? data : {}
  const clean = {}
  for (const [key, value] of Object.entries(source)) {
    if (/fingerprint/i.test(key)) continue
    if (BULKY_KEYS.has(String(key).toLowerCase())) continue
    if (typeof value === 'string' && value.length > 8000) continue
    clean[key] = value
  }
  const snapshotData = structuredClone(clean)
  syncAttendedHighSchool(snapshotData)
  const given = completeness && typeof completeness === 'object' ? completeness : null
  return {
    data: snapshotData,
    documents: intakeDocuments(s3Documents).map(({ field, key, fileName, mimeType }) => ({
      field,
      key,
      fileName,
      mimeType,
    })),
    completeness: given,
  }
}

export function webhookBody({ jobId, formId, applicantName, callbackUrl, jobUrl, jobToken, agent_email = null }) {
  return {
    task: 'translate',
    jobId,
    formId,
    applicantName: applicantName || '',
    callbackUrl,
    jobUrl,
    jobToken,
    agent_email: agent_email || null,
  }
}

function isLegacyInFlight(job) {
  if (!job) return false
  if (job.status === 'validating') return true
  return (job.status === 'queued' || job.status === 'processing') && !job.snapshot
}

/** A v1 queued/validating job, or a v2 job with no callback for 20 minutes. */
export function jobTimedOut(job, now = Date.now()) {
  if (!job) return false
  if (isLegacyInFlight(job)) return true
  if (job.status !== 'queued' && job.status !== 'processing') return false
  const started = Date.parse(job.startedAt || '')
  if (!Number.isFinite(started)) return true
  return now - started > JOB_TIMEOUT_MS
}

export function reusableInFlightJob(job, now, force) {
  if (force || !job) return false
  if (job.status !== 'queued' && job.status !== 'processing') return false
  return !jobTimedOut(job, now)
}

/**
 * @param {{ status?: string, startedAt?: string, detail?: string, snapshot?: object } | null | undefined} job
 * @param {number} [now]
 */
export function displayedStatus(job, now = Date.now()) {
  if (!job) return 'none'
  if (job.status === 'error' && job.detail === 'timeout') return 'timeout'
  if (jobTimedOut(job, now)) return 'timeout'
  return job.status || 'none'
}

function timeoutDetail() {
  return 'התרגום לא הסתיים בזמן.'
}

function publicMondayUpload(value) {
  const upload = String(value || '')
  return upload === 'requested' ? 'pending' : upload
}

/**
 * Fields the staff UI may see. translatorNotes and sections stay off this object.
 * reviewText is included on valid so Continue can hand it to the filler.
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
      pdfStatus: '',
      mondayUpload: '',
      mondayUploadError: '',
      reviewText: '',
      fingerprint: '',
    }
  }
  const status = displayedStatus(job, now)
  const valid = status === 'valid'
  return {
    status,
    jobId: job.jobId || null,
    issues: status === 'invalid' && Array.isArray(job.issues) ? job.issues : [],
    warnings: valid && Array.isArray(job.warnings) ? job.warnings : [],
    detail: status === 'timeout' ? timeoutDetail() : (status === 'error' ? String(job.detail || '') : ''),
    fileName: valid ? String(job.fileName || '') : '',
    pdfUrl: valid ? String(pdfUrl || '') : '',
    pdfStatus: valid ? String(job.pdfStatus || '') : '',
    mondayUpload: valid ? publicMondayUpload(job.mondayUpload) : '',
    mondayUploadError: valid ? String(job.mondayUploadError || '') : '',
    reviewText: valid ? String(job.reviewText || '') : '',
    fingerprint: String(job.fingerprint || ''),
  }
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

export function normalizeSections(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 40).map((section) => ({
    title: String(section?.title || '').slice(0, 200),
    rows: (Array.isArray(section?.rows) ? section.rows : []).slice(0, 400).map((row) => {
      const type = row?.type === 'money' || row?.type === 'heading' ? row.type : ''
      const item = {
        label: String(row?.label || '').slice(0, 300),
        value: row?.value == null ? '' : String(row.value).slice(0, 2000),
      }
      if (type) item.type = type
      return item
    }),
  })).filter((section) => section.title || section.rows.length)
}

export function translatorNoteList(value) {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 100)
}

function timeoutMarked(job) {
  return job?.status === 'error' && job?.detail === 'timeout'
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
  const lateProgress = status === 'processing' || status === 'validating'
  if (lateProgress && FINAL_STATUSES.has(job.status)) {
    return { kind: 'ignore', httpStatus: 200, response: { ignored: 'late processing' } }
  }
  if (status === 'valid' && job.status === 'valid') {
    return { kind: 'ignore', httpStatus: 200, response: { ok: true } }
  }
  if (job.status === 'valid') {
    return { kind: 'ignore', httpStatus: 200, response: { ignored: 'already valid' } }
  }
  if (job.status === 'error' && !timeoutMarked(job) && (status === 'valid' || status === 'invalid')) {
    return { kind: 'ignore', httpStatus: 200, response: { ignored: 'already error' } }
  }
  if (status === 'processing') {
    return { kind: 'apply', patch: { status: 'processing' } }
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

function cleanJob(job) {
  const copy = structuredClone(job)
  delete copy.callbackToken
  delete copy.payloadToken
  delete copy.jobToken
  delete copy.pdfBase64
  return copy
}

export function memoryJobStore() {
  /** @type {Map<string, object>} */
  const byForm = new Map()
  /** @type {Map<string, object>} */
  const byJob = new Map()
  return {
    async get(formId) {
      const row = byForm.get(String(formId || ''))
      return row ? structuredClone(row) : null
    },
    async getByJobId(jobId) {
      const row = byJob.get(String(jobId || ''))
      return row ? structuredClone(row) : null
    },
    async put(job) {
      const copy = cleanJob(job)
      byForm.set(String(copy.formId || ''), copy)
      if (copy.jobId) byJob.set(String(copy.jobId), structuredClone(copy))
      return structuredClone(copy)
    },
  }
}
