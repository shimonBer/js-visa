import assert from 'node:assert/strict'
import test from 'node:test'

import {
  firstPendingDocumentKey,
  hebrewReviewWarning,
  isVerifiedOcrStatus,
  mismatchNotice,
  pendingDocumentCount,
  presentReviewRows,
} from '../src/lib/documentVerification.js'

test('a new file is pending until the client approves it', () => {
  const reviews = {
    passport: { status: 'pending' },
    socialSecurity: { status: 'verified' },
    previousUsVisa: { status: 'auto_approved' },
    usLicense: { status: 'approved' },
  }
  assert.equal(pendingDocumentCount(reviews), 1)
  assert.equal(firstPendingDocumentKey(reviews), 'passport')
  assert.equal(isVerifiedOcrStatus('auto_approved'), true)
  assert.equal(isVerifiedOcrStatus('pending'), false)
  assert.equal(isVerifiedOcrStatus('extract_failed'), false)
})

test('review rows are Hebrew and hide the internal agreement flag', () => {
  const rows = presentReviewRows([
    { key: 'passportNumber', label: 'Passport number', required: true, value: 'AB', warning: 'Passport number format is invalid' },
    { key: 'matched', label: 'Visual field and MRZ agreement', warning: 'The visual field and MRZ did not agree' },
    { key: 'socialSecurityNumber', value: '', warning: 'Required value was not detected' },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].label, 'מספר דרכון')
  assert.match(rows[0].warning, /דרכון/)
  assert.match(rows[1].warning, /Social Security|לא זיהינו/)
  assert.match(mismatchNotice([
    { key: 'matched', warning: 'The visual field and MRZ did not agree' },
  ]), /לא תאם/)
  assert.equal(hebrewReviewWarning({ warning: 'Expiration date must be after Issue date' }).includes('תפוגה'), true)
})
