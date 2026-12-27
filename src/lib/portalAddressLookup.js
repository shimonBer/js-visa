/**
 * Browser helpers for in-form address lookups. The OpenAI key is never sent
 * here: the portal posts only the fields needed for one lookup.
 */

import { isMissingPostalCode } from '../../lib/postalCode.js'

export const LOOKUP_DEBOUNCE_MS = 700

export function institutionLookupKey({ name, city, state, country }) {
  return ['institution', name, city, state, country].map((part) => String(part || '').trim().toLowerCase()).join('|')
}

export function postalLookupKey({ field, street, street2, city, state, country }) {
  return ['postal', field, street, street2, city, state, country]
    .map((part) => String(part || '').trim().toLowerCase())
    .join('|')
}

export function streetStillEmpty(value) {
  return !String(value ?? '').trim()
}

/**
 * Decide what an institution lookup may write. A street the applicant typed
 * stays. A street this lookup wrote can be replaced when the city changes.
 */
export function institutionLookupPatch({ currentStreet, currentCity, currentPostal, previousStreet, result }) {
  const street = String(result?.street || '').trim()
  const city = String(result?.city || '').trim()
  const postalCode = isMissingPostalCode(result?.postalCode) ? '' : String(result.postalCode).trim()
  const currentStreetText = String(currentStreet ?? '').trim()
  const canWriteStreet = streetStillEmpty(currentStreetText)
    || (previousStreet && currentStreetText === previousStreet)
  const canWriteCity = streetStillEmpty(currentCity)
  const canWritePostal = isMissingPostalCode(currentPostal)
  return {
    street: canWriteStreet && street ? street : '',
    city: canWriteCity && city ? city : '',
    postalCode: canWritePostal && postalCode ? postalCode : '',
  }
}

export function postalStillEmpty(value) {
  return isMissingPostalCode(value)
}

export async function requestPortalAddressLookup(body, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl('/api/lookup-address', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(payload.error || 'lookup failed')
    error.status = res.status
    throw error
  }
  return payload
}

export const LOOKUP_HINTS = {
  institutionSearching: 'מחפשים את כתובת הרחוב…',
  institutionFound: 'נמצאה כתובת. אפשר לתקן אותה במידת הצורך.',
  institutionCity: 'לא נמצאה כתובת מאומתת. נרשם שם היישוב. אפשר לתקן במידת הצורך.',
  institutionFailed: 'לא ניתן היה לאתר כתובת. יש למלא את השדה.',
  postalSearching: 'מחפשים מיקוד…',
  postalFound: 'נמצא מיקוד. אפשר לתקן אותו במידת הצורך.',
  postalFailed: 'לא נמצא מיקוד מאומת. יש למלא את השדה.',
}
