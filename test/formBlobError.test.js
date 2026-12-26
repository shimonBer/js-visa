import assert from 'node:assert/strict'
import test from 'node:test'

import { apiFailureMessage, listFormBlobsFromApi } from '../src/lib/formBlob.js'

test('API JSON error bodies surface the Hebrew error text', () => {
  assert.equal(apiFailureMessage('{"error":"החיבור בוטל"}', 'List failed (401)'), 'החיבור בוטל')
})

test('non-JSON API failures keep the response text', () => {
  assert.equal(apiFailureMessage('upstream timeout', 'List failed (502)'), 'upstream timeout')
})

test('listFormBlobsFromApi throws the Hebrew error instead of raw JSON', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    async text() {
      return '{"error":"החיבור בוטל"}'
    },
  })
  try {
    await assert.rejects(() => listFormBlobsFromApi(), { message: 'החיבור בוטל' })
  } finally {
    globalThis.fetch = originalFetch
  }
})
