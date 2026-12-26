import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { buildGrokFillPackage } from '../lib/grokBotFill.js'
import { handleGrokFill } from '../lib/grokBotRoutes.js'
import { setPermissionsReaderForTests, resetPermissionsCacheForTests } from '../lib/permissions.js'
import { memoryStaffStore, setStaffStoreForTests } from '../lib/staffStore.js'
import {
  appendConfirmedLogicalWarnings,
  CONFIRMED_WARNINGS_HEADING,
  detectLogicalWarnings,
  logicalWarningsConfirmed,
} from '../lib/ds160LogicalWarnings.js'
import {
  MISSING_REVIEW_ERROR,
  missingFieldsInReviewText,
} from '../lib/ds160ReviewGate.js'
import { calculateCompleteness } from '../src/lib/formCompleteness.js'

const SECRET = 'webhook-key-not-in-the-body'
const TODAY = new Date(2026, 5, 1)

function missing(data) {
  return calculateCompleteness(data).missingFields.map((item) => item.field)
}

function staffToken() {
  const payload = Buffer.from(JSON.stringify({
    u: 'staff',
    a: true,
    e: Date.now() + 60_000,
  })).toString('base64')
  const sig = crypto.createHmac('sha256', process.env.JWT_SECRET).update(payload).digest('base64')
  return `${payload}.${sig}`
}

function response() {
  return {
    statusCode: 0,
    body: '',
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = payload || '' },
  }
}

const overlapForm = {
  hasEducation: 'yes',
  educationRecords: [{
    institutionName: 'תיכון גליל',
    dateFrom: '2016-09-01',
    dateTo: '2020-06-30',
  }],
  servedInMilitary: 'yes',
  militaryService: [{
    branch: 'IDF',
    dateFrom: '2019-03-01',
    dateTo: '2022-03-01',
  }],
}

test('former spouse country of birth blocks a divorced questionnaire', () => {
  const fields = missing({
    maritalStatus: 'גרוש',
    formerSpouses: [{
      surnames: 'Cohen',
      nationality: 'ISRAEL',
      birthCity: 'Haifa',
      birthCountry: '',
      birthCountryNA: true,
      marriageDate: '2010-01-01',
      marriageEndDate: '2012-01-01',
      howEnded: 'Divorce',
      terminationCountry: 'Israel',
    }],
  })
  assert.equal(fields.includes('formerSpouses.0.birthCountry'), true)

  const filled = missing({
    maritalStatus: 'פרוד',
    formerSpouses: [{
      surnames: 'Cohen',
      nationality: 'ISRAEL',
      birthCity: 'Haifa',
      birthCountry: 'ISRAEL',
      birthCountryNA: false,
    }],
  })
  assert.equal(filled.includes('formerSpouses.0.birthCountry'), false)
  assert.equal(missing({ maritalStatus: 'רווק', formerSpouses: [{ birthCountry: '' }] }).includes('formerSpouses.0.birthCountry'), false)
})

test('a school or employer street can fall back to the city', () => {
  const employer = missing({
    currentOccupation: 'BUSINESS',
    employerName: 'Ort',
    employerCity: 'Modiin',
    employerStreet: '',
    jobTitle: 'Teacher',
    employerPhone: '0500000000',
    employmentStartDate: '2020-01-01',
  })
  assert.equal(employer.includes('employerStreet'), false)

  const school = missing({
    currentOccupation: 'STUDENT',
    studentInstitutionName: 'Galil',
    studentInstitutionCity: 'Kfar Saba',
    studentInstitutionStreet: '',
    studentDegree: 'Math',
    studentStartDate: '2024-09-01',
    studentInstitutionPhone: '0500000000',
  })
  assert.equal(school.includes('studentInstitutionStreet'), false)

  const noCity = missing({
    currentOccupation: 'MILITARY',
    employerName: 'IDF',
    employerCity: '',
    employerStreet: '',
  })
  assert.equal(noCity.includes('employerStreet'), true)
  assert.equal(noCity.includes('employerCity'), true)
})

test('logical warnings block submission until the checkbox confirms them', () => {
  const warnings = detectLogicalWarnings(overlapForm, TODAY)
  assert.equal(warnings.some((warning) => warning.message.includes('חפיפה בתאריכים')), true)
  assert.equal(logicalWarningsConfirmed(overlapForm, warnings), false)
  assert.equal(logicalWarningsConfirmed({
    ...overlapForm,
    logicalWarningsConfirmed: true,
    confirmedLogicalWarnings: ['אישור כללי'],
  }, warnings), false)

  const confirmed = {
    ...overlapForm,
    logicalWarningsConfirmed: true,
    confirmedLogicalWarnings: warnings.map((warning) => warning.message),
  }
  assert.equal(logicalWarningsConfirmed(confirmed, warnings), true)

  const review = appendConfirmedLogicalWarnings('Surname: COHEN', confirmed, TODAY)
  assert.match(review, new RegExp(CONFIRMED_WARNINGS_HEADING))
  assert.match(review, /חפיפה בתאריכים בין לימודים בתיכון גליל/)
  assert.match(review, /שירות צבאי \(IDF\)/)
  assert.equal(appendConfirmedLogicalWarnings('Surname: COHEN', overlapForm, TODAY), 'Surname: COHEN')
})

