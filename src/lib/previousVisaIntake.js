/** Detail fields that belong only to "had a previous U.S. visa = yes". */
const VISA_DETAIL_KEYS = [
  'visaNumber',
  'visaNumberDoNotKnow',
  'visaNoCopyAvailable',
  'lastVisaIssueDate',
  'lastVisaExpirationDate',
  'visaIssuedInIsrael',
  'sameVisaType',
  'tenPrinted',
  'visaWasCancelled',
  'visaWasCancelledExplanation',
  'visaLostOrStolen',
  'visaLostOrStolenYear',
  'visaLostOrStolenExplanation',
]

export function hadPreviousUsVisa(data) {
  return String(data?.hadUSVisa || '').trim().toLowerCase() === 'yes'
}

/**
 * A hidden visa number and the old visa scan must not ride along after the
 * applicant switches the answer to No. The form itself keeps those values.
 * @param {Record<string, unknown>} data
 */
export function omitInactivePreviousVisa(data) {
  if (!data || typeof data !== 'object' || hadPreviousUsVisa(data)) return data
  const next = { ...data }
  for (const key of VISA_DETAIL_KEYS) {
    if (!(key in next)) continue
    next[key] = typeof data[key] === 'boolean' ? false : ''
  }
  return next
}

/**
 * @param {Array<{ field?: string }> | null | undefined} documents
 * @param {Record<string, unknown>} data
 */
export function withoutInactiveVisaScan(documents, data) {
  const list = Array.isArray(documents) ? documents : []
  if (hadPreviousUsVisa(data)) return list
  return list.filter((doc) => String(doc?.field || '') !== 'existingVisaScan')
}

function explicitVisaAnswer(text) {
  const match = String(text || '').match(/have you ever been issued a u\.?s\.? visa\?\s*(yes|no)/i)
  if (!match) return null
  return /^yes$/i.test(match[1])
}

function realVisaNumber(text) {
  const match = String(text || '').match(/^visa number:\s*(.+)$/im)
  if (!match) return ''
  const value = match[1].trim()
  if (!value || /^(?:n\/?a|do not know|does not apply|missing)\b/i.test(value)) return ''
  return value
}

/**
 * A stored translation that still carries a previous visa does not describe
 * a form that now says there was none.
 * @param {string} translated
 * @param {Record<string, unknown>} values
 */
export function previousVisaTranslationAgrees(translated, values) {
  if (hadPreviousUsVisa(values)) return true
  if (explicitVisaAnswer(translated) === true) return false
  if (realVisaNumber(translated)) return false
  return true
}
