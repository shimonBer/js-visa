/**
 * Returning-client rounds on the same form id.
 * Stored on the form payload as `submissions` (beside `data`, not inside it)
 * so translation, Monday, and webhooks keep receiving the questionnaire itself.
 * Older forms have no array: one round is derived from the translation,
 * the DS-160 files, or the fill status.
 */
import { normalizeFillStatus } from '../../lib/applicantFillStatus.js'
import { FIELD_META } from './formCompleteness.js'
import { DS160_APPLICATION_FIELD, DS160_CONFIRMATION_FIELD, submittedPdfsFromDocuments } from './ds160SubmittedPdfs.js'

function applicationIdFromData(data) {
  const form = data && typeof data === 'object' ? data : {}
  const direct = [form.ds160ApplicationId, form.applicationId, form.appId, form.ceacApplicationId]
  for (const value of direct) {
    const id = String(value || '').replace(/[^a-z0-9]/gi, '').toUpperCase()
    if (id.startsWith('AA') && id.length >= 10) return id.slice(0, 10)
  }
  return ''
}

const STATUSES = new Set(['in_review', 'received', 'ds160_ready'])
const KINDS = new Set(['initial', 'correction', 'after_refusal'])

const SKIP_ROOT = new Set([
  'ocrReviews',
  'formUUID',
  'formStartedDate',
  'parentId',
  'familyShell',
  'mondayItemId',
  'mondayItemUrl',
  'mondayParentItemId',
  'mondayParentItemUrl',
  'mondayBoardId',
  'mondaySubitemBoardId',
  'mondayDs160PdfKeys',
  'mondayTranslationFingerprint',
  'guestSubmittedAt',
])

const EXTRA_LABELS = {
  refusedOrDeniedUS: 'סירוב לוויזה אמריקאית',
  refusedOrDeniedExplanation: 'הסבר הסירוב',
  socialSecurityNumber: 'מספר Social Security',
  hasSocialSecurityNumber: 'מספר Social Security',
  visaNumber: 'מספר הוויזה',
  lastVisaIssueDate: 'תאריך הנפקת הוויזה',
  lastVisaExpirationDate: 'תוקף הוויזה',
  departureDateUS: 'תאריך עזיבה מארה״ב',
  plannedStayValue: 'משך השהייה',
  plannedStayUnit: 'יחידת משך השהייה',
  currentOccupation: 'עיסוק נוכחי',
  jobTitle: 'תפקיד',
  employerName: 'שם המעסיק',
  studentInstitutionName: 'מוסד לימודים',
  studentDegree: 'תחום לימוד',
  passportIssueDate: 'תאריך הנפקת הדרכון',
  passportExpirationDate: 'תוקף הדרכון',
  passportId: 'מספר דרכון',
}

export const SUBMISSION_STATUS_LABEL = {
  in_review: 'ממתין להפקת DS-160',
  received: 'ממתין להפקת DS-160',
  ds160_ready: 'הפקת DS-160 רשמי הושלמה',
}

/**
 * Same completion signal as the staff pipeline's "מילוי רשמי" checkmark:
 * a successful or Monday-sent fill, or a CEAC stamp on an older row.
 */
export function officialDs160Complete(record = {}) {
  const status = normalizeFillStatus(record?.fillStatus)
  if (status === 'finished_success' || status === 'sent_to_monday') return true
  if (!status && String(record?.ds160FilledAt || '').trim()) return true
  return false
}

export function markLatestOfficialDs160(submissions) {
  if (!Array.isArray(submissions) || !submissions.length) return submissions || []
  const last = submissions.length - 1
  if (submissions[last]?.status === 'ds160_ready') return submissions
  return submissions.map((row, index) => (
    index === last ? { ...row, status: 'ds160_ready' } : row
  ))
}

export function submissionStatusLabel(status) {
  return SUBMISSION_STATUS_LABEL[status] || SUBMISSION_STATUS_LABEL.in_review
}

/** A round counts as a submission only after the official DS-160 fill finished. */
export function isOfficialSubmission(row) {
  return row?.status === 'ds160_ready'
}

export function officialSubmissions(submissions) {
  return (Array.isArray(submissions) ? submissions : []).filter(isOfficialSubmission)
}

export function formatSubmissionDate(iso) {
  const date = new Date(String(iso || ''))
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function pdfOrNull(value) {
  if (!value || typeof value !== 'object') return null
  const key = String(value.key || '').trim()
  const field = String(value.field || '').trim()
  if (!key || !field) return null
  return { field, key, fileName: String(value.fileName || '') }
}

function pdfFromList(pdfs, field) {
  const doc = (pdfs || []).find((item) => item?.field === field && item.key)
  if (!doc) return null
  return { field: doc.field, key: doc.key, fileName: doc.fileName || '' }
}

function isFileLike(value) {
  if (!value || typeof value !== 'object') return false
  if (typeof File !== 'undefined' && value instanceof File) return true
  if (typeof FileList !== 'undefined' && value instanceof FileList) return true
  return false
}

export function comparableSnapshot(data) {
  try {
    return JSON.parse(JSON.stringify(data ?? {}, (key, value) => {
      if (key === 'ocrReviews' || key === 'scan') return undefined
      if (isFileLike(value)) return undefined
      return value
    })) || {}
  } catch {
    return {}
  }
}

function canon(value) {
  if (value == null) return ''
  if (typeof value === 'boolean') return value ? 'true' : ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || trimmed === 'no' || trimmed === 'false') return ''
    return trimmed
  }
  return null
}

