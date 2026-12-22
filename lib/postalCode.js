/**
 * Applicant home and mailing postal codes.
 * Empty values and "Does Not Apply" markers are missing: the embassy
 * scheduling portal rejects a blank mailing zip, so those must not travel on.
 */

const POSTAL_MARKER_RE = /^(?:n\/?a|none|null|nil|unknown|not\s+applicable|does\s+not\s+apply|do\s+not\s+know|dna|-|—|–|\?)$/i

function barePostal(value) {
  return String(value ?? '')
    .replace(/["'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Digits, letters, spaces and hyphens only, matching the DS-160 zip field. */
export function cleanPostalCode(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9 -]/g, '').trim().slice(0, 10)
}

export function isMissingPostalCode(value) {
  if (value == null) return true
  const bare = barePostal(value)
  if (!bare || POSTAL_MARKER_RE.test(bare)) return true
  return cleanPostalCode(value) === ''
}

export function usablePostalCode(value) {
  return isMissingPostalCode(value) ? '' : cleanPostalCode(value)
}

function mailingDiffers(data) {
  return String(data?.mailingAddressSame || '').trim().toLowerCase() === 'no'
}

/**
 * Postal code the visa-account / embassy form should receive.
 * A separate mailing address uses the mailing zip; otherwise the home zip.
 */
export function applicantMailingPostalCode(data) {
  const form = data && typeof data === 'object' ? data : {}
  if (mailingDiffers(form)) return usablePostalCode(form.mailingZip)
  return usablePostalCode(form.addressZip)
}

/** Which applicant postal fields still need a real code. */
export function missingApplicantPostalFields(data) {
  const form = data && typeof data === 'object' ? data : {}
  const missing = []
  if (isMissingPostalCode(form.addressZip)) missing.push('addressZip')
  if (mailingDiffers(form) && isMissingPostalCode(form.mailingZip)) missing.push('mailingZip')
  return missing
}
