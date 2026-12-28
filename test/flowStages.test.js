import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeFlowStages } from '../lib/flowConfig.js'
import { describeApplicationFlow, livePipelineStage, paymentAwaitingStart, signupAwaitingStart, signupFailureNote } from '../src/lib/flowStages.js'

function states(record, options) {
  return describeApplicationFlow(record, options).stages.map((stage) => stage.state)
}

test('a settled submission marks every step done and a new round clears those marks', () => {
  assert.deepEqual(
    states({ fillStatus: 'finished_success', pipeline: 'settled', i94Status: 'finished_success' }),
    ['done', 'done', 'done', 'done', 'done', 'disabled', 'disabled'],
  )
  assert.deepEqual(
    states({ fillStatus: 'draft', isComplete: true, pipeline: 'fresh', i94Status: 'finished_success' }),
    ['current', 'done', 'upcoming', 'upcoming', 'upcoming', 'disabled', 'disabled'],
  )
})

test('a settled DS-160 does not mark embassy registration done until signup finishes', () => {
  const config = normalizeFlowStages([
    { id: 'signup', enabled: true, mode: 'manual', retryable: true },
  ])
  const settled = {
    fillStatus: 'finished_success',
    pipeline: 'settled',
    i94Status: 'finished_success',
  }

  const empty = describeApplicationFlow(settled, { config })
  const emptySignup = empty.stages.find((stage) => stage.id === 'signup')
  assert.equal(emptySignup.state, 'current')
  assert.notEqual(emptySignup.state, 'done')
  assert.equal(signupAwaitingStart(settled, config), true)
  assert.deepEqual(
    empty.stages.filter((stage) => stage.id !== 'signup' && stage.id !== 'i94' && stage.id !== 'payment').map((stage) => stage.state),
    ['done', 'done', 'done', 'done'],
  )

  for (const signupStatus of ['querying_request', 'starting_request', 'submitted_for_autofill']) {
    const running = describeApplicationFlow({ ...settled, signupStatus }, { config })
    assert.equal(running.stages.find((stage) => stage.id === 'signup').state, 'current', signupStatus)
    assert.equal(signupAwaitingStart({ ...settled, signupStatus }, config), false)
  }

  const finished = describeApplicationFlow({ ...settled, signupStatus: 'finished_success' }, { config })
  assert.equal(finished.stages.find((stage) => stage.id === 'signup').state, 'done')
  assert.equal(signupAwaitingStart({ ...settled, signupStatus: 'finished_success' }, config), false)

  const sent = describeApplicationFlow({ ...settled, signupStatus: 'sent_to_monday' }, { config })
  assert.equal(sent.stages.find((stage) => stage.id === 'signup').state, 'done')

  const failed = describeApplicationFlow({
    ...settled,
    signupStatus: 'finished_failure',
    signupDetail: 'portal down',
  }, { config })
  assert.equal(failed.stages.find((stage) => stage.id === 'signup').state, 'failed')
  assert.deepEqual(failed.failures, ['הרשמה לשגרירות נכשלה: portal down'])
  assert.equal(failed.signupFailure, 'הרשמה לשגרירות נכשלה: portal down')
})

test('a fresh round still clears earlier marks without painting signup from the pipeline', () => {
  const config = normalizeFlowStages([
    { id: 'signup', enabled: true, mode: 'manual', retryable: true },
  ])
  const fresh = describeApplicationFlow({
    fillStatus: 'draft',
    isComplete: true,
    pipeline: 'fresh',
    i94Status: 'finished_success',
  }, { config })
  assert.equal(fresh.stages.find((stage) => stage.id === 'filling').state, 'current')
  assert.equal(fresh.stages.find((stage) => stage.id === 'i94').state, 'done')
  assert.equal(fresh.stages.find((stage) => stage.id === 'translation').state, 'upcoming')
  assert.equal(fresh.stages.find((stage) => stage.id === 'ds-160').state, 'upcoming')
  assert.equal(fresh.stages.find((stage) => stage.id === 'monday').state, 'upcoming')
  assert.equal(fresh.stages.find((stage) => stage.id === 'signup').state, 'upcoming')

  const leftover = describeApplicationFlow({
    fillStatus: 'draft',
    isComplete: true,
    pipeline: 'fresh',
    i94Status: 'finished_success',
    signupStatus: 'finished_success',
  }, { config })
  assert.equal(leftover.stages.find((stage) => stage.id === 'filling').state, 'current')
  assert.equal(leftover.stages.find((stage) => stage.id === 'translation').state, 'upcoming')
  assert.equal(leftover.stages.find((stage) => stage.id === 'ds-160').state, 'upcoming')
  assert.equal(leftover.stages.find((stage) => stage.id === 'monday').state, 'upcoming')
  assert.equal(leftover.stages.find((stage) => stage.id === 'signup').state, 'done')
})

