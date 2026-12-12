import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildGrokFillPackage,
  buildGrokI94Package,
  normalizeI94History,
  verifyGrokI94PayloadToken,
  verifyGrokI94ResultToken,
  verifyGrokI94StatusToken,
  verifyGrokPayloadToken,
  verifyGrokStatusToken,
} from '../lib/grokBotFill.js'

const SECRET = 'webhook-key-not-in-the-body'
const NOW = 1_700_000_000_000

test('I-94 webhook post is a task pointer and the stored document keeps the applicant', () => {
  const built = buildGrokI94Package({
    formId: 'form-1',
    firstName: 'Nira',
    lastName: 'Biton',
    birthDate: '1990-01-02',
    passportNumber: '12345678',
    country: 'Israel',
    publicOrigin: 'https://js-visa.vercel.app/',
    secret: SECRET,
    now: NOW,
  })
  assert.equal(built.ok, true)
  assert.deepEqual(Object.keys(built.post).sort(), [
    'applicantName',
    'formId',
    'payloadToken',
    'payloadUrl',
    'statusUpdate',
    'task',
  ])
  assert.equal(built.post.task, 'i94')
  assert.equal(built.post.formId, 'form-1')
  assert.equal(built.post.applicantName, 'Nira Biton')
  assert.equal(built.post.payloadUrl, 'https://js-visa.vercel.app/api/upload?grok=i94-payload&formId=form-1')
  assert.equal(built.post.statusUpdate.url, 'https://js-visa.vercel.app/api/upload?grok=i94-status')
  assert.equal(Object.hasOwn(built.post, 'signupStatusUpdate'), false)
  assert.equal(JSON.stringify(built.post).includes(SECRET), false)
  assert.equal(JSON.stringify(built.post).includes('12345678'), false)

  assert.equal(built.stored.task, 'i94')
  assert.deepEqual(built.stored.applicant, {
    firstName: 'Nira',
    lastName: 'Biton',
    birthDate: '1990-01-02',
    passportNumber: '12345678',
    country: 'Israel',
  })
  assert.equal(built.stored.callbackUrl, 'https://js-visa.vercel.app/api/upload?grok=i94-result')
  assert.equal(verifyGrokI94PayloadToken(built.post.payloadToken, { secret: SECRET, formId: 'form-1', now: NOW }).ok, true)
  assert.equal(verifyGrokI94StatusToken(built.post.statusUpdate.token, { secret: SECRET, formId: 'form-1', now: NOW }).ok, true)
  assert.equal(verifyGrokI94ResultToken(built.stored.callbackToken, { secret: SECRET, formId: 'form-1', now: NOW }).ok, true)
})

test('I-94 tokens are not DS-160 tokens', () => {
  const i94 = buildGrokI94Package({
    formId: 'form-1',
    firstName: 'Nira',
    lastName: 'Biton',
    birthDate: '01/02/1990',
    passportNumber: '12345678',
    country: 'Israel',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: NOW,
  })
  const ds160 = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: 'Surname: BITON',
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: SECRET,
    now: NOW,
  })
  assert.equal(i94.stored.applicant.birthDate, '1990-01-02')
  assert.equal(verifyGrokStatusToken(i94.post.statusUpdate.token, { secret: SECRET, formId: 'form-1', now: NOW }).ok, false)
  assert.equal(verifyGrokI94StatusToken(ds160.post.statusUpdate.token, { secret: SECRET, formId: 'form-1', now: NOW }).ok, false)
  assert.equal(verifyGrokPayloadToken(i94.post.payloadToken, { secret: SECRET, formId: 'form-1', now: NOW }).ok, false)
  assert.equal(verifyGrokI94ResultToken(i94.post.statusUpdate.token, { secret: SECRET, formId: 'form-1', now: NOW }).ok, false)
})

test('I-94 history keeps dated rows and treats an empty result as no visits', () => {
  const filled = normalizeI94History({
    success: true,
    history: [
      { date: '01/02/2020', type: 'Arrival', location: 'JFK' },
      { date: '', type: 'Departure', location: 'skip' },
    ],
  }, 'form-1')
  assert.equal(filled.success, true)
  assert.deepEqual(filled.history, [{ date: '01/02/2020', type: 'Arrival', location: 'JFK' }])
  const empty = normalizeI94History({ success: false, history: [] }, 'form-1')
  assert.equal(empty.success, false)
  assert.deepEqual(empty.history, [])
})
