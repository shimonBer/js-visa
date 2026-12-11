import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contactFromFormData,
  contactFromReview,
  submittedPdfUpdateBody,
} from '../lib/grokMondayUpload.js'
import { mondayContactForMember, mondayItemIdForSave } from '../lib/mondayTarget.js'

const REVIEW = `
Surname: BITON
Given Name: NIRA
Primary Phone Number: +972 52-506-7848
Email Address: nira@example.com
Email Address: DOES NOT APPLY
`

test('review contact uses the applicant phone and the first email', () => {
  const contact = contactFromReview(REVIEW)
  assert.equal(contact.phone, '972525067848')
  assert.equal(contact.email, 'nira@example.com')
  assert.equal(contact.applicantName, 'NIRA BITON')
})

test('form contact wins the same fields the translation upload sends', () => {
  const contact = contactFromFormData({
    phoneCountryCode: '+972',
    phoneNumber: '525067848',
    email: 'nira@example.com',
    firstNameEnglish: 'Nira',
    lastNameEnglish: 'Biton',
    mondayItemId: '123',
    mondayDs160PdfKeys: 'form-1/nira_biton_ds160-confirmation.pdf\n',
  })
  assert.equal(contact.phone, '972525067848')
  assert.equal(contact.email, 'nira@example.com')
  assert.equal(contact.applicantName, 'Nira Biton')
  assert.deepEqual(contact.uploadedKeys, ['form-1/nira_biton_ds160-confirmation.pdf'])
})

test('a linked form uploads Monday files to its own item', () => {
  const child = {
    parentId: 'parent',
    phoneCountryCode: '+972',
    phoneNumber: '501111111',
    email: 'child@example.com',
    mondayItemId: 'child-card',
    mondayDs160PdfKeys: 'child/file.pdf',
  }
  const leader = {
    phoneCountryCode: '+972',
    phoneNumber: '502222222',
    email: 'leader@example.com',
    mondayItemId: 'leader-card',
  }
  const routed = mondayContactForMember(child, leader)
  assert.equal(routed.routedToLeader, false)
  assert.equal(routed.mondayItemId, 'child-card')
  assert.equal(routed.phone, '972502222222')
  assert.equal(routed.email, 'leader@example.com')
  assert.deepEqual(routed.uploadedKeys, ['child/file.pdf'])

  const inherited = mondayContactForMember({ ...child, mondayItemId: '' }, leader)
  assert.equal(inherited.routedToLeader, true)
  assert.equal(inherited.mondayItemId, 'leader-card')

  const alone = mondayContactForMember({ ...child, parentId: '' }, null)
  assert.equal(alone.routedToLeader, false)
  assert.equal(alone.mondayItemId, 'child-card')
})

test('an applicant keeps its own Monday item id', () => {
  assert.equal(mondayItemIdForSave('child-card', 'leader-card', true), 'child-card')
  assert.equal(mondayItemIdForSave('', 'leader-card', true), 'leader-card')
  assert.equal(mondayItemIdForSave('own-card', '', false), 'own-card')
})

test('each submitted pdf gets its own Monday update label', () => {
  assert.equal(submittedPdfUpdateBody('nira_biton_ds160-confirmation.pdf'), '📄 DS-160 Confirmation')
  assert.equal(submittedPdfUpdateBody('nira_biton_ds160-application.pdf'), '📄 DS-160 Print Application')
})
