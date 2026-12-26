import assert from 'node:assert/strict'
import test from 'node:test'

import { blobStaffStore, STAFF_STORE_PATH } from '../lib/staffStore.js'

function jsonStream(value) {
  return new Response(JSON.stringify(value)).body
}

test('staff blob reads bypass the CDN cache so a just-written session is visible', async () => {
  const calls = []
  const store = blobStaffStore('test-token', {
    async get(pathname, options) {
      calls.push({ pathname, options })
      return {
        statusCode: 200,
        stream: jsonStream({
          schemaVersion: 2,
          users: [{ id: 'usr_1', status: 'active' }],
          sessions: [{ id: 'ses_1', userId: 'usr_1' }],
        }),
      }
    },
    async put() {
      throw new Error('read should not write')
    },
  })

  const state = await store.read()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].pathname, STAFF_STORE_PATH)
  assert.equal(calls[0].options.access, 'private')
  assert.equal(calls[0].options.token, 'test-token')
  assert.equal(calls[0].options.useCache, false)
  assert.equal(state.sessions[0].id, 'ses_1')
})
