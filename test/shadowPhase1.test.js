import assert from 'node:assert/strict'
import test, { describe } from 'node:test'

import { putFormObject, resetMemoryFormStore } from '../lib/formObjectStore.js'
import {
  getShadowFlags,
  resetShadowFlagsCacheForTests,
  setShadowFlagsReaderForTests,
} from '../lib/shadowFlags.js'
import {
  resetShadowDbForTests,
  setShadowDbQueryForTests,
  shadowDbConnectCountForTests,
} from '../lib/shadowDb.js'
import { applicationRecordFromSave, shadowFormSave } from '../lib/shadowWrite.js'
import { shadowQueueDispatch } from '../lib/shadowQueue.js'
import {
  deliverQueueShadow,
  queueShadowBody,
  signQueueShadowBody,
  verifyQueueShadowSignature,
} from '../lib/shadowQueue.js'
import migrateHandler from '../api/cron/migrate.js'
import reconcileHandler from '../api/cron/reconcile.js'

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(key, value) { this.headers[key] = value },
    status(code) { this.statusCode = code; return this },
    json(payload) { this.body = payload; return this },
  }
}

describe('phase 1 shadow flags', { concurrency: false }, () => {
  test('missing Edge Config keys stay off and do not open the database', async () => {
    const previous = process.env.EDGE_CONFIG
    const previousStore = process.env.FORM_STORE
    process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
    process.env.FORM_STORE = 'memory'
    resetShadowFlagsCacheForTests()
    resetShadowDbForTests()
    resetMemoryFormStore()
    let reads = 0
    setShadowFlagsReaderForTests(async () => {
      reads += 1
      return undefined
    })
    let queries = 0
    setShadowDbQueryForTests(async () => {
      queries += 1
      return []
    })
    try {
      const flags = await getShadowFlags()
      assert.deepEqual(flags, { dbShadowWrite: false, queueShadow: false })
      await putFormObject('forms/shadow-off.json', JSON.stringify({
        formId: 'shadow-off',
        data: { formUUID: 'shadow-off', firstName: 'Test', lastName: 'User' },
      }))
      await shadowFormSave('forms/shadow-off.json', JSON.stringify({ formId: 'shadow-off', data: { formUUID: 'shadow-off' } }))
      await shadowQueueDispatch({ kind: 'ds160', formId: 'shadow-off', applicantName: 'Test User' })
      assert.equal(queries, 0)
      assert.equal(shadowDbConnectCountForTests(), 0)
      assert.ok(reads >= 1)
    } finally {
      setShadowFlagsReaderForTests(null)
      setShadowDbQueryForTests(null)
      resetShadowFlagsCacheForTests()
      resetShadowDbForTests()
      resetMemoryFormStore()
      if (previous == null) delete process.env.EDGE_CONFIG
      else process.env.EDGE_CONFIG = previous
      if (previousStore == null) delete process.env.FORM_STORE
      else process.env.FORM_STORE = previousStore
    }
  })

  test('without EDGE_CONFIG the flags stay off and skip the reader', async () => {
    const previous = process.env.EDGE_CONFIG
    delete process.env.EDGE_CONFIG
    resetShadowFlagsCacheForTests()
    setShadowFlagsReaderForTests(null)
    try {
      const flags = await getShadowFlags()
      assert.deepEqual(flags, { dbShadowWrite: false, queueShadow: false })
    } finally {
      if (previous == null) delete process.env.EDGE_CONFIG
      else process.env.EDGE_CONFIG = previous
    }
  })
})

