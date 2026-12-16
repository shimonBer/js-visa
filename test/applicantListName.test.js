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

test('a hebrew given name keeps an english surname that is already filled', () => {
  assert.equal(applicantListName({
    firstName: 'איציק',
    lastName: '',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'איציק LUFTAG')
})

test('english passport name is used when the hebrew name is still empty', () => {
  assert.equal(applicantListName({
    firstName: '',
    lastName: '',
    firstNameEnglish: 'IZHAK',
    lastNameEnglish: 'LUFTAG',
  }), 'IZHAK LUFTAG')
})

test('a save with no name keeps the name already on the card', () => {
  assert.deepEqual(
    nextStoredName({ displayName: 'זייד שיבלי' }, { firstName: '', lastName: '' }),
    { displayName: 'זייד שיבלי', nameResolved: true },
  )
  assert.deepEqual(
    nextStoredName({}, { firstName: 'איציק', lastName: 'לופטג' }),
    { displayName: 'איציק לופטג', nameResolved: true },
  )
})

test('a real file name is kept when the questionnaire has no name yet', () => {
  assert.equal(shownApplicantName('', 'זייד שיבלי'), 'זייד שיבלי')
  assert.equal(isPlaceholderApplicantName('AK'), false)
})
