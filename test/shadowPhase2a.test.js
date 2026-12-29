import assert from 'node:assert/strict'
import test from 'node:test'

import backfillHandler from '../api/cron/backfill.js'
import { shadowFormGraph, shadowSubmissionCycle } from '../lib/shadowPhase2.js'
import {
  resetShadowFlagsCacheForTests,
  setShadowFlagsReaderForTests,
} from '../lib/shadowFlags.js'
import { resetShadowDbForTests, setShadowDbQueryForTests } from '../lib/shadowDb.js'

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this },
    json(payload) { this.body = payload; return this },
  }
}

test('phase 2A backfill rejects guests', async () => {
  const res = mockRes()
  await backfillHandler({ method: 'POST', headers: {}, url: '/api/cron/backfill' }, res)
  assert.equal(res.statusCode, 401)
})

test('phase 2A shadow graph stays idle when dbShadowWrite is off', async () => {
  const previous = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  resetShadowFlagsCacheForTests()
  resetShadowDbForTests()
  setShadowFlagsReaderForTests(async () => false)
  let queries = 0
  setShadowDbQueryForTests(async () => {
    queries += 1
    return []
  })
  try {
    await shadowFormGraph('forms/a.json', JSON.stringify({
      formId: 'form-a',
      guestToken: 'guest-secret-token',
      data: { formUUID: 'form-a', firstName: 'A' },
    }))
    await shadowSubmissionCycle('form-a')
    assert.equal(queries, 0)
  } finally {
    setShadowFlagsReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowFlagsCacheForTests()
    resetShadowDbForTests()
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
  }
})

test('phase 2A revision write stores answers and hashes the guest token', async () => {
  const previous = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  resetShadowFlagsCacheForTests()
  resetShadowDbForTests()
  setShadowFlagsReaderForTests(async (key) => key === 'dbShadowWrite')
  const calls = []
  setShadowDbQueryForTests(async (query, params) => {
    calls.push({ query, params })
    if (query.includes('MAX(revision_no)')) return [{ revision_no: 0 }]
    return []
  })
  try {
    await shadowFormGraph('forms/a.json', JSON.stringify({
      formId: 'form-a',
      guestToken: 'guest-secret-token',
      data: { formUUID: 'form-a', firstName: 'A', parentId: '' },
    }))
    const revision = calls.find((call) => call.query.includes('INSERT INTO application_revisions'))
    assert.ok(revision)
    assert.equal(String(revision.params[3]).includes('guest-secret-token'), false)
    const link = calls.find((call) => call.query.includes('INSERT INTO applicant_links'))
    assert.ok(link)
    assert.equal(link.params.includes('guest-secret-token'), false)
    assert.match(String(link.params[2]), /^[0-9a-f]{64}$/)
  } finally {
    setShadowFlagsReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowFlagsCacheForTests()
    resetShadowDbForTests()
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
  }
})
