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
  }), 'IZHAK LUFTAG')
  assert.equal(
    shownApplicantName('', 'unnamed unnamed'),
    'ללא שם',
  )
  assert.equal(
    shownApplicantName('איציק לופטג', 'unnamed unnamed'),
    'ללא שם',
  )
})

test('a hebrew name is not the card title', () => {
  assert.equal(applicantListName({
    firstName: 'איציק',
    lastName: 'לופטג',
    firstNameEnglish: '',
    lastNameEnglish: '',
  }), '')
  assert.equal(applicantListName({
    firstName: 'איציק',
    lastName: '',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'IZHAK LUFTAG')
})

test('english passport name is used when the hebrew name is still empty', () => {
  assert.equal(applicantListName({
    firstName: '',
    lastName: '',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'IZHAK LUFTAG')
})

test('a save with no english name keeps an english title and drops a hebrew one', () => {
  assert.deepEqual(
    nextStoredName({ displayName: 'ZIED SHIBLI' }, { firstName: '', lastName: '' }),
    { displayName: 'ZIED SHIBLI', nameResolved: true },
  )
  assert.deepEqual(
    nextStoredName({ displayName: 'זייד שיבלי' }, { firstName: 'זייד', lastName: 'שיבלי' }),
    { nameResolved: true },
  )
  assert.deepEqual(
    nextStoredName({}, {
      firstName: 'איציק',
      lastName: 'לופטג',
      firstNameEnglish: 'IZHAK',
      lastNameEnglish: 'LUFTAG',
    }),
    { displayName: 'IZHAK LUFTAG', nameResolved: true },
  )
})

test('a real english file name is kept when the questionnaire has no name yet', () => {
  assert.equal(shownApplicantName('', 'ZIED SHIBLI'), 'ZIED SHIBLI')
  assert.equal(shownApplicantName('', 'זייד שיבלי'), 'ללא שם')
  assert.equal(isPlaceholderApplicantName('AK'), true)
})
