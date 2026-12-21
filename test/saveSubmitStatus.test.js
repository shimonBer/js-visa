import assert from 'node:assert/strict'
import test from 'node:test'

import { mergeGuestPayload } from '../lib/guestFormSave.js'
import {
  formatClock,
  hasUnsubmittedExecution,
  saveStatusLabel,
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

test('an opened draft that was never sent stays pending', () => {
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'draft',
    baselineSnapshot: 'draft',
    currentSnapshot: 'draft',
    hasStoredDraft: true,
  }), true)
})

test('edits after a submission are pending until they are sent again', () => {
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'sent',
    baselineSnapshot: 'sent',
    submittedSnapshot: 'sent',
    currentSnapshot: 'sent',
    hasStoredDraft: true,
  }), false)
  assert.equal(hasUnsubmittedExecution({
    savedSnapshot: 'sent',
    baselineSnapshot: 'sent',
    submittedSnapshot: 'sent',
    currentSnapshot: 'edited',
    hasStoredDraft: true,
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
