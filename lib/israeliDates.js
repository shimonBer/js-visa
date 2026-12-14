/**
 * Israeli documents print dates as DD/MM/YYYY.
 * 08/11/2020 is 8 November 2020 (2020-11-08), never 11 August 2020.
 *
 * The passport MRZ stores the same dates as YYMMDD, which has no
 * day/month choice. When that line is readable it wins over the model's
 * reading of the printed field.
 */

function twoDigitYear(yy) {
  const n = Number(yy)
  if (!Number.isInteger(n) || n < 0 || n > 99) return null
  return n
}

/**
 * Birth years: 00–30 → 2000–2030, 31–99 → 1931–1999.
 * A birth date cannot sit decades in the future, so 20 is 2020 and 31 is 1931.
 */
export function mrzYyToYear(yy) {
  const n = twoDigitYear(yy)
  if (n === null) return null
  return n <= 30 ? 2000 + n : 1900 + n
}

/**
 * Expiry years have to cover a passport issued now and valid into the next
 * decade. 31 is 2031, not 1931. A year more than 11 years ahead, or more
 * than 20 years behind, falls back to the birth-date window.
 */
export function mrzExpiryYyToYear(yy, now = new Date()) {
  const n = twoDigitYear(yy)
  if (n === null) return null
  const current = now.getUTCFullYear()
  const candidate = 2000 + n
  if (candidate >= current - 20 && candidate <= current + 11) return candidate
  return mrzYyToYear(yy)
}

/** YYMMDD → YYYY-MM-DD, or null when the six digits are not a real date. */
export function mrzYyMmDdToIso(yymmdd, yearFor = mrzYyToYear) {
  const match = /^(\d{2})(\d{2})(\d{2})$/.exec(String(yymmdd || ''))
  if (!match) return null
  const year = yearFor(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const date = new Date(`${iso}T00:00:00Z`)
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return iso
}

/**
 * TD3 line 2, 1-indexed: positions 14–19 are the birth date, 22–27 the expiry.
 * @param {string} line
 * @returns {{ dateOfBirth: string|null, dateOfExpiry: string|null }}
 */
export function datesFromMrzLine2(line, now = new Date()) {
  const raw = String(line || '').replace(/\s/g, '')
  if (raw.length < 27) return { dateOfBirth: null, dateOfExpiry: null }
  return {
    dateOfBirth: mrzYyMmDdToIso(raw.slice(13, 19)),
    dateOfExpiry: mrzYyMmDdToIso(raw.slice(21, 27), (yy) => mrzExpiryYyToYear(yy, now)),
  }
}

function replaceDate(final, warnings, field, mrzIso, label) {
  if (!mrzIso || final[field] === mrzIso) return
  if (final[field]) {
    warnings.push(
      `${label} ${final[field]} replaced with MRZ ${mrzIso}. Printed Israeli dates are DD/MM/YYYY.`,
    )
  }
  final[field] = mrzIso
}

/**
 * Overwrite the model's birth and expiry dates with the MRZ when line 2
 * decodes. A printed 08/11/2020 read as 2020-08-11 is the US order; the
 * MRZ YYMMDD for 8 November 2020 is 201108.
 * @param {object} extracted
 */
export function applyMrzDates(extracted, now = new Date()) {
  const warnings = Array.isArray(extracted?.warnings) ? [...extracted.warnings] : []
  const mrzDates = datesFromMrzLine2(extracted?.mrz?.mrzLine2, now)
  const final = { ...(extracted?.final || {}) }
  const mrz = { ...(extracted?.mrz || {}) }

  replaceDate(final, warnings, 'dateOfBirth', mrzDates.dateOfBirth, 'Date of birth')
  replaceDate(final, warnings, 'dateOfExpiry', mrzDates.dateOfExpiry, 'Date of expiry')
  if (mrzDates.dateOfBirth) mrz.dateOfBirth = mrzDates.dateOfBirth
  if (mrzDates.dateOfExpiry) mrz.dateOfExpiry = mrzDates.dateOfExpiry

  return { ...extracted, final, mrz, warnings }
}
