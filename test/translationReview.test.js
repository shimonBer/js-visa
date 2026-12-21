import assert from 'node:assert/strict'
import test from 'node:test'

import { reviewDialogVisible, translationReviewShouldOpen } from '../src/lib/ds160TranslateClient.js'

test('opening or switching to a form does not open the translation review', () => {
  const statuses = [
    null,
    { status: 'none' },
    { status: 'queued' },
    { status: 'processing' },
    { status: 'valid', pdfStatus: 'pending', reviewText: 'Hello' },
    { status: 'valid', pdfStatus: 'done', mondayUpload: 'pending' },
    { status: 'invalid', issues: [{ field: 'passportId' }] },
    { status: 'error', detail: 'timeout' },
  ]
  for (const status of statuses) {
    assert.equal(translationReviewShouldOpen(status), false, JSON.stringify(status))
    assert.equal(reviewDialogVisible({
      open: false,
      reveal: translationReviewShouldOpen(status),
    }), false)
  }
})

test('a review stays closed across polls until the user opens it, and a switch closes it', () => {
  assert.equal(reviewDialogVisible({ open: false, reveal: false }), false)
  assert.equal(reviewDialogVisible({ open: true, reveal: false }), true)
  assert.equal(reviewDialogVisible({ open: true, dismissed: true, reveal: true }), false)
  assert.equal(reviewDialogVisible({ open: false, reveal: true }), true)
})
