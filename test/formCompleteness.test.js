import assert from 'node:assert/strict'
import test from 'node:test'

import { calculateCompleteness, dateSanityFields } from '../src/lib/formCompleteness.js'

function missing(data) {
  return calculateCompleteness(data).missingFields.map((item) => item.field)
}

test('a current high school student can leave past education as no', () => {
  const fields = missing({
    currentOccupation: 'STUDENT',
    studentLevel: 'high_school',
    studentInstitutionName: 'תיכון גליל',
    studentDegree: 'תיכון',
    studentStartDate: '2024-09-01',
    studentInstitutionPhone: '040000000',
    studentInstitutionCity: 'נהריה',
    hasEducation: 'no',
    educationRecords: [{ institutionName: '', courseOfStudy: '', dateFrom: '', dateTo: '' }],
  })
  for (const field of [
    'studentLevel',
    'educationRecords.0.institutionName',
    'educationRecords.0.courseOfStudy',
    'educationRecords.0.dateFrom',
    'educationRecords.0.dateTo',
  ]) {
    assert.equal(fields.includes(field), false, field)
  }
})

test('no exact lodging address and no US contact are not missing fields', () => {
  const fields = missing({
    specificTravelPlans: 'no',
    hasExactAccommodationAddress: 'no',
    accommodationCity: 'New York',
    accommodationState: 'NY',
    hasUSContact: 'no',
  })
  for (const field of [
    'accommodationStreet1',
    'contactRelationship',
    'contactStreet',
    'contactCity',
    'contactState',
    'contactPhone',
    'contactEmail',
    'contactSurnames',
  ]) {
    assert.equal(fields.includes(field), false, field)
  }
})

test('an exact lodging address and a US contact stay required', () => {
  const fields = missing({
    specificTravelPlans: 'no',
    hasExactAccommodationAddress: 'yes',
    hasUSContact: 'yes',
  })
  for (const field of [
    'accommodationStreet1',
    'contactRelationship',
    'contactStreet',
    'contactCity',
    'contactState',
    'contactPhone',
    'contactEmail',
  ]) {
    assert.equal(fields.includes(field), true, field)
  }
  assert.equal(fields.includes('accommodationState'), true)
})

test('group travel requires the group name and skips companion rows', () => {
  const grouped = missing({
    travelingWithOthers: 'yes',
    travelingAsGroup: 'yes',
    travelCompanions: [{ surname: '', givenName: '', relationship: '' }],
  })
  assert.equal(grouped.includes('travelGroupName'), true)
  assert.equal(grouped.includes('travelCompanions.0.surname'), false)

  const named = missing({
    travelingWithOthers: 'yes',
    travelingAsGroup: 'no',
    travelGroupName: 'Tour',
    travelCompanions: [{ surname: '', givenName: '', relationship: '' }],
  })
  assert.equal(named.includes('travelGroupName'), false)
  assert.equal(named.includes('travelCompanions.0.surname'), true)
  assert.equal(named.includes('travelCompanions.0.relationship'), true)
})

test('present and U.S. employers use the company payer fields', () => {
  for (const tripPayerType of ['PRESENT_EMPLOYER', 'EMPLOYER_IN_US', 'OTHER_COMPANY_ORGANIZATION']) {
    const fields = missing({ tripPayerType })
    for (const field of ['tripPayerOrgName', 'tripPayerPhone', 'tripPayerOrgRelationship', 'tripPayerAddressStreet1', 'tripPayerAddressCity', 'tripPayerAddressCountry']) {
      assert.equal(fields.includes(field), true, `${tripPayerType} ${field}`)
    }
  }
})

test('military service requires rank, specialty, and dates', () => {
  const fields = missing({
    servedInMilitary: 'yes',
    militaryService: [{ country: 'Israel', branch: 'IDF', rank: '', specialty: '', specialtyNA: false, dateFrom: '', dateTo: '' }],
  })
  for (const field of ['militaryService.0.rank', 'militaryService.0.specialty', 'militaryService.0.dateFrom', 'militaryService.0.dateTo']) {
    assert.equal(fields.includes(field), true, field)
  }
})

test('national id is optional when marked does not apply', () => {
  assert.equal(missing({ idNumber: '', idNumberNA: true }).includes('idNumber'), false)
  assert.equal(missing({ idNumber: '' }).includes('idNumber'), true)
})

test('yes toggles require their sub-fields', () => {
  const fields = missing({
    mailingAddressSame: 'no',
    otherPhonesLastFiveYears: 'yes',
    otherEmailsLastFiveYears: 'yes',
    hasSpecializedSkills: 'yes',
    hasClanOrTribe: 'yes',
    hasWebsiteContent: 'yes',
    websiteContentList: [{ platform: '', identifier: '' }],
  })
  for (const field of [
    'mailingStreet',
    'mailingCity',
    'mailingZip',
    'otherPhones.0.number',
    'otherEmails.0.address',
    'specializedSkillsDescription',
    'clanOrTribeName',
    'websiteContentList.0.platform',
    'websiteContentList.0.identifier',
  ]) {
    assert.equal(fields.includes(field), true, field)
  }
})

test('home and mailing postal codes are required and Does Not Apply does not count', () => {
  assert.equal(missing({}).includes('addressZip'), true)
  assert.equal(missing({ addressZip: 'Does Not Apply' }).includes('addressZip'), true)
  assert.equal(missing({ addressZip: '6473214' }).includes('addressZip'), false)
  assert.equal(missing({ mailingAddressSame: 'yes', mailingZip: '' }).includes('mailingZip'), false)
  assert.equal(missing({ mailingAddressSame: 'no', mailingZip: '' }).includes('mailingZip'), true)
})

test('arrival, departure, and passport dates follow CEAC order', () => {
  const today = new Date(Date.UTC(2026, 11, 19))
  assert.deepEqual(
    dateSanityFields({
      plannedArrivalDate: '2026-12-19',
      specificTravelPlans: 'yes',
      departureDateUS: '2026-12-18',
      passportIssueDate: '2024-01-01',
      passportExpirationDate: '2026-12-01',
    }, today),
    ['plannedArrivalDate', 'departureDateUS', 'passportExpirationDate'],
  )
  assert.deepEqual(
    dateSanityFields({
      plannedArrivalDate: '2027-01-02',
      specificTravelPlans: 'yes',
      departureDateUS: '2027-01-10',
      passportIssueDate: '2024-01-01',
      passportExpirationDate: '2030-01-01',
    }, today),
    [],
  )
})
