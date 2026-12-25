import assert from 'node:assert/strict'
import test from 'node:test'

import {
  effectiveDs160FilledAt,
  fillStatusOnSave,
  nextFillStatus,
  nextSignupStatus,
  normalizeFillStatus,
  resolveShownFillStatus,
  paymentStatusFields,
  signupStatusFields,
} from '../lib/applicantFillStatus.js'

test('status names and aliases normalize', () => {
  assert.equal(normalizeFillStatus('querying a request'), 'querying_request')
  assert.equal(normalizeFillStatus('starting a request'), 'starting_request')
  assert.equal(normalizeFillStatus('started auto filling'), 'starting_request')
  assert.equal(normalizeFillStatus('finished'), 'finished_success')
  assert.equal(normalizeFillStatus('failure'), 'finished_failure')
  assert.equal(normalizeFillStatus('sent to monday'), 'sent_to_monday')
  assert.equal(normalizeFillStatus('nope'), '')
})

test('status only moves forward, except a failure and a re-run', () => {
  assert.deepEqual(nextFillStatus('draft', 'submitted_for_autofill'), {
    ok: true,
    status: 'submitted_for_autofill',
    unchanged: false,
  })
  assert.deepEqual(nextFillStatus('starting_request', 'submitted_for_autofill'), {
    ok: true,
    status: 'starting_request',
    unchanged: true,
  })
  assert.deepEqual(nextFillStatus('starting_request', 'finished_failure'), {
    ok: true,
    status: 'finished_failure',
    unchanged: false,
  })
  assert.deepEqual(nextFillStatus('finished_success', 'finished_failure'), {
    ok: true,
    status: 'finished_success',
    unchanged: true,
  })
  assert.deepEqual(nextFillStatus('finished_failure', 'submitted_for_autofill', { restart: true }), {
    ok: true,
    status: 'submitted_for_autofill',
    unchanged: false,
  })
  assert.equal(nextFillStatus('draft', 'banana').ok, false)
})

test('visa-account signup can leave finished_failure for a later run', () => {
  assert.deepEqual(nextSignupStatus('finished_failure', 'starting_request'), {
    ok: true,
    status: 'starting_request',
    unchanged: false,
  })
  assert.deepEqual(nextSignupStatus('finished_failure', 'querying_request'), {
    ok: true,
    status: 'querying_request',
    unchanged: false,
  })
  assert.deepEqual(nextSignupStatus('finished_failure', 'finished_success'), {
    ok: true,
    status: 'finished_success',
    unchanged: false,
  })
  assert.deepEqual(nextFillStatus('finished_failure', 'starting_request'), {
    ok: true,
    status: 'finished_failure',
    unchanged: true,
  })
})

test('legacy CEAC stamp displays as a successful finish until a newer status is stored', () => {
  assert.equal(resolveShownFillStatus({ ds160FilledAt: '2026-01-01T00:00:00.000Z' }), 'finished_success')
  assert.equal(resolveShownFillStatus({}), 'draft')
  assert.equal(
    resolveShownFillStatus({ ds160FilledAt: '2026-01-01T00:00:00.000Z', fillStatus: 'sent_to_monday' }),
    'sent_to_monday',
  )
})

test('sign-up status is stored apart from the DS-160 status', () => {
  assert.deepEqual(signupStatusFields({ fillStatus: 'starting_request', signupStatus: 'finished_failure', signupDetail: 'portal down', signupStatusAt: 't' }), {
    signupStatus: 'finished_failure',
    signupStatusAt: 't',
    signupDetail: 'portal down',
    visaAccountUsername: '',
  })
  assert.equal(signupStatusFields({ signupStatus: 'draft' }).signupStatus, '')
  assert.equal(signupStatusFields({ signupStatus: 'finished_success', signupDetail: 'ignore' }).signupDetail, '')
})

test('payment status is stored apart from the DS-160 and sign-up status', () => {
  assert.deepEqual(paymentStatusFields({
    fillStatus: 'starting_request',
    paymentStatus: 'finished_failure',
    paymentDetail: 'card declined',
    paymentStatusAt: 't',
  }), {
    paymentStatus: 'finished_failure',
    paymentStatusAt: 't',
    paymentDetail: 'card declined',
  })
  assert.equal(paymentStatusFields({ paymentStatus: 'draft' }).paymentStatus, '')
  assert.equal(paymentStatusFields({ paymentStatus: 'finished_success', paymentDetail: 'ignore' }).paymentDetail, '')
})

test('a new submission ignores a DS-160 stamp from the previous round', () => {
  const previous = '2026-01-01T00:00:00.000Z'
  const opened = '2026-06-01T00:00:00.000Z'
  assert.equal(effectiveDs160FilledAt({ ds160FilledAt: previous, roundStartedAt: opened }), '')
  assert.equal(effectiveDs160FilledAt({ ds160FilledAt: '2026-07-01T00:00:00.000Z', roundStartedAt: opened }), '2026-07-01T00:00:00.000Z')
  assert.equal(resolveShownFillStatus({ ds160FilledAt: previous, roundStartedAt: opened }), 'draft')
  assert.equal(
    resolveShownFillStatus({ fillStatus: 'draft', ds160FilledAt: previous, roundStartedAt: opened }),
    'draft',
  )
})

test('saving a form does not wipe a later status', () => {
  assert.equal(fillStatusOnSave({}).fillStatus, 'draft')
  assert.equal(
    fillStatusOnSave({ fillStatus: 'starting_request', fillStatusAt: 't' }).fillStatus,
    'starting_request',
  )
  assert.equal(
    fillStatusOnSave({ fillStatus: 'finished_failure', fillDetail: 'captcha' }).fillDetail,
    'captcha',
  )
})