test('an incomplete draft stays on filling and names the missing fields', () => {
  const flow = describeApplicationFlow({ fillStatus: 'draft', isComplete: false, missingCount: 4 })
  assert.equal(flow.currentId, 'filling')
  assert.deepEqual(states(flow && { fillStatus: 'draft', isComplete: false, missingCount: 4 }), [
    'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'disabled', 'disabled',
  ])
  assert.match(flow.summary, /4/)
  assert.match(flow.nextText, /תרגום/)
})

test('a complete questionnaire is ready for translation', () => {
  const flow = describeApplicationFlow({ isComplete: true, fillStatus: 'draft' })
  assert.equal(flow.currentId, 'translation')
  assert.deepEqual(states({ isComplete: true }), ['done', 'upcoming', 'current', 'upcoming', 'upcoming', 'disabled', 'disabled'])
  assert.equal(flow.summary, 'מוכן לתרגום')
})

test('a stored translation is done and the official filling is next', () => {
  const flow = describeApplicationFlow({ fillStatus: 'draft', isComplete: false }, { hasTranslation: true })
  assert.equal(flow.currentId, 'ds-160')
  assert.deepEqual(states({ fillStatus: 'draft' }, { hasTranslation: true }), [
    'done', 'upcoming', 'done', 'current', 'upcoming', 'disabled', 'disabled',
  ])
  assert.match(flow.summary, /תרגום/)
})

test('official filling keeps its live status until Monday', () => {
  for (const fillStatus of ['submitted_for_autofill', 'querying_request', 'starting_request']) {
    const flow = describeApplicationFlow({ fillStatus, isComplete: true })
    assert.equal(flow.currentId, 'ds-160', fillStatus)
    assert.equal(flow.stages[3].state, 'current')
    assert.equal(flow.stages[4].state, 'upcoming')
    assert.equal(flow.failed, false)
  }
  const checking = describeApplicationFlow({ fillStatus: 'querying_request' })
  assert.equal(checking.summary, 'בודק את הבקשה')
})

test('a failed official filling does not advance to Monday', () => {
  const flow = describeApplicationFlow({
    fillStatus: 'finished_failure',
    fillDetail: 'captcha',
    isComplete: true,
  })
  assert.equal(flow.currentId, 'ds-160')
  assert.equal(flow.failed, true)
  assert.deepEqual(states({ fillStatus: 'finished_failure', fillDetail: 'captcha' }), [
    'done', 'upcoming', 'done', 'failed', 'upcoming', 'disabled', 'disabled',
  ])
  assert.match(flow.summary, /captcha/)
  assert.match(flow.nextText, /שוב/)
  assert.equal(flow.stages.find((stage) => stage.id === 'ds-160').failureDetail, 'captcha')
})

test('a successful CEAC filing is not painted as waiting for Monday', () => {
  const flow = describeApplicationFlow({ fillStatus: 'finished_success' })
  assert.equal(flow.currentId, null)
  assert.deepEqual(states({ fillStatus: 'finished_success' }), ['done', 'upcoming', 'done', 'done', 'upcoming', 'disabled', 'disabled'])
  assert.doesNotMatch(flow.summary, /ממתין/)
  const legacy = describeApplicationFlow({ ds160FilledAt: '2026-01-01T00:00:00.000Z' })
  assert.equal(legacy.currentId, null)
  assert.equal(legacy.stages[4].state, 'upcoming')
})

