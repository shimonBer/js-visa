import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildGrokFillPackage,
  DS160_SECURITY_ANSWER,
  DS160_SECURITY_QUESTION,
  grokSignupWebhookPost,
  verifyGrokCallbackToken,
  verifyGrokPayloadToken,
  verifyGrokSignupStatusToken,
  verifyGrokStatusToken,
} from '../lib/grokBotFill.js'

const SECRET = 'webhook-key-not-in-the-body'
const REVIEW = 'Surname: BITON\nGiven Name: Nira\nUNIQUE_REVIEW_MARKER'

test('webhook post is a pointer and the stored document keeps the review', () => {
  const built = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: REVIEW,
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(built.ok, true)
  assert.deepEqual(Object.keys(built.post).sort(), [
    'applicantName',
    'formId',
    'mondayItemId',
    'mondayItemUrl',
    'payloadToken',
    'payloadUrl',
    'signupStatusUpdate',
    'statusUpdate',
  ])
  assert.equal(built.post.mondayItemId, '')
  assert.equal(built.post.mondayItemUrl, '')
  assert.equal(built.stored.mondayItemId, '')
  assert.equal(built.stored.mondayItemUrl, '')
  assert.equal(built.post.formId, 'form-1')
  assert.equal(built.post.applicantName, 'Nira Biton')
  assert.equal(built.post.payloadUrl, 'https://js-visa.vercel.app/api/upload?grok=payload&formId=form-1')
  assert.deepEqual(Object.keys(built.post.statusUpdate).sort(), ['token', 'url'])
  assert.equal(built.post.statusUpdate.url, 'https://js-visa.vercel.app/api/upload?grok=status')
  assert.equal(built.post.signupStatusUpdate.url, 'https://js-visa.vercel.app/api/upload?grok=signup-status')
  assert.equal(verifyGrokStatusToken(built.post.statusUpdate.token, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, true)
  assert.equal(verifyGrokSignupStatusToken(built.post.signupStatusUpdate.token, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, true)
  assert.equal(verifyGrokSignupStatusToken(built.post.statusUpdate.token, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, false)
  assert.equal(verifyGrokStatusToken(built.post.signupStatusUpdate.token, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, false)
  assert.equal(JSON.stringify(built.post).includes('UNIQUE_REVIEW_MARKER'), false)
  assert.equal(JSON.stringify(built.post).includes(DS160_SECURITY_ANSWER), false)
  assert.equal(JSON.stringify(built.post).includes(SECRET), false)
  const signupPost = grokSignupWebhookPost(built.post)
  assert.equal(signupPost.task, 'signup')
  assert.equal(Object.hasOwn(signupPost, 'statusUpdate'), false)
  assert.equal(signupPost.signupStatusUpdate.url, built.post.signupStatusUpdate.url)

  assert.match(built.stored.reviewText, /^# DS160_FORM_ID=form-1/)
  assert.equal(built.stored.reviewText.includes('UNIQUE_REVIEW_MARKER'), true)
  assert.deepEqual(built.stored.files, [
    'nira_biton_ds160-confirmation.pdf',
    'nira_biton_ds160-application.pdf',
  ])
  assert.equal(built.stored.callbackUrl, 'https://js-visa.vercel.app/api/upload?grok=result')
  assert.equal(built.stored.statusUpdate.url, 'https://js-visa.vercel.app/api/upload?grok=status')
  assert.equal(built.stored.statusUpdate.method, 'POST')
  assert.deepEqual(built.stored.statusUpdate.statuses, [
    'querying_request',
    'starting_request',
    'finished_success',
    'finished_failure',
  ])
  assert.match(built.stored.statusUpdate.instruction, /querying_request/)
  assert.match(built.stored.statusUpdate.instruction, /starting_request/)
  assert.match(built.stored.statusUpdate.instruction, /finished_success/)
  assert.match(built.stored.statusUpdate.instruction, /finished_failure/)
  assert.equal(verifyGrokStatusToken(built.stored.statusUpdate.token, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, true)
  assert.equal(verifyGrokStatusToken(built.post.payloadToken, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, false)
  assert.deepEqual(built.stored.securityQuestion, {
    select: DS160_SECURITY_QUESTION,
    answer: DS160_SECURITY_ANSWER,
  })
  assert.equal(verifyGrokPayloadToken(built.post.payloadToken, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, true)
})

test('payload and callback tokens are not interchangeable', () => {
  const now = 1_700_000_000_000
  const built = buildGrokFillPackage({
    formId: 'form-a',
    reviewText: 'Surname: A',
    firstName: 'Ann',
    lastName: 'Lee',
    publicOrigin: 'https://example.test',
    secret: SECRET,
    now,
  })
  const fileName = built.stored.files[0]
  assert.equal(verifyGrokPayloadToken(built.post.payloadToken, { secret: SECRET, formId: 'form-b', now }).ok, false)
  assert.equal(
    verifyGrokPayloadToken(built.post.payloadToken, { secret: SECRET, formId: 'form-a', now: now + 7 * 60 * 60 * 1000 }).ok,
    false,
  )
  assert.equal(
    verifyGrokCallbackToken(built.post.payloadToken, { secret: SECRET, formId: 'form-a', fileName, now }).ok,
    false,
  )
  assert.equal(verifyGrokCallbackToken(built.stored.callbackToken, { secret: SECRET, formId: 'form-b', fileName, now }).ok, false)
  assert.equal(
    verifyGrokCallbackToken(built.stored.callbackToken, { secret: SECRET, formId: 'form-a', fileName, now: now + 7 * 60 * 60 * 1000 }).ok,
    false,
  )
  assert.equal(
    verifyGrokCallbackToken(built.stored.callbackToken, { secret: SECRET, formId: 'form-a', fileName: 'notes.txt', now }).ok,
    false,
  )
  assert.equal(verifyGrokCallbackToken(built.stored.callbackToken, { secret: SECRET, formId: 'form-a', fileName, now }).ok, true)
  assert.equal(verifyGrokPayloadToken(built.stored.callbackToken, { secret: SECRET, formId: 'form-a', now }).ok, false)
})

test('payload and webhook carry the portal Monday card', () => {
  const built = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: REVIEW,
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: 1_700_000_000_000,
    mondayItemId: 'stale-id',
    mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/555001',
  })
  assert.equal(built.ok, true)
  assert.equal(built.post.mondayItemId, '555001')
  assert.equal(built.post.mondayItemUrl, 'https://jvisa-team.monday.com/boards/9/pulses/555001')
  assert.equal(built.stored.mondayItemId, '555001')
  assert.equal(built.stored.mondayItemUrl, built.post.mondayItemUrl)
  const signupPost = grokSignupWebhookPost(built.post)
  assert.equal(signupPost.mondayItemId, '555001')
  assert.equal(signupPost.mondayItemUrl, built.post.mondayItemUrl)
})

test('empty translation is rejected', () => {
  const built = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: '   ',
    publicOrigin: 'https://example.test',
    secret: SECRET,
  })
  assert.equal(built.ok, false)
})
