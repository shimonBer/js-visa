import assert from 'node:assert/strict'
import test from 'node:test'

import authBackfill from '../api/cron/auth-backfill.js'
import authCompare from '../api/cron/auth-compare.js'
import { isAuthFromDbOn, setAuthFromDbReaderForTests } from '../lib/authDb.js'

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this },
    json(payload) { this.body = payload; return this },
  }
}

test('auth backfill and compare reject guests', async () => {
  const backfill = mockRes()
  await authBackfill({ method: 'POST', headers: {}, url: '/api/cron/auth-backfill' }, backfill)
  assert.equal(backfill.statusCode, 401)
  const compare = mockRes()
  await authCompare({ method: 'GET', headers: {}, url: '/api/cron/auth-compare' }, compare)
  assert.equal(compare.statusCode, 401)
})

test('authFromDb stays off when the Edge Config key is missing', async () => {
  const previous = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  setAuthFromDbReaderForTests(async () => false)
  try {
    assert.equal(await isAuthFromDbOn(), false)
  } finally {
    setAuthFromDbReaderForTests(null)
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
  }
})
