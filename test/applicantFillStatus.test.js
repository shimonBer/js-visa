import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fillStatusOnSave,
  nextFillStatus,
  normalizeFillStatus,
  resolveShownFillStatus,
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

test('legacy CEAC stamp displays as a successful finish until a newer status is stored', () => {
  assert.equal(resolveShownFillStatus({ ds160FilledAt: '2026-01-01T00:00:00.000Z' }), 'finished_success')
  assert.equal(resolveShownFillStatus({}), 'draft')
  assert.equal(
    resolveShownFillStatus({ ds160FilledAt: '2026-01-01T00:00:00.000Z', fillStatus: 'sent_to_monday' }),
    'sent_to_monday',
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
