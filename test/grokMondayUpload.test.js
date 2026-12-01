import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contactFromFormData,
  contactFromReview,
  submittedPdfUpdateBody,
} from '../lib/grokMondayUpload.js'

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

test('each submitted pdf gets its own Monday update label', () => {
  assert.equal(submittedPdfUpdateBody('nira_biton_ds160-confirmation.pdf'), '📄 DS-160 Confirmation')
  assert.equal(submittedPdfUpdateBody('nira_biton_ds160-application.pdf'), '📄 DS-160 Print Application')
})
