import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applicantPostalLookupTarget,
  lookupApplicantPostalCode,
  lookupPortalApplicantPostalCode,
  resolveApplicantPostalCodes,
} from '../lib/applicantPostalCode.js'
import {
  applicantMailingPostalCode,
  isMissingPostalCode,
} from '../lib/postalCode.js'

function stubFetch(content, { ok = true, status = 200 } = {}) {
  const calls = []
  const impl = async (_url, options) => {
    calls.push(JSON.parse(options.body))
    return {
      ok,
      status,
      json: async () => ({ choices: [{ message: { content } }] }),
    }
  }
  impl.calls = calls
  return impl
}

test('empty and Does Not Apply postal codes are missing', () => {
  assert.equal(isMissingPostalCode(''), true)
  assert.equal(isMissingPostalCode('Does Not Apply'), true)
  assert.equal(isMissingPostalCode('N/A'), true)
  assert.equal(isMissingPostalCode('6473214'), false)
})

test('mailing zip is used only when the mailing address is different', () => {
  assert.equal(applicantMailingPostalCode({ addressZip: '1111111', mailingZip: '2222222' }), '1111111')
  assert.equal(applicantMailingPostalCode({
    mailingAddressSame: 'no',
    addressZip: '1111111',
    mailingZip: '2222222',
  }), '2222222')
})

test('lookup asks only for the applicant street and city', async () => {
  const fetchImpl = stubFetch(
    '{"postal_code":"1234567","source":"https://example.test/zip","confidence":"high"}',
  )
  const found = await lookupApplicantPostalCode(
    applicantPostalLookupTarget({
      addressStreet: 'HaGalil',
      addressCity: 'Granot',
      addressCountry: 'Israel',
      employerStreet: '27 Hermon Street',
      employerCity: 'Nahariya',
      employerZip: '2220527',
    }, 'addressZip'),
    'key',
    { fetchImpl },
  )
  assert.equal(found.postalCode, '1234567')
  const query = fetchImpl.calls[0].messages[1].content
  assert.match(query, /HaGalil/)
  assert.match(query, /Granot/)
  assert.doesNotMatch(query, /Hermon|Nahariya|2220527|JVISA/)
  assert.match(fetchImpl.calls[0].messages[0].content, /preparer/)
})

test('a low-confidence postal lookup is refused', async () => {
  const found = await lookupApplicantPostalCode(
    { street: 'HaGalil', city: 'Granot', country: 'Israel' },
    'key',
    { fetchImpl: stubFetch('{"postal_code":"1234567","confidence":"low"}') },
  )
  assert.equal(found, null)
})

test('missing home zip is filled from the applicant address, not a stored employer zip', async () => {
  const result = await resolveApplicantPostalCodes({
    addressStreet: 'HaGalil',
    addressCity: 'Granot',
    addressCountry: 'Israel',
    addressZip: '',
    employerZip: '2220527',
    mailingAddressSame: 'yes',
  }, 'key', {
    fetchImpl: stubFetch('{"postal_code":"7654321","confidence":"high"}'),
  })
  assert.equal(result.data.addressZip, '7654321')
  assert.equal(result.changed, true)
  assert.equal(result.unresolved.length, 0)
})

test('an applicant zip already entered is not replaced', async () => {
  const fetchImpl = stubFetch('{"postal_code":"7654321","confidence":"high"}')
  const result = await resolveApplicantPostalCodes({
    addressStreet: 'HaGalil',
    addressCity: 'Granot',
    addressZip: '1111111',
  }, 'key', { fetchImpl })
  assert.equal(result.data.addressZip, '1111111')
  assert.equal(fetchImpl.calls.length, 0)
})

test('lookup failure leaves the zip empty and records why', async () => {
  const result = await resolveApplicantPostalCodes({
    addressStreet: 'HaGalil',
    addressCity: 'Granot',
    addressZip: 'Does Not Apply',
  }, 'key', {
    fetchImpl: stubFetch('{"postal_code":"","confidence":"low"}'),
  })
  assert.equal(result.data.addressZip, 'Does Not Apply')
  assert.equal(result.mailingPostalCode, '')
  assert.match(result.unresolved[0].reason, /לא נמצא מיקוד מאומת/)
})

test('an in-form postal lookup uses only the applicant street and city', async () => {
  const fetchImpl = stubFetch(
    '{"postal_code":"1234567","source":"https://example.test/zip","confidence":"high"}',
  )
  const found = await lookupPortalApplicantPostalCode({
    addressStreet: 'HaGalil',
    addressCity: 'Granot',
    addressCountry: 'Israel',
    addressZip: '',
    employerZip: '2220527',
    employerCity: 'Nahariya',
    mailingAddressSame: 'yes',
  }, 'addressZip', 'key', { fetchImpl })
  assert.equal(found.postalCode, '1234567')
  assert.equal(found.found, true)
  const query = fetchImpl.calls[0].messages[1].content
  assert.match(query, /HaGalil/)
  assert.doesNotMatch(query, /Nahariya|2220527/)
})

test('an in-form postal miss does not invent a code', async () => {
  const found = await lookupPortalApplicantPostalCode({
    addressStreet: 'HaGalil',
    addressCity: 'Granot',
    addressZip: '',
  }, 'addressZip', 'key', {
    fetchImpl: stubFetch('{"postal_code":"","confidence":"low"}'),
  })
  assert.equal(found.postalCode, '')
  assert.equal(found.found, false)
})
