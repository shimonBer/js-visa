import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cityStreetFallback,
  fillMissingInstitutionAddressesInText,
  findInstitutionsMissingAddress,
  listPortalInstitutionsMissingStreet,
  lookupInstitutionAddress,
  lookupPortalInstitutionStreet,
  resolveMissingInstitutionAddresses,
  resolvePortalInstitutionStreets,
  sanitizeStreet,
} from '../lib/institutionAddresses.js'

/** A fetch stand-in that answers with one chat completion body. */
function stubFetch(content, { ok = true, status = 200 } = {}) {
  const calls = []
  const impl = async (url, options) => {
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

// ─── Detection ───────────────────────────────────────────────────────────────

test('finds employers and schools whose street address is missing', () => {
  const sheet = {
    work_present: {
      employer_name: 'Liat Gallia Marketing',
      employer_street: 'HaKabaim 11',
      employer_city: 'Ramat Gan',
    },
    work_previous: {
      employers: [{
        employer_name: 'Elbit Systems Ltd',
        employer_street: 'Road 4',
        employer_city: 'Hod HaSharon',
      }],
      schools: [{
        school_name: 'Ort Ironi D',
        school_street: 'N/A',
        school_city: 'Modiin',
        school_country: 'Israel',
      }],
    },
  }

  const missing = findInstitutionsMissingAddress(sheet)
  assert.equal(missing.length, 1)
  assert.equal(missing[0].name, 'Ort Ironi D')
  assert.equal(missing[0].city, 'Modiin')
  assert.equal(missing[0].country, 'Israel')
  assert.equal(missing[0].streetKey, 'school_street')
})

test('the present employer or school is found by employer_or_school_name', () => {
  const missing = findInstitutionsMissingAddress({
    work_present: {
      employer_or_school_name: 'Ort Ironi D',
      street_address_line1: '',
      city: 'Modiin',
      country: 'Israel',
    },
  })
  assert.equal(missing.length, 1)
  assert.equal(missing[0].name, 'Ort Ironi D')
  assert.equal(missing[0].city, 'Modiin')
  assert.equal(missing[0].streetKey, 'street_address_line1')
  assert.equal(missing[0].where, 'work_present')
})

test('treats every "not applicable" phrasing as a missing address', () => {
  for (const value of ['N/A', 'none', 'unknown', 'Not Relevant', '', null, '-',
    '✅ Check "Does Not Apply"', '*(leave blank)*']) {
    const sheet = { s: { school_name: 'X', school_street: value, school_city: 'Y' } }
    assert.equal(
      findInstitutionsMissingAddress(sheet).length, 1,
      `${JSON.stringify(value)} should count as missing`,
    )
  }
})

test('a nameless or already-addressed institution is not a candidate', () => {
  // Street present — nothing to look up.
  assert.equal(findInstitutionsMissingAddress({
    a: { school_name: 'X', school_street: 'Herzl 1', school_city: 'Y' },
  }).length, 0)

  // No name to search for.
  assert.equal(findInstitutionsMissingAddress({
    a: { school_name: 'N/A', school_street: 'N/A', school_city: 'Y' },
  }).length, 0)

  // A second address line missing is not a problem; only line 1 is required.
  assert.equal(findInstitutionsMissingAddress({
    a: {
      school_name: 'X', school_street_line1: 'Herzl 1',
      school_street_line2: '', school_city: 'Y',
    },
  }).length, 0)
})

test('the applicant home address is not mistaken for an institution', () => {
  const sheet = {
    address: {
      street_address_line1: 'N/A',
      city: 'Ramat Gan',
      country: 'Israel',
    },
  }
  // It has a city and a blank street, but no institution name, so there is
  // nothing to search the web for.
  assert.equal(findInstitutionsMissingAddress(sheet).length, 0)
})

test('portal candidates include current employer, school, previous jobs and education', () => {
  const missing = listPortalInstitutionsMissingStreet({
    currentOccupation: 'BUSINESS',
    employerName: 'Elbit Systems',
    employerStreet: '',
    employerCity: 'Haifa',
    employerCountry: 'Israel',
    workedAnotherJobLast5Years: 'yes',
    previousEmployments: [{ employerName: 'Old Co', street: '', city: 'Tel Aviv', country: 'Israel' }],
    hasEducation: 'yes',
    educationRecords: [{ institutionName: 'Ort Ironi D', street: '', city: 'Modiin', country: 'Israel' }],
  })
  assert.deepEqual(missing.map((row) => row.streetPath), [
    'employerStreet',
    'previousEmployments.0.street',
    'educationRecords.0.street',
  ])

  const student = listPortalInstitutionsMissingStreet({
    currentOccupation: 'STUDENT',
    studentInstitutionName: "Galil Ma'aravi Comprehensive School",
    studentInstitutionStreet: '',
    studentInstitutionCity: 'Nahariya',
    addressCountry: 'Israel',
  })
  assert.equal(student.length, 1)
  assert.equal(student[0].streetPath, 'studentInstitutionStreet')
})

test('a university name with no city is still looked up', () => {
  const missing = listPortalInstitutionsMissingStreet({
    hasEducation: 'yes',
    educationRecords: [{ institutionName: 'Tel Aviv University', street: '', city: '' }],
  })
  assert.equal(missing.length, 1)
  assert.equal(missing[0].streetPath, 'educationRecords.0.street')
  assert.equal(missing[0].cityPath, 'educationRecords.0.city')
  assert.equal(missing[0].city, '')

  const tooShort = listPortalInstitutionsMissingStreet({
    currentOccupation: 'STUDENT',
    studentInstitutionName: 'TU',
    studentInstitutionStreet: '',
  })
  assert.equal(tooShort.length, 0)
})

test('a portal street the applicant already typed is not a candidate', () => {
  const missing = listPortalInstitutionsMissingStreet({
    currentOccupation: 'BUSINESS',
    employerName: 'Elbit Systems',
    employerStreet: 'HaKabaim 11',
    employerCity: 'Haifa',
    employerZip: '1234567',
  })
  assert.equal(missing.length, 0)

  const needsPostal = listPortalInstitutionsMissingStreet({
    currentOccupation: 'BUSINESS',
    employerName: 'Elbit Systems',
    employerStreet: 'HaKabaim 11',
    employerCity: 'Haifa',
    employerZip: '',
  })
  assert.equal(needsPostal.length, 1)
  assert.equal(needsPostal[0].postalMissing, true)
  assert.equal(needsPostal[0].zipPath, 'employerZip')
})

// ─── Sanitizing ──────────────────────────────────────────────────────────────

test('street values are trimmed to what the DS-160 accepts', () => {
  // A trailing period is what made CEAC reject "Elbit Systems Ltd.".
  assert.equal(sanitizeStreet('64 Bialik Blvd.'), '64 Bialik Blvd')
  assert.equal(sanitizeStreet('  Emek   Harod 9  '), 'Emek Harod 9')
  assert.equal(sanitizeStreet("Ta'as Sha'ar Si"), "Ta'as Sha'ar Si")
  assert.equal(sanitizeStreet('רחוב הרצל 1'), '1')
  assert.equal(sanitizeStreet('x'.repeat(60)).length, 40)
})

test('the city fallback is the city name only', () => {
  assert.equal(cityStreetFallback('Nahariya'), 'Nahariya')
  assert.equal(cityStreetFallback(''), '')
  assert.equal(cityStreetFallback('N/A'), '')
})

// ─── Lookup ──────────────────────────────────────────────────────────────────

test('a high-confidence result is accepted and cleaned', async () => {
  const fetchImpl = stubFetch(
    '{"street":"Emek Harod 9","postal_code":"7161000",' +
    '"source":"https://modiin.ort.org.il/","confidence":"high"}',
  )
  const found = await lookupInstitutionAddress(
    { name: 'Ort Ironi D', city: 'Modiin', country: 'Israel' },
    'key', { fetchImpl },
  )

  assert.deepEqual(found, {
    street: 'Emek Harod 9',
    city: '',
    postalCode: '7161000',
    source: 'https://modiin.ort.org.il/',
    confidence: 'high',
  })
  // The institution, its city and its country all have to reach the model, or it
  // answers about a same-named place somewhere else.
  assert.match(fetchImpl.calls[0].messages[1].content, /Ort Ironi D, Modiin, Israel/)
})

test('a low-confidence or empty result is refused', async () => {
  for (const content of [
    '{"street":"","postal_code":"","confidence":"low"}',
    '{"street":"Emek Harod 9","confidence":"low"}',
    '{"street":"-","confidence":"high"}',
    '{"street":"12","confidence":"high"}',
    'I could not find that institution.',
  ]) {
    const found = await lookupInstitutionAddress(
      { name: 'Zzqx Academy', city: 'Modiin' }, 'key', { fetchImpl: stubFetch(content) },
    )
    assert.equal(found, null, `should refuse: ${content}`)
  }
})

test('JSON wrapped in prose or a fenced block is still read', async () => {
  const found = await lookupInstitutionAddress(
    { name: 'X', city: 'Y' }, 'key',
    { fetchImpl: stubFetch('Here it is:\n```json\n{"street":"Herzl 1","confidence":"high"}\n```') },
  )
  assert.equal(found.street, 'Herzl 1')
})

// ─── Orchestration ───────────────────────────────────────────────────────────

test('resolved addresses are written into the sheet', async () => {
  const sheet = {
    work_previous: {
      schools: [{ school_name: 'Ort Ironi D', school_street: 'N/A', school_city: 'Modiin' }],
    },
  }
  const result = await resolveMissingInstitutionAddresses(sheet, 'key', {
    fetchImpl: stubFetch('{"street":"Emek Harod 9","postal_code":"7161000","confidence":"high"}'),
  })

  assert.equal(sheet.work_previous.schools[0].school_street, 'Emek Harod 9')
  assert.equal(result.resolved.length, 1)
  assert.equal(result.unresolved.length, 0)
})

test('an unresolved address uses the city, not a fragment of the institution name', async () => {
  const sheet = {
    s: {
      school_name: "Galil Ma'aravi Comprehensive School",
      school_street: 'N/A',
      school_city: 'Nahariya',
    },
  }
  const result = await resolveMissingInstitutionAddresses(sheet, 'key', {
    fetchImpl: stubFetch('{"street":"","confidence":"low"}'),
  })

  assert.equal(sheet.s.school_street, 'Nahariya')
  assert.deepEqual(result.resolved, [])
  assert.equal(result.unresolved[0].name, "Galil Ma'aravi Comprehensive School")
  assert.equal(result.unresolved[0].street, 'Nahariya')
})

test('an unresolved address with no city invents nothing', async () => {
  const sheet = {
    s: {
      school_name: "Galil Ma'aravi Comprehensive School",
      school_street: 'N/A',
      school_city: '',
    },
  }
  const result = await resolveMissingInstitutionAddresses(sheet, 'key', {
    fetchImpl: stubFetch('{"street":"","confidence":"low"}'),
  })
  assert.equal(sheet.s.school_street, 'N/A')
  assert.equal(result.unresolved[0].street, '')
})

test('a lookup failure never breaks the translation', async () => {
  const sheet = { s: { school_name: 'X School', school_street: 'N/A', school_city: 'Y' } }
  const failing = async () => { throw new Error('network down') }

  const result = await resolveMissingInstitutionAddresses(sheet, 'key', { fetchImpl: failing })
  assert.equal(result.unresolved.length, 1)
  assert.equal(sheet.s.school_street, 'Y')
})

test('a missing address in the review text becomes the city', () => {
  const text = [
    "School / Institution Name: Galil Ma'aravi Comprehensive School",
    'Address: N/A',
    'City: Nahariya',
    'Employer Name: Elbit Systems Ltd',
    'Employer Address: Road 4',
  ].join('\n')
  assert.equal(
    fillMissingInstitutionAddressesInText(text),
    [
      "School / Institution Name: Galil Ma'aravi Comprehensive School",
      'Address: Nahariya',
      'City: Nahariya',
      'Employer Name: Elbit Systems Ltd',
      'Employer Address: Road 4',
    ].join('\n'),
  )
})

test('a missing review address with no city is left unchanged', () => {
  const text = [
    "School / Institution Name: Galil Ma'aravi Comprehensive School",
    'Address: N/A',
    'City: N/A',
  ].join('\n')
  assert.equal(fillMissingInstitutionAddressesInText(text), text)
})

test("a postal code the applicant supplied is not overwritten", async () => {
  const sheet = {
    s: {
      school_name: 'X', school_street: 'N/A', school_city: 'Y',
      school_postal_code: null,
    },
  }
  await resolveMissingInstitutionAddresses(sheet, 'key', {
    fetchImpl: stubFetch('{"street":"Herzl 1","postal_code":"7161000","confidence":"high"}'),
  })

  // null is a deliberate "does not apply" from the extractor, so the search
  // result must not replace it — the form has a checkbox for that field.
  assert.equal(sheet.s.school_postal_code, null)
  assert.equal(sheet.s.school_street, 'Herzl 1')
})

test('portal streets already typed are left unchanged after lookup', async () => {
  const result = await resolvePortalInstitutionStreets({
    currentOccupation: 'BUSINESS',
    employerName: 'Elbit Systems',
    employerStreet: 'HaKabaim 11',
    employerCity: 'Haifa',
  }, 'key', {
    fetchImpl: stubFetch('{"street":"Wrong Street 1","confidence":"high"}'),
  })
  assert.equal(result.data.employerStreet, 'HaKabaim 11')
  assert.equal(result.changed, false)
})

test('a typed employer street still receives a verified postal code', async () => {
  const result = await resolvePortalInstitutionStreets({
    currentOccupation: 'BUSINESS',
    employerName: 'Elbit Systems',
    employerStreet: 'HaKabaim 11',
    employerCity: 'Haifa',
    employerZip: '',
    employerZipDoesNotApply: true,
  }, 'key', {
    fetchImpl: stubFetch('{"street":"Wrong Street 1","postal_code":"3303201","confidence":"high"}'),
  })
  assert.equal(result.data.employerStreet, 'HaKabaim 11')
  assert.equal(result.data.employerZip, '3303201')
  assert.equal(result.data.employerZipDoesNotApply, false)
  assert.equal(result.changed, true)
})

test('an in-form miss offers the city and never the institution fragment', async () => {
  const result = await lookupPortalInstitutionStreet(
    { name: "Galil Ma'aravi Comprehensive School", city: 'Nahariya', country: 'Israel' },
    'key',
    { fetchImpl: stubFetch('{"street":"","confidence":"low"}') },
  )
  assert.equal(result.street, 'Nahariya')
  assert.equal(result.source, 'city')
  assert.equal(result.found, false)
})
