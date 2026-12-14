import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyMrzDates,
  datesFromMrzLine2,
  mrzExpiryYyToYear,
  mrzYyMmDdToIso,
  mrzYyToYear,
} from '../lib/israeliDates.js'

// Passport 44034364, born 8 November 2020. The printed field is 08/11/2020.
// Line 2 positions 14–19 are 201108. A US reading of that printing is 2020-08-11.
// Expiry 19 November 2031 is MRZ year 31, which is 2031 for an expiry and 1931 for a birth.
const LINE2 = '44034364<0ISR2011080M3111190<<<<<<<<<<<<<<00'
const NOW = new Date('2026-12-14T00:00:00Z')

test('MRZ years use the passport window', () => {
  assert.equal(mrzYyToYear('00'), 2000)
  assert.equal(mrzYyToYear('20'), 2020)
  assert.equal(mrzYyToYear('30'), 2030)
  assert.equal(mrzYyToYear('31'), 1931)
  assert.equal(mrzYyToYear('99'), 1999)
  assert.equal(mrzExpiryYyToYear('31', NOW), 2031)
  assert.equal(mrzExpiryYyToYear('20', NOW), 2020)
})

test('08/11/2020 on an Israeli passport is 8 November, which the MRZ stores as 201108', () => {
  assert.equal(mrzYyMmDdToIso('201108'), '2020-11-08')
  assert.equal(mrzYyMmDdToIso('201132'), null)
  assert.equal(mrzYyMmDdToIso('200230'), null)
})

test('a US reading of 08/11/2020 is replaced by the MRZ date', () => {
  const dates = datesFromMrzLine2(LINE2, NOW)
  assert.equal(dates.dateOfBirth, '2020-11-08')
  assert.equal(dates.dateOfExpiry, '2031-11-19')

  const corrected = applyMrzDates({
    final: { dateOfBirth: '2020-08-11', dateOfExpiry: '2031-11-19' },
    mrz: { mrzLine2: LINE2, dateOfBirth: '2020-08-11' },
    warnings: [],
  }, NOW)
  assert.equal(corrected.final.dateOfBirth, '2020-11-08')
  assert.equal(corrected.mrz.dateOfBirth, '2020-11-08')
  assert.equal(corrected.final.dateOfExpiry, '2031-11-19')
  assert.match(corrected.warnings[0], /2020-08-11 replaced with MRZ 2020-11-08/)
})

test('an already-correct MRZ date is left unchanged', () => {
  const corrected = applyMrzDates({
    final: { dateOfBirth: '2020-11-08', dateOfExpiry: '2031-11-19' },
    mrz: { mrzLine2: LINE2 },
    warnings: ['existing'],
  }, NOW)
  assert.deepEqual(corrected.warnings, ['existing'])
})

test('an unreadable MRZ line does not invent a date', () => {
  const corrected = applyMrzDates({
    final: { dateOfBirth: '2020-11-08' },
    mrz: { mrzLine2: 'not a line' },
    warnings: [],
  })
  assert.equal(corrected.final.dateOfBirth, '2020-11-08')
  assert.deepEqual(corrected.warnings, [])
})