describe('phase 1 shadow payloads', { concurrency: false }, () => {
  test('application shadow record keeps key fields and drops questionnaire answers', () => {
    const record = applicationRecordFromSave('forms/Test_form-1.json', JSON.stringify({
      formId: 'form-1',
      data: {
        formUUID: 'form-1',
        firstName: 'נועה',
        lastName: 'כהן',
        passportNumber: 'SECRET-PASSPORT',
        parentId: 'group-1',
      },
      completeness: { isComplete: false, missingFields: [{ field: 'email' }] },
      translation: { translated: 'hello' },
      updatedAt: '2026-12-29T00:00:00.000Z',
    }))
    assert.equal(record.formId, 'form-1')
    assert.equal(record.displayName, 'נועה כהן')
    assert.equal(record.parentId, 'group-1')
    assert.equal(record.hasTranslation, true)
    assert.equal(record.missingCount, 1)
    assert.equal(JSON.stringify(record).includes('SECRET-PASSPORT'), false)
    assert.match(record.payloadSha256, /^[0-9a-f]{64}$/)
  })

  test('queue shadow body has only the allowed fields and a valid signature', () => {
    const body = queueShadowBody({
      operationId: '11111111-1111-4111-8111-111111111111',
      kind: 'i94',
      formId: 'form-1',
      applicantName: 'Test User',
      attempt: 2,
      enqueuedAt: '2026-12-29T00:00:00.000Z',
      payloadUrl: 'https://example.invalid/secret',
      statusUpdate: { token: 'nope' },
    })
    assert.deepEqual(Object.keys(body).sort(), [
      'applicantName',
      'attempt',
      'enqueuedAt',
      'formId',
      'kind',
      'operationId',
    ])
    const raw = JSON.stringify(body)
    const header = signQueueShadowBody(raw, 'shadow-secret', 1_700_000_000)
    assert.equal(verifyQueueShadowSignature(header, raw, 'shadow-secret', { nowSeconds: 1_700_000_000 }), true)
    assert.equal(verifyQueueShadowSignature(header, raw, 'other-secret', { nowSeconds: 1_700_000_000 }), false)
    assert.equal(raw.includes('payloadUrl'), false)
    assert.equal(raw.includes('token'), false)
  })

  test('queue consumer posts the signed minimal body and does not execute a job', async () => {
    const previousUrl = process.env.JVISA_QUEUE_SHADOW_URL
    const previousSecret = process.env.JVISA_QUEUE_SHADOW_SECRET
    process.env.JVISA_QUEUE_SHADOW_URL = 'https://shadow.example/log'
    process.env.JVISA_QUEUE_SHADOW_SECRET = 'shadow-secret'
    const posted = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      posted.push({ url, init })
      return { ok: true, status: 200 }
    }
    try {
      const result = await deliverQueueShadow({
        operationId: '11111111-1111-4111-8111-111111111111',
        kind: 'translate',
        formId: 'form-1',
        applicantName: 'Test User',
        attempt: 1,
        enqueuedAt: '2026-12-29T00:00:00.000Z',
      })
      assert.equal(result.ok, true)
      assert.equal(posted.length, 1)
      assert.equal(posted[0].url, 'https://shadow.example/log')
      const raw = posted[0].init.body
      const parsed = JSON.parse(raw)
      assert.deepEqual(Object.keys(parsed).sort(), [
        'applicantName',
        'attempt',
        'enqueuedAt',
        'formId',
        'kind',
        'operationId',
      ])
      assert.equal(
        verifyQueueShadowSignature(posted[0].init.headers['X-JVisa-Signature'], raw, 'shadow-secret'),
        true,
      )
    } finally {
      globalThis.fetch = originalFetch
      if (previousUrl == null) delete process.env.JVISA_QUEUE_SHADOW_URL
      else process.env.JVISA_QUEUE_SHADOW_URL = previousUrl
      if (previousSecret == null) delete process.env.JVISA_QUEUE_SHADOW_SECRET
      else process.env.JVISA_QUEUE_SHADOW_SECRET = previousSecret
    }
  })
})

describe('phase 1 ops endpoints', { concurrency: false }, () => {
  test('migrate and reconcile reject guests and unsigned callers', async () => {
    const migrateRes = mockRes()
    await migrateHandler({ method: 'POST', headers: {}, url: '/api/cron/migrate' }, migrateRes)
    assert.equal(migrateRes.statusCode, 401)

    const reconcileRes = mockRes()
    await reconcileHandler({ method: 'GET', headers: {}, url: '/api/cron/reconcile' }, reconcileRes)
    assert.equal(reconcileRes.statusCode, 401)
  })
})