test('a CEAC filing that already has a Monday card fills the whole bar', () => {
  const flow = describeApplicationFlow({ fillStatus: 'finished_success', mondayItemId: '88421' })
  assert.equal(flow.currentId, null)
  assert.deepEqual(states({ fillStatus: 'finished_success', mondayItemId: '88421' }), [
    'done', 'upcoming', 'done', 'done', 'done', 'disabled', 'disabled',
  ])
  assert.match(flow.summary, /נשלח/)
  const stamped = describeApplicationFlow({
    ds160FilledAt: '2026-01-01T00:00:00.000Z',
    mondaySentAt: '2026-01-02T00:00:00.000Z',
  })
  assert.equal(stamped.stages[4].state, 'done')
})

test('Monday closes every stage', () => {
  const flow = describeApplicationFlow({ fillStatus: 'sent_to_monday', isComplete: true })
  assert.equal(flow.currentId, null)
  assert.deepEqual(states({ fillStatus: 'sent_to_monday' }), ['done', 'upcoming', 'done', 'done', 'done', 'disabled', 'disabled'])
  assert.match(flow.summary, /נשלח/)
  assert.match(flow.nextText, /אין שלב/)
})

test('the translation review focuses the translation stage', () => {
  const flow = describeApplicationFlow({ fillStatus: 'draft', isComplete: true }, { focus: 'translation-review' })
  assert.equal(flow.currentId, 'translation')
  assert.equal(flow.stages[2].state, 'current')
  assert.equal(flow.stages[3].state, 'upcoming')
})

test('a guest only sees the filling stage as theirs', () => {
  const open = describeApplicationFlow({ missingCount: 2 }, { focus: 'guest' })
  assert.equal(open.currentId, 'filling')
  assert.equal(open.stages[1].state, 'upcoming')
  assert.match(open.nextText, /סוכנות/)
  const done = describeApplicationFlow({ missingCount: 0 }, { focus: 'guest' })
  assert.equal(done.currentId, null)
  assert.equal(done.stages[0].state, 'done')
  assert.equal(done.stages[1].state, 'upcoming')
})

test('waiting for translation is not a live stage', () => {
  assert.equal(livePipelineStage({ isComplete: true, fillStatus: 'draft' }), null)
  assert.equal(livePipelineStage({ fillStatus: 'draft' }), null)
})

test('a running translation blinks that stage without taking over another form', () => {
  const flow = describeApplicationFlow({ isComplete: true, fillStatus: 'draft', translationRunning: true })
  assert.equal(flow.stages.find((stage) => stage.id === 'translation').state, 'current')
  assert.equal(livePipelineStage({ isComplete: true, translationRunning: true }), 'translation')
  assert.equal(livePipelineStage({ fillStatus: 'draft' }), null)
})

test('official filling is live only while the bot is running', () => {
  assert.equal(livePipelineStage({ fillStatus: 'submitted_for_autofill' }), 'ds-160')
  assert.equal(livePipelineStage({ fillStatus: 'querying_request' }), 'ds-160')
  assert.equal(livePipelineStage({ fillStatus: 'starting_request' }), 'ds-160')
  assert.equal(livePipelineStage({ fillStatus: 'finished_success' }), null)
  assert.equal(livePipelineStage({ fillStatus: 'finished_failure' }), null)
})

test('US Sign-up stays off until it is switched on', () => {
  const flow = describeApplicationFlow({ fillStatus: 'sent_to_monday', signupStatus: 'finished_success' })
  const signup = flow.stages.find((stage) => stage.id === 'signup')
  assert.equal(signup.id, 'signup')
  assert.equal(signup.label, 'הרשמה לשגרירות')
  assert.equal(signup.state, 'disabled')
  assert.equal(flow.stages.find((stage) => stage.id === 'payment').state, 'disabled')
  assert.equal(flow.stages.filter((stage) => stage.state !== 'disabled').length, 5)
})

