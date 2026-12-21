import assert from 'node:assert/strict'
import test from 'node:test'

import { mergeGuestPayload } from '../lib/guestFormSave.js'
import {
  formatClock,
  hasUnsubmittedExecution,
  questionnaireEditAction,
  saveStatusLabel,
  snapshotChangeKind,
} from '../lib/saveSubmitStatus.js'

const at = new Date(2026, 11, 21, 14, 5, 0)

test('a new form is not pending until something changes', () => {
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'a',
    baselineSnapshot: 'a',
    currentSnapshot: 'a',
  }), false)
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'a',
    baselineSnapshot: 'a',
    currentSnapshot: 'b',
  }), true)
})

test('opening a stored or already-submitted form does not mark it unsent', () => {
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'draft',
    baselineSnapshot: 'draft',
    currentSnapshot: 'draft',
    edited: false,
  }), false)
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'hydrated',
    baselineSnapshot: 'hydrated',
    submittedSnapshot: 'stored-before-hydration',
    currentSnapshot: 'hydrated',
    edited: false,
  }), false)
  assert.equal(snapshotChangeKind({
    baseline: 'stored',
    current: 'hydrated',
    edited: false,
  }), 'automatic')
})

test('the unsent banner and leave prompt wait for a real edit', () => {
  assert.equal(questionnaireEditAction('input', 'input'), 'edited')
  assert.equal(questionnaireEditAction('change', 'select'), 'edited')
  assert.equal(questionnaireEditAction('drop', ''), 'edited')
  assert.equal(questionnaireEditAction('pointerdown', 'button'), 'gesture')
  assert.equal(questionnaireEditAction('pointerdown', 'option'), 'gesture')
  assert.equal(questionnaireEditAction('pointerdown', 'input'), 'ignore')
  assert.equal(snapshotChangeKind({
    baseline: 'opened',
    current: 'opened',
    edited: false,
    gestureAt: 1000,
    now: 1200,
  }), 'same')
  assert.equal(snapshotChangeKind({
    baseline: 'opened',
    current: 'row-added',
    edited: false,
    gestureAt: 1000,
    now: 1200,
  }), 'user')
  assert.equal(snapshotChangeKind({
    baseline: 'opened',
    current: 'hydrated',
    edited: false,
    gestureAt: 1000,
    now: 5000,
  }), 'automatic')
  assert.equal(hasUnsubmittedExecution({
    baselineSnapshot: 'opened',
    currentSnapshot: 'row-added',
    edited: true,
  }), true)
  assert.equal(hasUnsubmittedExecution({
    baselineSnapshot: 'opened',
    submittedSnapshot: 'opened',
    currentSnapshot: 'opened',
    edited: true,
  }), false)
})

test('edits after a submission are pending until they are sent again', () => {
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'sent',
    baselineSnapshot: 'sent',
    submittedSnapshot: 'sent',
    currentSnapshot: 'sent',
    edited: true,
  }), false)
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'sent',
    baselineSnapshot: 'sent',
    submittedSnapshot: 'sent',
    currentSnapshot: 'edited',
    edited: true,
  }), true)
})

test('the status line distinguishes saving, saved, and submitted', () => {
  assert.equal(formatClock(at), '14:05')
  assert.equal(saveStatusLabel({ phase: 'saving' }), 'שומר...')
  assert.match(saveStatusLabel({
    phase: 'saved',
    savedAt: at,
    pendingSubmit: true,
  }), /נשמר אוטומטית \(.*14:05.*\) • טרם נשלח לביצוע/)
  assert.match(saveStatusLabel({
    phase: 'saved',
    submittedAt: at,
    pendingSubmit: false,
  }), /✓ נשלח לביצוע \(.*14:05.*\)/)
  assert.equal(saveStatusLabel({ phase: 'idle' }), '')
})

test('a guest save keeps the execution handoff', () => {
  const merged = mergeGuestPayload(
    { formId: 'form-1', data: { firstName: 'דנה' }, execution: { submittedAt: 'old', snapshot: 'a' } },
    { formId: 'form-1', data: { firstName: 'דנה', lastName: 'כהן' }, execution: { submittedAt: 'new', snapshot: 'b' } },
  )
  assert.equal(merged.execution.submittedAt, 'new')
  assert.equal(merged.execution.snapshot, 'b')
  assert.equal(merged.data.lastName, 'כהן')
})
