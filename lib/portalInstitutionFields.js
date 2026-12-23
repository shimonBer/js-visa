/**
 * Portal questionnaire rows whose institution street can be looked up.
 * Kept free of OpenAI and Node-only imports so the browser can use it.
 */

import { isMarkerValue } from '../autofill/ds160-fields.js'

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
 * @param {object} data
 * @returns {Array<{streetPath: string, name: string, city: string, state: string, country: string}>}
 */
export function listPortalInstitutionsMissingStreet(data) {
  const form = data && typeof data === 'object' ? data : {}
  const found = []

  const pushIfMissing = (streetPath, name, street, city, state, country) => {
    if (!text(name) || isMarkerValue(name) || !text(city) || isMarkerValue(city) || !isMarkerValue(street)) return
    found.push({
      streetPath,
      name: text(name),
      city: text(city),
      state: text(state),
      country: text(country),
    })
  }

  if (EMPLOYED_OCCUPATIONS.has(text(form.currentOccupation))) {
    pushIfMissing(
      'employerStreet',
      form.employerName,
      form.employerStreet,
      form.employerCity,
      form.employerStateDoesNotApply ? '' : form.employerState,
      form.employerCountry,
    )
  }
  if (text(form.currentOccupation) === 'STUDENT') {
    pushIfMissing(
      'studentInstitutionStreet',
      form.studentInstitutionName,
      form.studentInstitutionStreet,
      form.studentInstitutionCity,
      '',
      form.addressCountry,
    )
  }
  if (text(form.workedAnotherJobLast5Years).toLowerCase() === 'yes') {
    ;(form.previousEmployments || []).forEach((row, index) => {
      pushIfMissing(
        `previousEmployments.${index}.street`,
        row?.employerName,
        row?.street,
        row?.city,
        row?.stateDoesNotApply ? '' : row?.state,
        row?.country,
      )
    })
  }
  if (text(form.hasEducation).toLowerCase() === 'yes') {
    ;(form.educationRecords || []).forEach((row, index) => {
      pushIfMissing(
        `educationRecords.${index}.street`,
        row?.institutionName,
        row?.street,
        row?.city,
        row?.stateDoesNotApply ? '' : row?.state,
        row?.country,
      )
    })
  }
  return found
}