test('a previous US arrival before the visa issue date is a confirmable warning', () => {
  const data = {
    hadUSVisa: 'yes',
    visitedUSBefore: 'yes',
    lastVisaIssueDate: '2020-06-01',
    previousUSVisits: [{ arrivalDate: '2019-01-15' }],
  }
  const warnings = detectLogicalWarnings(data, TODAY)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0].message, /15\/01\/2019/)
  assert.match(warnings[0].message, /01\/06\/2020/)
  const confirmed = {
    ...data,
    logicalWarningsConfirmed: true,
    confirmedLogicalWarnings: warnings.map((warning) => warning.message),
  }
  const review = appendConfirmedLogicalWarnings('Given Name: Maya', confirmed, TODAY)
  assert.match(review, /CONFIRMED LOGICAL WARNINGS:/)
  assert.match(review, /15\/01\/2019/)
})

test('review text missing fields block the fill package, except a street with a city', () => {
  const blocked = missingFieldsInReviewText([
    'Surname: COHEN',
    'Former Spouse Country of Birth: ❗ MISSING',
    'Employer Address: ❗ MISSING',
    'Employer City: Modiin',
    'Street Address (Line 2): ❗ MISSING',
  ].join('\n'))
  assert.deepEqual(blocked, ['Former Spouse Country of Birth'])

  const streetAndCityMissing = missingFieldsInReviewText([
    'Employer Address: ❗ MISSING',
    'Employer City: ❗ MISSING',
  ].join('\n'))
  assert.deepEqual(streetAndCityMissing, ['Employer Address', 'Employer City'])

  const missingZip = missingFieldsInReviewText([
    'Postal Zone/ZIP Code: Does not apply',
    'Mailing Postal Zone/ZIP Code: ❗ MISSING',
    'Previous Employer Postal Zone/ZIP Code: Does not apply',
  ].join('\n'))
  assert.deepEqual(missingZip, ['Postal Zone/ZIP Code', 'Mailing Postal Zone/ZIP Code'])

  const townWithoutStreet = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: 'Street Address (Line 1): ❗ MISSING\nCity: Yeruham\nSurname: COHEN',
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(townWithoutStreet.ok, true)

  const missingCountry = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: 'Former Spouse Country of Birth: ❗ MISSING\nSurname: COHEN',
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(missingCountry.ok, false)
  assert.equal(missingCountry.error, MISSING_REVIEW_ERROR)
  assert.deepEqual(missingCountry.missingFields, ['Former Spouse Country of Birth'])
})

test('confirmed warnings stay in the review that the filler receives', () => {
  const warnings = detectLogicalWarnings(overlapForm, TODAY)
  const confirmed = {
    ...overlapForm,
    logicalWarningsConfirmed: true,
    confirmedLogicalWarnings: warnings.map((warning) => warning.message),
  }
  const review = appendConfirmedLogicalWarnings('Surname: COHEN', confirmed, TODAY)
  const built = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: review,
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(built.ok, true)
  assert.match(built.stored.reviewText, /CONFIRMED LOGICAL WARNINGS:/)
  assert.match(built.stored.reviewText, /חפיפה בתאריכים/)
})

test('handleGrokFill refuses a review with missing CEAC fields before dispatch', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret'
  setStaffStoreForTests(memoryStaffStore())
  setPermissionsReaderForTests(async () => ({
    schemaVersion: 1,
    revision: 1,
    ADMIN: {
      casesRead: true, casesCreate: true, casesEdit: true, groupsManage: true, groupUpdate: true, casesCopy: true,
      documentsRead: true, documentsUpload: true, documentsDownload: true, linksManage: true, i94Check: true,
      translate: true, translateGroup: true, editTranslation: true, approveTranslation: true, fillDS160: true,
      submitDS160: true, embassyRegister: true, mondaySync: true, archive: true, restore: true, renew: true,
      caseHistory: true, usersManage: true, documentsDelete: true, settingsManage: true, integrationsManage: true,
      bulkExport: true, securityLogRead: true, endMigration: true,
    },
    AGENT: {
      casesRead: true, casesCreate: true, casesEdit: true, groupsManage: true, groupUpdate: true, casesCopy: true,
      documentsRead: true, documentsUpload: true, documentsDownload: true, linksManage: true, i94Check: true,
      translate: true, translateGroup: true, editTranslation: true, approveTranslation: true, fillDS160: true,
      submitDS160: true, embassyRegister: true, mondaySync: true, archive: true, restore: true, renew: true,
      caseHistory: true, usersManage: false, documentsDelete: false, settingsManage: false, integrationsManage: false,
      bulkExport: false, securityLogRead: false, endMigration: false,
    },
  }))
  resetPermissionsCacheForTests()
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  process.env.JVISA_WEBHOOK_URL = 'https://bot.example/hook'
  process.env.JVISA_WEBHOOK_SECRET = 'webhook-secret'
  let stored = false
  let fetched = false
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    fetched = true
    return { ok: true }
  }
  try {
    const res = response()
    await handleGrokFill({
      method: 'POST',
      headers: {
        authorization: `Bearer ${staffToken()}`,
        host: 'portal.example',
      },
      body: {
        formId: 'form-1',
        reviewText: 'Former Spouse Country of Birth: ❗ MISSING\nCity: Haifa',
        firstName: 'Nira',
        lastName: 'Biton',
      },
    }, res, async () => {
      stored = true
      return { ok: true }
    })
    assert.equal(res.statusCode, 400)
    const body = JSON.parse(res.body)
    assert.equal(body.started, false)
    assert.equal(body.error, MISSING_REVIEW_ERROR)
    assert.deepEqual(body.missingFields, ['Former Spouse Country of Birth'])
    assert.equal(stored, false)
    assert.equal(fetched, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
