const PLACEHOLDER = /^(?:unnamed|ללא שם)(?:\s+(?:unnamed|ללא שם))*$/i

export function isPlaceholderApplicantName(name) {
  const text = String(name ?? '').replace(/_/g, ' ').trim()
  if (!text) return true
  return PLACEHOLDER.test(text)
}

function namePart(value) {
  const text = String(value ?? '').trim()
  if (!text || isPlaceholderApplicantName(text)) return ''
  return text
}

/** Hebrew full name when both parts exist, otherwise the filled given name and surname. */
export function applicantListName(data, fallback = '') {
  const hebrewFirst = namePart(data?.firstName)
  const hebrewLast = namePart(data?.lastName)
  const englishFirst = namePart(data?.firstNameEnglish)
  const englishLast = namePart(data?.lastNameEnglish)
  if (hebrewFirst && hebrewLast) return `${hebrewFirst} ${hebrewLast}`
  if (!hebrewFirst && !hebrewLast && englishFirst && englishLast) return `${englishFirst} ${englishLast}`
  const combined = [hebrewFirst || englishFirst, hebrewLast || englishLast].filter(Boolean).join(' ')
  return combined || namePart(fallback)
}

/**
 * Fields for the status index. A later save with no name keeps a name already stored.
 * nameResolved stops the list from re-reading a form that truly has no name.
 */
export function nextStoredName(prev, data, fallback = '') {
  const displayName = applicantListName(data, fallback)
  if (displayName) return { displayName, nameResolved: true }
  const kept = String(prev?.displayName ?? '').trim()
  if (kept && !isPlaceholderApplicantName(kept)) return { displayName: kept, nameResolved: true }
  return { nameResolved: true }
}

/** Card title: stored questionnaire name, then the file name, then a Hebrew placeholder. */
export function shownApplicantName(stored, fromPath) {
  const saved = String(stored ?? '').trim()
  if (saved && !isPlaceholderApplicantName(saved)) return saved
  const pathName = String(fromPath ?? '').replace(/_/g, ' ').trim()
  if (pathName && !isPlaceholderApplicantName(pathName)) return pathName
  return 'ללא שם'
}
