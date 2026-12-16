const PLACEHOLDER = /^(?:unnamed|ללא שם)(?:\s+(?:unnamed|ללא שם))*$/i
const INITIALS = /^[A-Za-z]{1,2}$/

export function isPlaceholderApplicantName(name) {
  const text = String(name ?? '').replace(/_/g, ' ').trim()
  if (!text) return true
  return PLACEHOLDER.test(text) || INITIALS.test(text)
}

function namePart(value) {
  const text = String(value ?? '').trim()
  if (!text || isPlaceholderApplicantName(text)) return ''
  return text
}

/** True when the text is an English given name and surname. */
export function isEnglishFullName(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return false
  if (parts.some((part) => isPlaceholderApplicantName(part))) return false
  return parts.every((part) => /^[A-Za-z][A-Za-z'.-]*$/.test(part) && part.length > 2)
}

/** English given name and surname. Hebrew names are not a title. */
export function applicantListName(data, fallback = '') {
  const englishFirst = namePart(data?.firstNameEnglish)
  const englishLast = namePart(data?.lastNameEnglish)
  if (englishFirst && englishLast) return `${englishFirst} ${englishLast}`
  const extra = String(fallback ?? '').trim()
  return isEnglishFullName(extra) ? extra : ''
}

/**
 * Fields for the status index. A later save with no name keeps a name already stored.
 * nameResolved stops the list from re-reading a form that truly has no name.
 */
export function nextStoredName(prev, data, fallback = '') {
  const displayName = applicantListName(data, fallback)
  if (displayName) return { displayName, nameResolved: true }
  const kept = String(prev?.displayName ?? '').trim()
  if (isEnglishFullName(kept)) return { displayName: kept, nameResolved: true }
  return { nameResolved: true }
}

/** Card title: English given name and surname, then the same shape from the file name. */
export function shownApplicantName(stored, fromPath) {
  const saved = String(stored ?? '').trim()
  if (isEnglishFullName(saved)) return saved
  const pathName = String(fromPath ?? '').replace(/_/g, ' ').trim()
  if (isEnglishFullName(pathName)) return pathName
  return 'ללא שם'
}
