import { isVerifiedOcrStatus } from './documentVerification.js'

/** Intake scans the questionnaire stores on S3 and later translation / fill steps read. */
export const INTAKE_DOCUMENT_FIELDS = [
  'passportScan',
  'photoScan',
  'existingVisaScan',
  'socialSecurityScan',
  'americanLicenseScan',
  'extraDocumentScan1',
  'extraDocumentScan2',
  'extraDocumentScan3',
]

const INTAKE_DOCUMENT_FIELD_SET = new Set(INTAKE_DOCUMENT_FIELDS)

const FIELD_OCR_KEY = {
  passportScan: 'passport',
  existingVisaScan: 'previousUsVisa',
  socialSecurityScan: 'socialSecurity',
  americanLicenseScan: 'usLicense',
}

/**
 * @param {string} fieldName
 * @returns {string}
 */
export function ocrKeyForDocumentField(fieldName) {
  const name = String(fieldName || '')
  if (FIELD_OCR_KEY[name]) return FIELD_OCR_KEY[name]
  const foreign = /^foreignNationalities\.(\d+)\.scan$/.exec(name)
  return foreign ? `foreignPassport_${foreign[1]}` : ''
}

/**
 * @param {unknown} docs
 * @param {string} field
 * @returns {{ field: string, key: string, bucket?: string }[]}
 */
export function withoutS3DocumentField(docs, field) {
  const wanted = String(field || '')
  return (Array.isArray(docs) ? docs : []).filter((doc) => {
    const current = doc && typeof doc.field === 'string' ? doc.field : ''
    return current && current !== wanted
  })
}

/**
 * @param {unknown} docs
 * @param {string} field
 * @returns {string}
 */
export function s3KeyForDocumentField(docs, field) {
  const wanted = String(field || '')
  const found = (Array.isArray(docs) ? docs : []).find((doc) => doc && doc.field === wanted && typeof doc.key === 'string')
  return found?.key ? String(found.key) : ''
}

/**
 * Intake object keys look like `formId/existingVisaScan.jpg`. Submitted DS-160 PDFs stay untouched.
 * @param {string} key
 * @returns {boolean}
 */
export function isIntakeDocumentKey(key) {
  const raw = String(key || '').trim()
  const slash = raw.indexOf('/')
  if (slash < 1) return false
  const fileName = raw.slice(slash + 1)
  const dot = fileName.lastIndexOf('.')
  const field = dot > 0 ? fileName.slice(0, dot) : fileName
  return INTAKE_DOCUMENT_FIELD_SET.has(field)
}

function sameText(left, right) {
  return String(left ?? '').trim() === String(right ?? '').trim()
}

function recognizedSex(value) {
  if (value === 'M') return 'male'
  if (value === 'F') return 'female'
  return ''
}

function splitIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim())
  if (!match) return null
  return {
    year: match[1],
    month: String(parseInt(match[2], 10)),
    day: String(parseInt(match[3], 10)),
  }
}

/**
 * Clear values that still match the approved OCR copy of this document.
 * Manual edits that no longer match stay in the form.
 *
 * @param {string} documentKey
 * @param {Record<string, unknown>} values
 * @param {unknown} review
 * @returns {{ path: string, value: unknown }[]}
 */
export function extractedFieldClears(documentKey, values, review) {
  if (!review || typeof review !== 'object' || !isVerifiedOcrStatus(review.status)) return []
  const approved = review.approved && typeof review.approved === 'object' ? review.approved : null
  if (!approved) return []
  const form = values && typeof values === 'object' ? values : {}
  const clears = []

  const clearIfMatch = (path, current, extracted, empty = '') => {
    if (!sameText(extracted, '') && sameText(current, extracted)) {
      clears.push({ path, value: empty })
    }
  }

  if (documentKey === 'previousUsVisa') {
    clearIfMatch('visaNumber', form.visaNumber, approved.visaNumber)
    clearIfMatch('lastVisaIssueDate', form.lastVisaIssueDate, approved.issueDate)
    return clears
  }

  if (documentKey === 'socialSecurity') {
    clearIfMatch('socialSecurityNumber', form.socialSecurityNumber, approved.socialSecurityNumber)
    return clears
  }

  if (documentKey === 'usLicense') {
    const licenses = Array.isArray(form.usDriversLicenses) ? form.usDriversLicenses : []
    const first = licenses[0] && typeof licenses[0] === 'object' ? licenses[0] : {}
    clearIfMatch('usDriversLicenses.0.number', first.number, approved.licenseNumber)
    clearIfMatch('usDriversLicenses.0.state', first.state, approved.issuingState)
    const lines = []
    if (approved.licenseNumber) lines.push(`License number: ${approved.licenseNumber}`)
    if (approved.issuingState) lines.push(`Issuing state: ${approved.issuingState}`)
    if (lines.length) clearIfMatch('driversLicenseDetails', form.driversLicenseDetails, lines.join('\n'))
    return clears
  }

  const foreign = /^foreignPassport_(\d+)$/.exec(String(documentKey || ''))
  if (foreign) {
    const index = foreign[1]
    const rows = Array.isArray(form.foreignNationalities) ? form.foreignNationalities : []
    const row = rows[index] && typeof rows[index] === 'object' ? rows[index] : {}
    clearIfMatch(`foreignNationalities.${index}.id`, row.id, approved.passportNumber)
    return clears
  }

  if (documentKey === 'passport') {
    clearIfMatch('firstNameEnglish', form.firstNameEnglish, approved.firstName)
    clearIfMatch('lastNameEnglish', form.lastNameEnglish, approved.lastName)
    const birth = splitIsoDate(approved.birthDate)
    if (birth
      && sameText(form.birthDateYear, birth.year)
      && sameText(form.birthDateMonth, birth.month)
      && sameText(form.birthDateDay, birth.day)) {
      clears.push({ path: 'birthDateYear', value: '' })
      clears.push({ path: 'birthDateMonth', value: '' })
      clears.push({ path: 'birthDateDay', value: '' })
    }
    clearIfMatch('birthCountry', form.birthCountry, approved.birthCountry)
    clearIfMatch('passportId', form.passportId, approved.passportNumber)
    clearIfMatch('passportIssuingCountry', form.passportIssuingCountry, approved.issuanceCountry || approved.issuingCountry)
    clearIfMatch('passportIssuingCity', form.passportIssuingCity, approved.issuanceCity)
    clearIfMatch('nationality', form.nationality, approved.issuingCountry)
    clearIfMatch('passportIssueDate', form.passportIssueDate, approved.passportIssueDate)
    clearIfMatch('passportExpirationDate', form.passportExpirationDate, approved.passportExpirationDate)
    const sex = recognizedSex(approved.sex)
    if (sex) clearIfMatch('sex', form.sex, sex)
    clearIfMatch('idNumber', form.idNumber, approved.nationalId)
  }

  return clears
}
