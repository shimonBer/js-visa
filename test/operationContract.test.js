import assert from 'node:assert/strict'
import test from 'node:test'

import {
  guardOperationStatus,
  setRejectStaleReaderForTests,
  withOperationFields,
} from '../lib/operationContract.js'
import { resetShadowDbForTests, setShadowDbQueryForTests } from '../lib/shadowDb.js'

test('operation fields are additive', () => {
  const post = withOperationFields({ formId: 'form-1', task: 'i94' }, {
    operationId: '11111111-1111-4111-8111-111111111111',
    attempt: 2,
  })
  assert.equal(post.formId, 'form-1')
  assert.equal(post.task, 'i94')
  assert.equal(post.attempt, 2)
})

test('a status without operationId is not treated as stale', async () => {
  const blocked = await guardOperationStatus({
    formId: 'form-1',
    kind: 'ds160',
    status: 'querying_request',
  })
  assert.equal(blocked, null)
})

test('rejectStaleStatus off logs and still allows a stale status', async () => {
  resetShadowDbForTests()
  setRejectStaleReaderForTests(async () => false)
  setShadowDbQueryForTests(async (query) => {
    if (query.includes('FROM operations WHERE operation_id')) {
      return [{ operation_id: '11111111-1111-4111-8111-111111111111', form_id: 'form-1', kind: 'ds160', status: 'finished_success' }]
    }
    if (query.includes('ORDER BY enqueued_at DESC')) {
      return [{ operation_id: '22222222-2222-4222-8222-222222222222' }]
    }
    return []
  })
  try {
    const blocked = await guardOperationStatus({
      operationId: '11111111-1111-4111-8111-111111111111',
      formId: 'form-1',
      kind: 'ds160',
      status: 'querying_request',
    })
    assert.equal(blocked, null)
  } finally {
    setRejectStaleReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowDbForTests()
  }
})

test('rejectStaleStatus on returns 409 for a stale status', async () => {
  resetShadowDbForTests()
  setRejectStaleReaderForTests(async () => true)
  setShadowDbQueryForTests(async (query) => {
    if (query.includes('FROM operations WHERE operation_id')) {
      return [{ operation_id: '11111111-1111-4111-8111-111111111111', form_id: 'form-1', kind: 'i94', status: 'starting_request' }]
    }
    if (query.includes('ORDER BY enqueued_at DESC')) {
      return [{ operation_id: '11111111-1111-4111-8111-111111111111' }]
    }
    return []
  })
  try {
    const blocked = await guardOperationStatus({
      operationId: '11111111-1111-4111-8111-111111111111',
      formId: 'form-1',
      kind: 'i94',
      status: 'querying_request',
    })
    assert.equal(blocked.status, 409)
    assert.equal(blocked.body.error, 'stale_status')
  } finally {
    setRejectStaleReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowDbForTests()
  }
})
