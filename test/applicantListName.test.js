import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applicantListName,
  isPlaceholderApplicantName,
  nextStoredName,
  shownApplicantName,
} from '../lib/applicantListName.js'

test('a form saved before the name was typed is not titled unnamed', () => {
  assert.equal(isPlaceholderApplicantName('unnamed unnamed'), true)
  assert.equal(isPlaceholderApplicantName('unnamed'), true)
  assert.equal(isPlaceholderApplicantName('AK'), true)
  assert.equal(shownApplicantName('', 'AK'), 'ללא שם')
  assert.equal(applicantListName({
    firstName: 'איציק',
    lastName: 'לופטג',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'איציק לופטג')
  assert.equal(
    shownApplicantName('', 'unnamed unnamed'),
    'ללא שם',
  )
  assert.equal(
    shownApplicantName('איציק לופטג', 'unnamed unnamed'),
    'איציק לופטג',
  )
})

test('the card title is the hebrew name', () => {
  assert.equal(applicantListName({
    firstName: 'איציק',
    lastName: 'לופטג',
    firstNameEnglish: '',
    lastNameEnglish: '',
  }), 'איציק לופטג')
  assert.equal(applicantListName({
    firstName: 'איציק',
    lastName: 'לופטג',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'איציק לופטג')
})

test('english passport name is used when the hebrew name is still empty', () => {
  assert.equal(applicantListName({
    firstName: '',
    lastName: '',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'IZHAK LUFTAG')
})

test('a save keeps a real title and replaces an english title once hebrew exists', () => {
  assert.deepEqual(
    nextStoredName({ displayName: 'ZIED SHIBLI', nameLanguage: 'en' }, { firstName: '', lastName: '' }),
    { displayName: 'ZIED SHIBLI', nameResolved: true, nameLanguage: 'en' },
  )
  assert.deepEqual(
    nextStoredName({ displayName: 'IZHAK LUFTAG', nameLanguage: 'en' }, {
      firstName: 'איציק',
      lastName: 'לופטג',
      firstNameEnglish: 'IZHAK',
      lastNameEnglish: 'LUFTAG',
    }),
    { displayName: 'איציק לופטג', nameResolved: true, nameLanguage: 'he' },
  )
  assert.deepEqual(
    nextStoredName({}, { firstName: '', lastName: '' }),
    { nameResolved: true, nameLanguage: 'none' },
  )
})

test('a real file name is kept when the questionnaire has no name yet', () => {
  assert.equal(shownApplicantName('', 'ZIED SHIBLI'), 'ZIED SHIBLI')
  assert.equal(shownApplicantName('', 'זייד שיבלי'), 'זייד שיבלי')
  assert.equal(isPlaceholderApplicantName('AK'), true)
})
