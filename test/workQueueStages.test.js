import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FLOW_STAGES } from '../lib/flowConfig.js'
import { workStageIssue, workStageOf, workStageTabs, workStageTag } from '../src/lib/workQueueStages.js'

const withSignup = DEFAULT_FLOW_STAGES.map((stage) => (stage.id === 'signup' ? { ...stage, enabled: true } : stage))

const stage = (form, config = withSignup) => workStageOf(form, config).stage

test('incomplete questionnaire waits for the applicant', () => {
  assert.equal(stage({ isComplete: false, missingCount: 4, fillStatus: 'draft' }), 'filling')
})

test('complete questionnaire without translation is ready for translation', () => {
  assert.equal(stage({ isComplete: true, missingCount: 0, fillStatus: 'draft' }), 'translation')
})

test('running translation stays in the translation tab and is marked live', () => {
  const status = workStageOf({ isComplete: true, fillStatus: 'draft', translationRunning: true }, withSignup)
  assert.equal(status.stage, 'translation')
  assert.equal(status.live, true)
})

test('saved translation moves the request to DS-160', () => {
  assert.equal(stage({ isComplete: true, fillStatus: 'draft', hasTranslation: true }), 'ds-160')
})

test('running and failed DS-160 fills stay in the DS-160 tab', () => {
  const live = workStageOf({ isComplete: true, hasTranslation: true, fillStatus: 'starting_request' }, withSignup)
  assert.equal(live.stage, 'ds-160')
  assert.equal(live.live, true)
  const failed = workStageOf({ isComplete: true, hasTranslation: true, fillStatus: 'finished_failure' }, withSignup)
  assert.equal(failed.stage, 'ds-160')
  assert.equal(failed.failed, true)
  assert.equal(workStageTag(failed).tone, 'danger')
})

test('submitted DS-160 is ready for embassy sign-up when that stage is on', () => {
  assert.equal(stage({ isComplete: true, hasTranslation: true, fillStatus: 'finished_success' }), 'signup')
})

test('submitted DS-160 is done when embassy sign-up is off', () => {
  assert.equal(stage({ isComplete: true, hasTranslation: true, fillStatus: 'finished_success' }, DEFAULT_FLOW_STAGES), 'done')
})

test('finished sign-up leaves every work tab', () => {
  assert.equal(stage({
    isComplete: true,
    hasTranslation: true,
    fillStatus: 'finished_success',
    signupStatus: 'finished_success',
  }), 'done')
})

test('an existing-user embassy stop is not shown as a registration failure', () => {
  const form = {
    isComplete: true,
    hasTranslation: true,
    fillStatus: 'finished_success',
    signupStatus: 'finished_failure',
    signupDetail: 'On hold: personal details match a profile that already exists',
  }
  const status = workStageOf(form, withSignup)
  assert.equal(status.stage, 'signup')
  assert.equal(status.failed, false)
  assert.equal(status.existingUser, true)
  assert.equal(workStageTag(status).text, 'המשתמש כבר קיים')
  assert.notEqual(workStageTag(status).tone, 'danger')
  assert.match(workStageIssue(form, status), /already exists/i)

  const other = workStageOf({
    ...form,
    signupDetail: 'portal down',
  }, withSignup)
  assert.equal(other.failed, true)
  assert.equal(workStageTag(other).text, 'ההרשמה נכשלה')
})

test('sign-up tab only shows when the stage is on', () => {
  assert.deepEqual(workStageTabs(DEFAULT_FLOW_STAGES).map((t) => t.id), ['filling', 'translation', 'ds-160'])
  assert.deepEqual(workStageTabs(withSignup).map((t) => t.id), ['filling', 'translation', 'ds-160', 'signup'])
})
