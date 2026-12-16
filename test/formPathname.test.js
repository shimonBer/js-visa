import assert from 'node:assert/strict'
import test from 'node:test'

import { blobPathnameForPayload, pathnameForSave, savedPathUsesPlaceholderName } from '../lib/formPathname.js'

const id = 'b1132a37-39fc-4031-854d-a17b10d4bc16'

test('a form is never stored under unnamed once a name exists', () => {
  const payload = {
    data: {
      formUUID: id,
      firstName: 'איציק',
      lastName: 'לופטג',
      firstNameEnglish: 'IZHAK',
      lastNameEnglish: 'LUFTAG',
    },
  }
  const named = `forms/IZHAK_LUFTAG_${id}.json`
  assert.equal(blobPathnameForPayload(payload), named)
  assert.equal(pathnameForSave(`forms/unnamed_unnamed_${id}.json`, payload), named)
  assert.equal(savedPathUsesPlaceholderName(`forms/unnamed_unnamed_${id}.json`), true)
})

test('a form with no name yet is stored by id, not as unnamed', () => {
  const payload = { data: { formUUID: id, firstName: '', lastName: '' } }
  assert.equal(blobPathnameForPayload(payload), `forms/${id}.json`)
  assert.equal(pathnameForSave(`forms/unnamed_unnamed_${id}.json`, payload), `forms/${id}.json`)
})

test('a filename that is only initials is replaced once the questionnaire has a name', () => {
  const payload = {
    data: {
      formUUID: id,
      firstName: 'ארטמי',
      lastName: 'קזרוב',
      firstNameEnglish: 'ARTEMII',
      lastNameEnglish: 'KAZAROV',
    },
  }
  assert.equal(savedPathUsesPlaceholderName(`forms/AK_${id}.json`), true)
  assert.equal(pathnameForSave(`forms/AK_${id}.json`, payload), `forms/ARTEMII_KAZAROV_${id}.json`)
})

test('a filename that already has a real name stays put', () => {
  const payload = {
    data: { formUUID: id, firstName: 'איציק', lastName: 'לופטג' },
  }
  const existing = `forms/זייד_שיבלי_${id}.json`
  assert.equal(pathnameForSave(existing, payload), existing)
})
