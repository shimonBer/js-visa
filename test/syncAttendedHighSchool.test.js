import assert from 'node:assert/strict'
import test from 'node:test'

import { intakeSnapshot } from '../lib/ds160TranslateJob.js'
import { syncAttendedHighSchool } from '../lib/syncAttendedHighSchool.js'

test('sets the legacy high-school answer only when studies are marked yes', () => {
  const stale = { hasEducation: 'yes', attendedHighSchool: 'no', firstName: 'Tatyana' }
  assert.equal(syncAttendedHighSchool(stale), 1)
  assert.equal(stale.attendedHighSchool, 'yes')
  assert.equal(stale.hasEducation, 'yes')
  assert.equal(stale.firstName, 'Tatyana')

  const noStudies = { hasEducation: 'no', attendedHighSchool: 'no', city: 'Haifa' }
  assert.equal(syncAttendedHighSchool(noStudies), 0)
  assert.equal(noStudies.attendedHighSchool, 'no')
  assert.equal(noStudies.city, 'Haifa')

  const missingVisible = { attendedHighSchool: 'no' }
  assert.equal(syncAttendedHighSchool(missingVisible), 0)
  assert.equal(missingVisible.attendedHighSchool, 'no')
})

test('repairs nested copies and JSON strings without touching unrelated fields', () => {
  const payload = {
    data: {
      hasEducation: 'yes',
      attendedHighSchool: 'no',
      educationRecords: [{ institutionName: 'Ort' }],
    },
    snapshot: {
      hasEducation: 'yes',
      attendedHighSchool: 'no',
    },
    packed: JSON.stringify({
      hasEducation: 'yes',
      attendedHighSchool: 'no',
      note: 'keep',
    }),
    other: JSON.stringify({ attendedHighSchool: 'no', hasEducation: 'no' }),
  }

  assert.equal(syncAttendedHighSchool(payload), 3)
  assert.equal(payload.data.attendedHighSchool, 'yes')
  assert.equal(payload.data.educationRecords[0].institutionName, 'Ort')
  assert.equal(payload.snapshot.attendedHighSchool, 'yes')
  assert.deepEqual(JSON.parse(payload.packed), {
    hasEducation: 'yes',
    attendedHighSchool: 'yes',
    note: 'keep',
  })
  assert.deepEqual(JSON.parse(payload.other), {
    attendedHighSchool: 'no',
    hasEducation: 'no',
  })
})

test('translation snapshot aligns the legacy answer without mutating the live form', () => {
  const data = {
    firstNameEnglish: 'Harel',
    hasEducation: 'yes',
    attendedHighSchool: 'no',
    educationRecords: [{ institutionName: 'Technion' }],
  }
  const snapshot = intakeSnapshot(data, [], null)
  assert.equal(snapshot.data.attendedHighSchool, 'yes')
  assert.equal(snapshot.data.hasEducation, 'yes')
  assert.equal(data.attendedHighSchool, 'no')
  assert.equal(data.educationRecords[0].institutionName, 'Technion')
})