function walkDiff(base, next, prefix, out) {
  if (Array.isArray(base) || Array.isArray(next)) {
    const left = Array.isArray(base) ? base : []
    const right = Array.isArray(next) ? next : []
    const length = Math.max(left.length, right.length)
    for (let index = 0; index < length; index += 1) {
      const path = prefix ? `${prefix}.${index}` : String(index)
      walkDiff(left[index], right[index], path, out)
    }
    return
  }
  const baseIsObject = base && typeof base === 'object'
  const nextIsObject = next && typeof next === 'object'
  if (baseIsObject || nextIsObject) {
    const left = baseIsObject ? base : {}
    const right = nextIsObject ? next : {}
    const keys = new Set([...Object.keys(left), ...Object.keys(right)])
    for (const key of keys) {
      if (key === 'scan' || key === 'ocrReviews') continue
      if (!prefix && SKIP_ROOT.has(key)) continue
      const path = prefix ? `${prefix}.${key}` : key
      walkDiff(left[key], right[key], path, out)
    }
    return
  }
  if ((canon(base) || '') !== (canon(next) || '')) out.push(prefix)
}

export function changedFieldPaths(baseline, current) {
  const out = []
  walkDiff(baseline && typeof baseline === 'object' ? baseline : {}, current && typeof current === 'object' ? current : {}, '', out)
  return out.filter(Boolean)
}

function labelForPath(path) {
  if (!path) return ''
  if (FIELD_META[path]?.label) return FIELD_META[path].label
  const normalized = path.replace(/\.\d+\./g, '.0.')
  if (FIELD_META[normalized]?.label) return FIELD_META[normalized].label
  if (EXTRA_LABELS[path]) return EXTRA_LABELS[path]
  const leaf = path.split('.').pop()
  if (EXTRA_LABELS[leaf]) return EXTRA_LABELS[leaf]
  if (FIELD_META[leaf]?.label) return FIELD_META[leaf].label
  return ''
}

export function describeChangedFields(paths) {
  const labels = []
  const seen = new Set()
  let unlabeled = 0
  for (const path of paths || []) {
    const label = labelForPath(path)
    if (!label) {
      unlabeled += 1
      continue
    }
    if (seen.has(label)) continue
    seen.add(label)
    labels.push(label)
  }
  return { labels, unlabeled, total: (paths || []).length }
}

function normalizeSubmission(raw, index) {
  const round = Number(raw?.round) > 0 ? Number(raw.round) : index + 1
  const status = STATUSES.has(raw?.status) ? raw.status : 'in_review'
  const kind = KINDS.has(raw?.kind) ? raw.kind : (round === 1 ? 'initial' : 'correction')
  return {
    round,
    submittedAt: typeof raw?.submittedAt === 'string' ? raw.submittedAt : '',
    kind,
    status,
    confirmationNumber: String(raw?.confirmationNumber || '').trim(),
    confirmationPdf: pdfOrNull(raw?.confirmationPdf),
    applicationPdf: pdfOrNull(raw?.applicationPdf),
    snapshot: raw?.snapshot && typeof raw.snapshot === 'object' && !Array.isArray(raw.snapshot)
      ? raw.snapshot
      : null,
  }
}

function attachFreshArtifacts(submissions, pdfs, applicationId) {
  const id = String(applicationId || '').trim()
  const confirmation = pdfFromList(pdfs, DS160_CONFIRMATION_FIELD)
  const application = pdfFromList(pdfs, DS160_APPLICATION_FIELD)
  if (!id && !confirmation && !application) return submissions
  const ownerByNumber = id
    ? [...submissions].reverse().find((row) => row.confirmationNumber && row.confirmationNumber === id)
    : null
  const owner = ownerByNumber || [...submissions].reverse().find((row) => !row.confirmationNumber)
  if (!owner) return submissions
  if (owner.confirmationNumber && id && owner.confirmationNumber !== id) return submissions
  return submissions.map((row) => {
    if (row !== owner) return row
    const confirmationNumber = row.confirmationNumber || id
    const hasArtifact = Boolean(confirmationNumber || confirmation || application || row.confirmationPdf || row.applicationPdf)
    return {
      ...row,
      confirmationNumber,
      status: hasArtifact && (confirmationNumber || confirmation || application) ? 'ds160_ready' : row.status,
      confirmationPdf: row.confirmationPdf || confirmation,
      applicationPdf: row.applicationPdf || application,
    }
  })
}

function pastDraft(status) {
  const value = String(status || '').trim()
  return Boolean(value) && value !== 'draft'
}

