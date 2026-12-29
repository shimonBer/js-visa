import assert from 'node:assert/strict'
import test from 'node:test'

import { fillStatusFromIndexRow } from '../lib/shadowWrite.js'

test('fill status comes from the status index, including a CEAC stamp with no explicit status', () => {
  assert.equal(fillStatusFromIndexRow(null), 'draft')
  assert.equal(fillStatusFromIndexRow({}), 'draft')
  assert.equal(fillStatusFromIndexRow({ fillStatus: 'submitted_for_autofill' }), 'submitted_for_autofill')
  assert.equal(fillStatusFromIndexRow({ ds160FilledAt: '2026-07-01T00:00:00.000Z' }), 'finished_success')
  assert.equal(fillStatusFromIndexRow({
    fillStatus: 'draft',
    ds160FilledAt: '2026-06-01T00:00:00.000Z',
    roundStartedAt: '2026-07-01T00:00:00.000Z',
  }), 'draft')
})