test('an enabled embassy sign-up opens once the official filing is done, without waiting for Monday', () => {
  const config = normalizeFlowStages([
    { id: 'signup', enabled: true, mode: 'manual', retryable: true },
  ])
  const early = describeApplicationFlow({ fillStatus: 'starting_request', isComplete: true }, { config })
  assert.equal(early.stages.find((stage) => stage.id === 'signup').state, 'upcoming')
  assert.equal(early.stages.find((stage) => stage.id === 'signup').label, 'הרשמה לשגרירות')
  assert.equal(signupAwaitingStart({ fillStatus: 'starting_request', isComplete: true }, config), false)

  const filed = { fillStatus: 'finished_success' }
  const open = describeApplicationFlow(filed, { config })
  assert.equal(open.stages.find((stage) => stage.id === 'monday').state, 'upcoming')
  assert.equal(open.stages.find((stage) => stage.id === 'signup').state, 'current')
  assert.equal(signupAwaitingStart(filed, config), true)

  const mondayFailed = { fillStatus: 'finished_success', mondayFailed: true, mondayDetail: 'לא נמצא כרטיס' }
  const blocked = describeApplicationFlow(mondayFailed, { config })
  assert.equal(blocked.stages.find((stage) => stage.id === 'monday').state, 'failed')
  assert.equal(blocked.stages.find((stage) => stage.id === 'signup').state, 'current')
  assert.equal(signupAwaitingStart(mondayFailed, config), true)

  const sent = { fillStatus: 'sent_to_monday' }
  assert.equal(describeApplicationFlow(sent, { config }).stages.find((stage) => stage.id === 'signup').state, 'current')
  assert.equal(signupAwaitingStart(sent, config), true)
})

test('a failed translation, Monday upload, or sign-up can be rerun on its own stage', () => {
  const translated = describeApplicationFlow({
    isComplete: true,
    fillStatus: 'draft',
    translationFailed: true,
    translationDetail: 'timeout',
  })
  assert.equal(translated.stages[2].state, 'failed')
  assert.equal(translated.failed, false)
  assert.deepEqual(translated.failures, ['התרגום נכשל: timeout'])

  const monday = describeApplicationFlow({
    fillStatus: 'finished_success',
    mondayFailed: true,
    mondayDetail: 'לא נמצא כרטיס',
  })
  assert.equal(monday.stages[4].state, 'failed')
  assert.equal(monday.failed, false)
  assert.deepEqual(monday.failures, ['Monday נכשל: לא נמצא כרטיס'])

  const signup = describeApplicationFlow({
    fillStatus: 'sent_to_monday',
    signupStatus: 'finished_failure',
    signupDetail: 'portal down',
  })
  assert.equal(signup.stages.find((stage) => stage.id === 'signup').state, 'failed')
  assert.equal(signup.failed, false)
  assert.deepEqual(signup.failures, ['הרשמה לשגרירות נכשלה: portal down'])
  assert.equal(signup.signupFailure, 'הרשמה לשגרירות נכשלה: portal down')
  const running = describeApplicationFlow({ fillStatus: 'sent_to_monday', signupStatus: 'querying_request' })
  assert.equal(running.stages.find((stage) => stage.id === 'signup').state, 'current')
  assert.equal(livePipelineStage({ signupStatus: 'querying_request' }), 'signup')
})

test('an I-94 lookup blinks its own stage and does not fail the DS-160 flow', () => {
  const running = describeApplicationFlow({ fillStatus: 'draft', i94Status: 'querying_request' })
  assert.equal(running.stages[1].id, 'i94')
  assert.equal(running.stages[1].state, 'current')
  assert.equal(running.failed, false)
  assert.equal(livePipelineStage({ i94Status: 'starting_request' }), 'i94')
  assert.equal(livePipelineStage({ fillStatus: 'querying_request', i94Status: 'starting_request' }), 'ds-160')
  const done = describeApplicationFlow({ fillStatus: 'draft', i94Status: 'finished_success' })
  assert.equal(done.stages[1].state, 'done')
  const failed = describeApplicationFlow({ fillStatus: 'draft', i94Status: 'finished_failure', i94Detail: 'captcha' })
  assert.equal(failed.stages[1].state, 'failed')
  assert.equal(failed.failed, false)
  assert.deepEqual(failed.failures, ['I-94 נכשל: captcha'])
  assert.doesNotMatch(failed.summary, /captcha/)
})

