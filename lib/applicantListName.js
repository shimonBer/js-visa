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

function hasHebrew(text) {
  return /[\u0590-\u05FF]/.test(String(text ?? ''))
}

/** True when the text is a Hebrew given name and surname. */
export function isHebrewFullName(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return false
  if (parts.some((part) => isPlaceholderApplicantName(part))) return false
  return parts.some((part) => hasHebrew(part))
}

/** Hebrew given name and surname. English is used only when the Hebrew name is still empty. */
export function applicantListName(data, fallback = '') {
  const hebrewFirst = namePart(data?.firstName)
  const hebrewLast = namePart(data?.lastName)
  if (hebrewFirst && hebrewLast) return `${hebrewFirst} ${hebrewLast}`
  const englishFirst = namePart(data?.firstNameEnglish)
  const englishLast = namePart(data?.lastNameEnglish)
  if (englishFirst && englishLast) return `${englishFirst} ${englishLast}`
  const combined = [hebrewFirst || englishFirst, hebrewLast || englishLast].filter(Boolean).join(' ')
  if (combined) return combined
  const extra = String(fallback ?? '').trim()
  return extra && !isPlaceholderApplicantName(extra) ? extra : ''
}

/**
 * Fields for the status index. A later save with no name keeps a name already stored.
 * nameLanguage records whether the stored title is Hebrew, so an older English title is read once more.
 */
export function nextStoredName(prev, data, fallback = '') {
  const displayName = applicantListName(data, fallback)
  if (displayName) {
    return {
      displayName,
      nameResolved: true,
      nameLanguage: isHebrewFullName(displayName) ? 'he' : 'en',
    }
  }
  const kept = String(prev?.displayName ?? '').trim()
  if (kept && !isPlaceholderApplicantName(kept)) {
    return {
      displayName: kept,
      nameResolved: true,
      nameLanguage: isHebrewFullName(kept) ? 'he' : 'en',
    }
  }
  return { nameResolved: true, nameLanguage: 'none' }
}

/** Card title: the stored name, then the file name, then a Hebrew placeholder. */
export function shownApplicantName(stored, fromPath) {
  const saved = String(stored ?? '').trim()
  if (saved && !isPlaceholderApplicantName(saved)) return saved
  const pathName = String(fromPath ?? '').replace(/_/g, ' ').trim()
  if (pathName && !isPlaceholderApplicantName(pathName)) return pathName
  return 'ללא שם'
}
