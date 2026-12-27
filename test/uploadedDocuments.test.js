import assert from 'node:assert/strict'
import test from 'node:test'

import {
  extractedFieldClears,
  isIntakeDocumentKey,
  ocrKeyForDocumentField,
  s3KeyForDocumentField,
  withoutS3DocumentField,
} from '../src/lib/uploadedDocuments.js'

test('removing a stored scan drops only that field from later processing lists', () => {
  const docs = [
    { field: 'passportScan', key: 'form-1/passportScan.jpg' },
    { field: 'existingVisaScan', key: 'form-1/existingVisaScan.jpg' },
    { field: 'ds160Confirmation', key: 'form-1/confirmation.pdf' },
  ]
  assert.deepEqual(withoutS3DocumentField(docs, 'existingVisaScan'), [
    { field: 'passportScan', key: 'form-1/passportScan.jpg' },
    { field: 'ds160Confirmation', key: 'form-1/confirmation.pdf' },
  ])
  assert.equal(s3KeyForDocumentField(docs, 'existingVisaScan'), 'form-1/existingVisaScan.jpg')
  assert.equal(ocrKeyForDocumentField('existingVisaScan'), 'previousUsVisa')
  assert.equal(ocrKeyForDocumentField('foreignNationalities.1.scan'), 'foreignPassport_1')
})

test('only intake scan keys can be deleted from storage', () => {
  assert.equal(isIntakeDocumentKey('form-1/existingVisaScan.jpg'), true)
  assert.equal(isIntakeDocumentKey('form-1/passportScan.pdf'), true)
  assert.equal(isIntakeDocumentKey('form-1/confirmation.pdf'), false)
  assert.equal(isIntakeDocumentKey('form-1/Print Application.pdf'), false)
})

test('removing a previous visa clears OCR values that still match the approved reading', () => {
  const clears = extractedFieldClears(
    'previousUsVisa',
    { visaNumber: 'Y0000000000', lastVisaIssueDate: '2020-01-15', hadUSVisa: 'yes' },
    { status: 'verified', approved: { visaNumber: 'Y0000000000', issueDate: '2020-01-15' } },
  )
  assert.deepEqual(clears, [
    { path: 'visaNumber', value: '' },
    { path: 'lastVisaIssueDate', value: '' },
  ])
})

test('manual visa edits stay after the image is removed', () => {
  const clears = extractedFieldClears(
    'previousUsVisa',
    { visaNumber: 'MANUAL123', lastVisaIssueDate: '2020-01-15' },
    { status: 'verified', approved: { visaNumber: 'Y0000000000', issueDate: '2020-01-15' } },
  )
  assert.deepEqual(clears, [{ path: 'lastVisaIssueDate', value: '' }])
})

test('unapproved OCR does not wipe questionnaire fields', () => {
  const clears = extractedFieldClears(
    'previousUsVisa',
    { visaNumber: 'Y0000000000', lastVisaIssueDate: '2020-01-15' },
    { status: 'pending', approved: { visaNumber: 'Y0000000000', issueDate: '2020-01-15' } },
  )
  assert.deepEqual(clears, [])
})