test('staff can read an existing-user embassy failure, and the reason leaves with the stage', () => {
  const existing = {
    fillStatus: 'finished_success',
    signupStatus: 'finished_failure',
    signupDetail: 'המשתמש כבר קיים בפורטל',
  }
  assert.equal(signupFailureNote(existing), '')
  const failed = describeApplicationFlow(existing)
  assert.equal(failed.signupFailure, '')
  assert.equal(failed.stages.find((stage) => stage.id === 'signup').state, 'existing')
  assert.equal(failed.stages.find((stage) => stage.id === 'signup').failureNote, 'המשתמש כבר קיים')
  assert.equal(failed.stages.find((stage) => stage.id === 'signup').failureDetail, 'המשתמש כבר קיים בפורטל')
  assert.deepEqual(failed.failures, [])

  assert.equal(signupFailureNote({
    signupStatus: 'finished_failure',
  }), '')
  assert.equal(describeApplicationFlow({
    fillStatus: 'finished_success',
    signupStatus: 'finished_failure',
  }).stages.find((stage) => stage.id === 'signup').state, 'failed')

  assert.equal(signupFailureNote({
    signupStatus: 'starting_request',
    signupDetail: 'המשתמש כבר קיים בפורטל',
  }), '')
  assert.equal(signupFailureNote({
    signupStatus: 'finished_success',
    signupDetail: 'המשתמש כבר קיים בפורטל',
  }), '')
  assert.equal(signupFailureNote({
    signupStatus: 'finished_failure',
    signupDetail: 'password=secret securityQuestions=maiden',
  }), '')
})

test('fee payment stays off, manual, and does not open after signup', () => {
  const disabled = describeApplicationFlow({
    fillStatus: 'finished_success',
    signupStatus: 'finished_success',
  })
  const payment = disabled.stages.find((stage) => stage.id === 'payment')
  assert.equal(payment.label, 'תשלום אגרה')
  assert.equal(payment.state, 'disabled')
  assert.equal(payment.mode, 'manual')
  assert.equal(paymentAwaitingStart({
    fillStatus: 'finished_success',
    signupStatus: 'finished_success',
  }), false)

  const enabled = normalizeFlowStages([
    { id: 'signup', enabled: true, mode: 'manual', retryable: true },
    { id: 'payment', enabled: true, mode: 'manual', retryable: true },
  ])
  const waitingSignup = describeApplicationFlow({ fillStatus: 'finished_success' }, { config: enabled })
  assert.equal(waitingSignup.stages.find((stage) => stage.id === 'signup').state, 'current')
  assert.equal(waitingSignup.stages.find((stage) => stage.id === 'payment').state, 'upcoming')
  assert.equal(paymentAwaitingStart({ fillStatus: 'finished_success' }, enabled), false)

  const ready = { fillStatus: 'finished_success', signupStatus: 'finished_success' }
  const open = describeApplicationFlow(ready, { config: enabled })
  assert.equal(open.stages.find((stage) => stage.id === 'payment').state, 'current')
  assert.equal(paymentAwaitingStart(ready, enabled), true)

  const running = describeApplicationFlow({ ...ready, paymentStatus: 'querying_request' }, { config: enabled })
  assert.equal(running.stages.find((stage) => stage.id === 'payment').state, 'current')
  assert.equal(paymentAwaitingStart({ ...ready, paymentStatus: 'querying_request' }, enabled), false)
  assert.equal(livePipelineStage({ paymentStatus: 'starting_request' }), 'payment')
})
