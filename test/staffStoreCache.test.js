import assert from 'node:assert/strict'
import test from 'node:test'

import { blobStaffStore, emptyState, STAFF_STORE_PATH } from '../lib/staffStore.js'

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
        blob: { etag: 'etag-1' },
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

test('staff blob read returns empty state when the blob is missing', async () => {
  const missingResults = [
    null,
    { statusCode: 404, stream: null },
  ]
  for (const result of missingResults) {
    const store = blobStaffStore('test-token', {
      async get() {
        return result
      },
      async put() {
        throw new Error('read should not write')
      },
    })
    const state = await store.read()
    assert.deepEqual(state, emptyState())
  }

  const notFound = new Error('The requested blob does not exist')
  notFound.name = 'BlobNotFoundError'
  notFound.statusCode = 404
  const throwingStore = blobStaffStore('test-token', {
    async get() {
      throw notFound
    },
    async put() {
      throw new Error('read should not write')
    },
  })
  assert.deepEqual(await throwingStore.read(), emptyState())
})

test('staff blob read throws on transient errors instead of returning empty state', async () => {
  const store = blobStaffStore('test-token', {
    async get() {
      throw new Error('network down')
    },
    async put() {
      throw new Error('read should not write')
    },
  })
  await assert.rejects(() => store.read(), /network down/)
})

test('staff blob write matches the etag from the read and reports a conflict', async () => {
  const puts = []
  const store = blobStaffStore('test-token', {
    async get() {
      return {
        statusCode: 200,
        stream: jsonStream({ schemaVersion: 2, users: [], sessions: [] }),
        blob: { etag: 'etag-1' },
      }
    },
    async put(pathname, body, options) {
      puts.push({ pathname, body, options })
      const error = new Error('precondition failed')
      error.statusCode = 412
      error.name = 'BlobPreconditionFailedError'
      throw error
    },
  })
  const state = await store.read()
  await assert.rejects(() => store.write(state), (error) => error.code === 'STAFF_CONFLICT')
  assert.equal(puts[0].options.ifMatch, 'etag-1')
  assert.equal(puts[0].options.allowOverwrite, true)
})

test('a real Blob ETag mismatch is a staff conflict, not a server error', async () => {
  const store = blobStaffStore('test-token', {
    async get() {
      return {
        statusCode: 200,
        stream: jsonStream({ schemaVersion: 2, users: [], sessions: [] }),
        blob: { etag: 'etag-1' },
      }
    },
    async put() {
      throw new Error('Vercel Blob: Precondition failed: ETag mismatch.')
    },
  })
  const state = await store.read()
  await assert.rejects(() => store.write(state), (error) => error.code === 'STAFF_CONFLICT')
})
