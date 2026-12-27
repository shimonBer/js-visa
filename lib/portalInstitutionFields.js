/**
 * Portal questionnaire rows whose institution street can be looked up.
 * Kept free of OpenAI and Node-only imports so the browser can use it.
 */

import { isMarkerValue } from '../autofill/ds160-fields.js'
import { isMissingPostalCode } from './postalCode.js'

const EMPLOYED_OCCUPATIONS = new Set([
  'AGRICULTURE', 'ARTIST/PERFORMER', 'BUSINESS', 'COMMUNICATIONS', 'COMPUTER SCIENCE',
  'CULINARY/FOOD SERVICES', 'EDUCATION', 'ENGINEERING', 'GOVERNMENT', 'LEGAL PROFESSION',
  'MEDICAL/HEALTH', 'MILITARY', 'NATURAL SCIENCE', 'PHYSICAL SCIENCES',
  'RELIGIOUS VOCATION', 'RESEARCH', 'SOCIAL SCIENCE', 'OTHER',
])

function text(value) {
  return String(value ?? '').trim()
}

/**
 * A name is enough to search. The city field sits under the street, so waiting
 * for it meant a university name produced no request and no message.
 * @param {object} data
 * @returns {Array<{streetPath: string, cityPath: string, zipPath: string, zipNaPath: string, name: string, city: string, state: string, country: string, streetMissing: boolean, postalMissing: boolean}>}
 */
export function listPortalInstitutionsMissingStreet(data) {
  const form = data && typeof data === 'object' ? data : {}
  const found = []

  const pushIfMissing = (streetPath, cityPath, zipPath, zipNaPath, name, street, city, state, country, zip) => {
    const cleanName = text(name)
    if (!cleanName || isMarkerValue(name) || cleanName.length < 3) return
    const streetMissing = isMarkerValue(street)
    const postalMissing = Boolean(zipPath) && isMissingPostalCode(zip)
    if (!streetMissing && !postalMissing) return
    found.push({
      streetPath,
      cityPath,
      zipPath: zipPath || '',
      zipNaPath: zipNaPath || '',
      name: cleanName,
      city: isMarkerValue(city) ? '' : text(city),
      state: text(state),
      country: text(country),
      streetMissing,
      postalMissing,
    })
  }

  if (EMPLOYED_OCCUPATIONS.has(text(form.currentOccupation))) {
    pushIfMissing(
      'employerStreet',
      'employerCity',
      'employerZip',
      'employerZipDoesNotApply',
      form.employerName,
      form.employerStreet,
      form.employerCity,
      form.employerStateDoesNotApply ? '' : form.employerState,
      form.employerCountry,
      form.employerZip,
    )
  }
  if (text(form.currentOccupation) === 'STUDENT') {
    pushIfMissing(
      'studentInstitutionStreet',
      'studentInstitutionCity',
      '',
      '',
      form.studentInstitutionName,
      form.studentInstitutionStreet,
      form.studentInstitutionCity,
      '',
      form.addressCountry,
      '',
    )
  }
  if (text(form.workedAnotherJobLast5Years).toLowerCase() === 'yes') {
    ;(form.previousEmployments || []).forEach((row, index) => {
      pushIfMissing(
        `previousEmployments.${index}.street`,
        `previousEmployments.${index}.city`,
        `previousEmployments.${index}.zip`,
        `previousEmployments.${index}.zipDoesNotApply`,
        row?.employerName,
        row?.street,
        row?.city,
        row?.stateDoesNotApply ? '' : row?.state,
        row?.country,
        row?.zip,
      )
    })
  }
  if (text(form.hasEducation).toLowerCase() === 'yes') {
    ;(form.educationRecords || []).forEach((row, index) => {
      pushIfMissing(
        `educationRecords.${index}.street`,
        `educationRecords.${index}.city`,
        `educationRecords.${index}.zip`,
        `educationRecords.${index}.zipDoesNotApply`,
        row?.institutionName,
        row?.street,
        row?.city,
        row?.stateDoesNotApply ? '' : row?.state,
        row?.country,
        row?.zip,
      )
    })
  }
  return found
}
