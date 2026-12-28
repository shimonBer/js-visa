import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formStoreMode,
  formStoreReady,
  isFormObjectKey,
  putFormObject,
  shouldCopyFormObject,
} from '../lib/formObjectStore.js'

test('form keys stay under the forms prefixes', () => {
  assert.equal(isFormObjectKey('forms/a_b.json'), true)
  assert.equal(isFormObjectKey('forms-meta/status.json'), true)
  assert.equal(isFormObjectKey('forms-meta/monday-items/123.json'), true)
  assert.equal(isFormObjectKey('auth/users.json'), false)
  assert.equal(isFormObjectKey('forms/../auth/users.json'), false)
  assert.equal(isFormObjectKey('forms'), false)
})

test('copy skips an S3 object that is newer or the same age', () => {
  const older = '2026-01-01T00:00:00.000Z'
  const newer = '2026-06-01T00:00:00.000Z'
  assert.equal(shouldCopyFormObject({ blobUploadedAt: older, s3LastModified: newer }), false)
  assert.equal(shouldCopyFormObject({ blobUploadedAt: newer, s3LastModified: older }), true)
  assert.equal(shouldCopyFormObject({ blobUploadedAt: newer, s3LastModified: newer }), false)
  assert.equal(shouldCopyFormObject({ blobUploadedAt: newer, s3LastModified: null }), true)
  assert.equal(shouldCopyFormObject({ blobUploadedAt: null, s3LastModified: newer }), false)
})

test('FORM_STORE defaults to blob', () => {
  const prev = process.env.FORM_STORE
  delete process.env.FORM_STORE
  assert.equal(formStoreMode(), 'blob')
  process.env.FORM_STORE = 's3'
  assert.equal(formStoreMode(), 's3')
  process.env.FORM_STORE = 'Blob'
  assert.equal(formStoreMode(), 'blob')
  process.env.FORM_STORE = 'memory'
  assert.equal(formStoreMode(), 'memory')
  assert.equal(formStoreReady(), true)
  if (prev === undefined) delete process.env.FORM_STORE
  else process.env.FORM_STORE = prev
})

test('put rejects keys outside the form prefixes', async () => {
  await assert.rejects(() => putFormObject('auth/users.json', '{}'), /Invalid form object key/)
})
