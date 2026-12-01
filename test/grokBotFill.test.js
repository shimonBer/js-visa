import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildGrokWebhookPayload,
  DS160_SECURITY_ANSWER,
  DS160_SECURITY_QUESTION,
  verifyGrokCallbackToken,
} from '../lib/grokBotFill.js'

const SECRET = 'webhook-key-not-in-the-body'

test('webhook payload carries the review, file names, and callback token', () => {
  const built = buildGrokWebhookPayload({
    formId: 'form-1',
    reviewText: 'Surname: BITON',
    firstName: 'Nira',
    lastName: 'Biton',
    callbackUrl: 'https://js-visa.vercel.app/api/grok-bot-result',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(built.ok, true)
  assert.match(built.body.reviewText, /^# DS160_FORM_ID=form-1/)
  assert.deepEqual(built.body.files.map((file) => file.fileName), [
    'nira_biton_ds160-confirmation.pdf',
    'nira_biton_ds160-application.pdf',
  ])
  assert.equal(built.body.callbackUrl, 'https://js-visa.vercel.app/api/grok-bot-result')
  assert.equal(typeof built.body.callbackToken, 'string')
  assert.deepEqual(built.body.securityQuestion, {
    select: DS160_SECURITY_QUESTION,
    answer: DS160_SECURITY_ANSWER,
  })
  assert.equal(built.body.securityQuestion.select, 'WHAT WAS YOUR HOME PHONE NUMBER WHEN YOU WERE A CHILD?')
  assert.equal(built.body.securityQuestion.answer, '049824393')
  const packed = JSON.stringify(built.body)
  assert.equal(packed.includes(SECRET), false)
  assert.equal(packed.includes('ds160-autofill-agent-prompt'), false)
})

test('callback token is rejected for another form, an expired run, and a stray file', () => {
  const now = 1_700_000_000_000
  const built = buildGrokWebhookPayload({
    formId: 'form-a',
    reviewText: 'Surname: A',
    firstName: 'Ann',
    lastName: 'Lee',
    callbackUrl: 'https://example.test/api/grok-bot-result',
    secret: SECRET,
    now,
  })
  const token = built.body.callbackToken
  const fileName = built.body.files[0].fileName

  assert.equal(verifyGrokCallbackToken(token, { secret: SECRET, formId: 'form-b', fileName, now }).ok, false)
  assert.equal(
    verifyGrokCallbackToken(token, { secret: SECRET, formId: 'form-a', fileName, now: now + 7 * 60 * 60 * 1000 }).ok,
    false,
  )
  assert.equal(
    verifyGrokCallbackToken(token, { secret: SECRET, formId: 'form-a', fileName: 'notes.txt', now }).ok,
    false,
  )
  assert.equal(verifyGrokCallbackToken(token, { secret: SECRET, formId: 'form-a', fileName, now }).ok, true)
})

test('empty translation is rejected', () => {
  const built = buildGrokWebhookPayload({
    formId: 'form-1',
    reviewText: '   ',
    callbackUrl: 'https://example.test/api/grok-bot-result',
    secret: SECRET,
  })
  assert.equal(built.ok, false)
})
