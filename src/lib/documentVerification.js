/**
 * Hebrew copy for the document check that follows a single extraction pass.
 * The stored audit (`ocrReviews`) is unchanged in shape; `pending` means the
 * client still has to approve, and a new file returns the document to `pending`.
 */

export const VERIFIED_OCR_STATUSES = new Set(['verified', 'approved', 'auto_approved'])

const HEBREW_LABELS = {
  firstName: 'שם פרטי',
  lastName: 'שם משפחה',
  birthDate: 'תאריך לידה',
  birthCountry: 'מדינת לידה',
  passportNumber: 'מספר דרכון',
  issuingCountry: 'אזרחות',
  sex: 'מין',
  nationalId: 'מספר זהות',
  passportIssueDate: 'תאריך הנפקה',
  passportExpirationDate: 'תאריך תפוגה',
  issuanceCity: 'עיר הנפקה',
  issuanceCountry: 'מדינת הנפקה',
  socialSecurityNumber: 'מספר Social Security',
  licenseNumber: 'מספר רישיון',
  issuingState: 'מדינה',
  issueDate: 'תאריך הנפקה',
  visaNumber: 'מספר ויזה',
}

export function isVerifiedOcrStatus(status) {
  return VERIFIED_OCR_STATUSES.has(String(status || ''))
}

export function pendingDocumentCount(ocrReviews) {
  if (!ocrReviews || typeof ocrReviews !== 'object') return 0
  return Object.values(ocrReviews).filter((row) => row && row.status === 'pending').length
}

export function firstPendingDocumentKey(ocrReviews) {
  if (!ocrReviews || typeof ocrReviews !== 'object') return ''
  const found = Object.entries(ocrReviews).find(([, row]) => row && row.status === 'pending')
  return found ? found[0] : ''
}

export function hebrewFieldLabel(row) {
  if (!row) return ''
  if (row.he) return row.he
  if (HEBREW_LABELS[row.key]) return HEBREW_LABELS[row.key]
  return ''
}

export function hebrewReviewWarning(row) {
  const warning = String(row?.warning || '')
  if (!warning) return ''
  if (/was not detected/i.test(warning)) return 'לא זיהינו את הערך. אפשר להקליד אותו כאן.'
  if (/YYYY-MM-DD/i.test(warning)) return 'התאריך לא נראה תקין.'
  if (/Passport number/i.test(warning)) return 'מספר הדרכון לא נראה תקין.'
  if (/SSN/i.test(warning)) return 'מספר Social Security צריך להכיל 9 ספרות.'
  if (/Israeli ID/i.test(warning)) return 'מספר הזהות צריך להכיל 9 ספרות.'
  if (/Sex must be/i.test(warning)) return 'המין צריך להיות M או F, כפי שמודפס בדרכון.'
  if (/did not agree/i.test(warning)) return 'המספר בשדה הגלוי ובשורה התחתונה של הדרכון לא תאמו.'
  if (/must be after/i.test(warning)) return 'תאריך התפוגה צריך להיות אחרי תאריך ההנפקה.'
  return 'בדקו את הערך מול המסמך.'
}

export function presentReviewRows(rows) {
  return (rows || [])
    .filter((row) => row && row.key !== 'matched')
    .map((row) => ({
      key: row.key,
      label: hebrewFieldLabel(row),
      required: row.required === true,
      value: row.value ?? '',
      warning: hebrewReviewWarning(row),
    }))
}

export function mismatchNotice(rows) {
  const matched = (rows || []).find((row) => row?.key === 'matched' && row.warning)
  if (!matched) return ''
  return 'מספר הדרכון בשדה הגלוי ובשורה התחתונה לא תאם. בדקו את המספר לפני האישור.'
}

export function missingRequiredValues(rows, values) {
  return (rows || []).some((row) => row.required && !String(values?.[row.key] ?? '').trim())
}