function synthesizeLegacy(payload, extras, pdfs, applicationId) {
  const translation = payload?.translation && typeof payload.translation === 'object' ? payload.translation : null
  const hasTranslation = Boolean(
    extras.hasTranslation
    || (translation && (String(translation.translated || '').trim() || translation.savedAt || translation.fingerprint)),
  )
  const guestAt = String(payload?.guestSubmittedAt || payload?.data?.guestSubmittedAt || '').trim()
  const hasPdfs = pdfs.length > 0
  const hasAppId = Boolean(applicationId)
  const officialDone = officialDs160Complete({
    fillStatus: extras.fillStatus || payload?.fillStatus,
    ds160FilledAt: extras.ds160FilledAt || payload?.ds160FilledAt,
  })
  if (!hasTranslation && !pastDraft(extras.fillStatus) && !guestAt && !hasPdfs && !hasAppId && !officialDone) return null
  const submittedAt = String(translation?.savedAt || guestAt || payload?.updatedAt || payload?.createdAt || '').trim()
  const ready = hasPdfs || hasAppId || officialDone
  return {
    round: 1,
    submittedAt,
    kind: 'initial',
    status: ready ? 'ds160_ready' : 'in_review',
    confirmationNumber: applicationId,
    confirmationPdf: pdfFromList(pdfs, DS160_CONFIRMATION_FIELD),
    applicationPdf: pdfFromList(pdfs, DS160_APPLICATION_FIELD),
    snapshot: null,
  }
}

export function deriveSubmissions(payload, extras = {}) {
  const source = payload && typeof payload === 'object' ? payload : {}
  const formId = source.formId || source.data?.formUUID || ''
  const pdfs = submittedPdfsFromDocuments(source.s3Documents, formId)
  const applicationId = String(extras.applicationId || applicationIdFromData(source.data) || '').trim()
  const stored = Array.isArray(source.submissions)
    ? source.submissions.filter((item) => item && typeof item === 'object')
    : []
  const rounds = stored.length
    ? attachFreshArtifacts(stored.map(normalizeSubmission), pdfs, applicationId)
    : (() => {
      const legacy = synthesizeLegacy(source, extras, pdfs, applicationId)
      return legacy ? [legacy] : []
    })()
  if (officialDs160Complete({
    fillStatus: extras.fillStatus || source.fillStatus,
    ds160FilledAt: extras.ds160FilledAt || source.ds160FilledAt,
  })) {
    return markLatestOfficialDs160(rounds)
  }
  return rounds
}

export function recordSubmission(existing, { kind, snapshot, submittedAt } = {}) {
  const rounds = Array.isArray(existing) ? existing.map(normalizeSubmission) : []
  const round = rounds.reduce((max, row) => Math.max(max, row.round), 0) + 1
  const nextKind = KINDS.has(kind) ? kind : (round === 1 ? 'initial' : 'correction')
  return [
    ...rounds,
    {
      round,
      submittedAt: submittedAt || new Date().toISOString(),
      kind: nextKind,
      status: 'in_review',
      confirmationNumber: '',
      confirmationPdf: null,
      applicationPdf: null,
      snapshot: snapshot && typeof snapshot === 'object' ? snapshot : null,
    },
  ]
}

/** Customer-facing journey. Embassy interview booking is not one of these. */
export const CLIENT_JOURNEY_STEPS = [
  { id: 'fill', label: 'מילוי ואימות מסמכים' },
  { id: 'ds160', label: 'הפקת DS-160 רשמי' },
]

/**
 * 1-based step on the client-facing journey.
 * A value past the last step means the DS-160 is done and every stage is complete.
 */
export function clientJourneyStep(submissions) {
  const latest = Array.isArray(submissions) ? submissions[submissions.length - 1] : null
  if (!latest) return 1
  if (latest.status === 'ds160_ready') return CLIENT_JOURNEY_STEPS.length + 1
  return 2
}

export function clientJourneyStates(step) {
  const requested = Math.max(Number(step) || 1, 1)
  return CLIENT_JOURNEY_STEPS.map((item, index) => {
    const number = index + 1
    const state = number < requested ? 'done' : number === requested ? 'current' : 'upcoming'
    return { id: item.id, label: item.label, state }
  })
}

export function readinessCopy({ missing = 0, unverified = 0 } = {}) {
  const missingCount = Number(missing) || 0
  const unverifiedCount = Number(unverified) || 0
  if (!missingCount && !unverifiedCount) return { ready: true, text: 'הטופס מוכן לשליחה' }
  const parts = []
  if (missingCount === 1) parts.push('שדה חובה אחד חסר')
  else if (missingCount > 1) parts.push(`${missingCount} שדות חובה חסרים`)
  if (unverifiedCount === 1) parts.push('מסמך אחד ממתין לאישור')
  else if (unverifiedCount > 1) parts.push(`${unverifiedCount} מסמכים ממתינים לאישור`)
  return { ready: false, text: parts.join(' · ') }
}

export function primarySubmitLabel({ guest = false, mode = 'edit', busy = false } = {}) {
  if (busy) return guest ? 'שולח…' : 'מתרגם…'
  if (mode === 'correction') return 'הגש לבדיקה מחדש'
  if (mode === 'refusal') return 'הגש מחדש אחרי סירוב'
  return guest ? 'שליחה לבדיקה' : 'הגש לבדיקה'
}
