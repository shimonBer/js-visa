import assert from 'node:assert/strict'
import test from 'node:test'

class PolyFile {
  constructor(parts, name, opts = {}) {
    this.name = name
    this.size = parts.reduce((total, part) => total + String(part).length, 0)
    this.lastModified = opts.lastModified ?? Date.now()
    this.type = opts.type || ''
  }
}

globalThis.File = PolyFile

import { omitInactivePreviousVisa, withoutInactiveVisaScan } from '../src/lib/previousVisaIntake.js'
import {
  buildTranslationFingerprint,
  fileSignature,
  normalizeStoredTranslation,
  translationMatchesForm,
} from '../src/lib/translationCache.js'

test('normalizeStoredTranslation keeps fingerprint and text only', () => {
  assert.equal(normalizeStoredTranslation(null), null)
  assert.equal(normalizeStoredTranslation({ fingerprint: 'abc' }), null)
  assert.deepEqual(
    normalizeStoredTranslation({
      fingerprint: 'abc',
      translated: 'Hello',
      attachmentLabels: ['passportScan: p.jpg'],
      savedAt: '2026-09-20T00:00:00.000Z',
      pdfBase64: 'should-not-be-kept',
    }),
    {
      fingerprint: 'abc',
      translated: 'Hello',
      attachmentLabels: ['passportScan: p.jpg'],
      savedAt: '2026-09-20T00:00:00.000Z',
    },
  )
})

test('translation fingerprint ignores object key order', () => {
  const left = buildTranslationFingerprint({ firstName: 'A', lastName: 'B' })
  const right = buildTranslationFingerprint({ lastName: 'B', firstName: 'A' })
  assert.equal(left, right)
})

test('reloaded scan reuses the saved translation fingerprint', () => {
  const picked = new File(['abcd'], 'my-passport.jpg', { lastModified: 1000 })
  const s3 = [{ field: 'passportScan', key: 'uuid/passportScan.jpg' }]
  const saved = buildTranslationFingerprint(
    { firstName: 'A', passportScan: picked },
    s3,
    { passportScan: fileSignature(picked) },
  )
  const restored = new File(['abcd'], 'passportScan.jpg', { lastModified: Date.now() })
  const again = buildTranslationFingerprint({ firstName: 'A', passportScan: restored }, s3, {})
  assert.equal(saved, again)
})

test('an edited form does not reuse the translation, and a leftover visa number does not count', () => {
  const before = { hadUSVisa: 'yes', visaNumber: 'L9066286', firstName: 'Limor' }
  const after = { hadUSVisa: 'no', visaNumber: 'L9066286', firstName: 'Limor' }
  const record = {
    fingerprint: buildTranslationFingerprint(before, [], {}),
    translated: 'Have you ever been issued a U.S. Visa? Yes\nVisa Number: L9066286',
  }
  assert.equal(translationMatchesForm(record, before, [], {}).translated, record.translated)
  assert.equal(translationMatchesForm(record, after, [], {}), null)

  const restamped = {
    fingerprint: buildTranslationFingerprint(after, [], {}),
    translated: record.translated,
  }
  assert.equal(translationMatchesForm(restamped, after, [], {}), null)
  const fresh = {
    fingerprint: restamped.fingerprint,
    translated: 'Have you ever been issued a U.S. Visa? No',
  }
  assert.equal(translationMatchesForm(fresh, after, [], {}).translated, fresh.translated)
})

test('no previous visa drops the old number and scan from the translation input', () => {
  const data = {
    hadUSVisa: 'no',
    visaNumber: 'L9066286',
    lastVisaIssueDate: '2016-11-07',
    visaNumberDoNotKnow: true,
    firstName: 'Limor',
  }
  const stripped = omitInactivePreviousVisa(data)
  assert.equal(stripped.hadUSVisa, 'no')
  assert.equal(stripped.visaNumber, '')
  assert.equal(stripped.lastVisaIssueDate, '')
  assert.equal(stripped.visaNumberDoNotKnow, false)
  assert.equal(stripped.firstName, 'Limor')
  assert.equal(data.visaNumber, 'L9066286')
  const documents = withoutInactiveVisaScan([
    { field: 'passportScan', key: 'p' },
    { field: 'existingVisaScan', key: 'v' },
  ], data)
  assert.deepEqual(documents, [{ field: 'passportScan', key: 'p' }])
  assert.equal(omitInactivePreviousVisa({ ...data, hadUSVisa: 'yes' }).visaNumber, 'L9066286')
})

test('a newly picked file changes the translation fingerprint', () => {
  const s3 = [{ field: 'passportScan', key: 'uuid/passportScan.jpg' }]
  const before = buildTranslationFingerprint({ firstName: 'A' }, s3, {})
  const picked = new File(['zzzz'], 'other.jpg', { lastModified: 5 })
  const after = buildTranslationFingerprint({ firstName: 'A', passportScan: picked }, s3, {})
  assert.notEqual(before, after)
})
