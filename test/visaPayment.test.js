import assert from 'node:assert/strict'
import test from 'node:test'

import {
  gateStageDispatch,
  resetFlowConfigCacheForTests,
  setFlowConfigReaderForTests,
} from '../lib/flowConfig.js'
import { handleVisaPayment, handleVisaPaymentStatus } from '../lib/grokBotRoutes.js'
import { signGrokSignupStatusToken } from '../lib/grokBotFill.js'
import {
  buildVisaPaymentPost,
  verifyVisaPaymentStatusToken,
  visaPaymentBotStart,
} from '../lib/visaPayment.js'

const SECRET = 'visa-payment-test-key'

const FORM = {
  firstNameEnglish: 'Dana',
  lastNameEnglish: 'Cohen',
}

function response() {
  return {
    statusCode: 0,
    body: '',
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = payload || '' },
  }
}

function request({ method = 'POST', token = '', body = {}, headers = {} } = {}) {
  return {
    method,
    url: '/',
    headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body,
  }
}

test('payment webhook body names the coordinator task and the bot start stays formId plus applicantName', () => {
  const built = buildVisaPaymentPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(built.ok, true)
  assert.deepEqual(Object.keys(built.post), ['task', 'formId', 'applicantName', 'paymentStatusUpdate'])
  assert.equal(built.post.task, 'payment')
  assert.equal(built.post.formId, 'form-1')
  assert.equal(built.post.applicantName, 'Dana Cohen')
  assert.equal(built.post.paymentStatusUpdate.url, 'https://portal.example/api/upload?grok=payment-status')
  assert.equal(verifyVisaPaymentStatusToken(built.post.paymentStatusUpdate.token, {
    secret: SECRET,
    formId: 'form-1',
    now: 1_700_000_000_000,
  }).ok, true)
  assert.deepEqual(visaPaymentBotStart(built.post), { formId: 'form-1', applicantName: 'Dana Cohen' })
  assert.equal('password' in built.post, false)
  assert.equal('card' in built.post, false)
})

test('a disabled payment stage does not dispatch a payment job', async () => {
  const previousEdge = process.env.EDGE_CONFIG
  delete process.env.EDGE_CONFIG
  resetFlowConfigCacheForTests()
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  process.env.JVISA_WEBHOOK_URL = 'https://bot.example/hook'
  process.env.JVISA_WEBHOOK_SECRET = 'webhook-secret'
  const posted = []
  const statuses = []
  const res = response()
  try {
    await handleVisaPayment(request({
      headers: { host: 'portal.example', 'x-forwarded-proto': 'https' },
      body: { formId: 'form-1' },
    }), res, {
      verify: () => ({ ok: true, userId: 'staff', isAdmin: true }),
      loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
      postWebhook: async (post) => {
        posted.push(post)
        return { ok: true, status: 200 }
      },
      setStatus: async (formId, status, opts) => {
        statuses.push({ formId, status, opts })
        return { ok: true, paymentStatus: status }
      },
    })
    assert.equal(res.statusCode, 403)
    assert.equal(JSON.parse(res.body).error, 'stage_disabled')
    assert.equal(posted.length, 0)
    assert.equal(statuses.length, 0)
  } finally {
    if (previousEdge == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previousEdge
    resetFlowConfigCacheForTests()
  }
})

test('automatic payment dispatch is a silent skip even when the stage is on', async () => {
  const previousEdge = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  setFlowConfigReaderForTests(async () => [
    { id: 'payment', enabled: true, mode: 'manual', retryable: true },
  ])
  try {
    const gate = await gateStageDispatch('payment', { automatic: true })
    assert.equal(gate.ok, false)
    assert.equal(gate.silent, true)
  } finally {
    if (previousEdge == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previousEdge
    setFlowConfigReaderForTests(null)
  }
})

test('an enabled manual payment posts task payment and marks the stage as querying', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  process.env.JVISA_WEBHOOK_URL = 'https://bot.example/hook'
  process.env.JVISA_WEBHOOK_SECRET = 'webhook-secret'
  const posted = []
  const statuses = []
  const res = response()
  await handleVisaPayment(request({
    headers: { host: 'portal.example', 'x-forwarded-proto': 'https' },
    body: { formId: 'form-1' },
  }), res, {
    verify: () => ({ ok: true, userId: 'staff', isAdmin: true }),
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
    gate: async (stageId, opts) => {
      assert.equal(stageId, 'payment')
      assert.equal(opts.retry, false)
      assert.equal(opts.automatic, undefined)
      return { ok: true }
    },
    postWebhook: async (post) => {
      posted.push(post)
      return { ok: true, status: 200 }
    },
    setStatus: async (formId, status, opts) => {
      statuses.push({ formId, status, opts })
      return { ok: true, paymentStatus: status }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].task, 'payment')
  assert.deepEqual(Object.keys(posted[0]), ['task', 'formId', 'applicantName', 'paymentStatusUpdate'])
  assert.deepEqual(visaPaymentBotStart(posted[0]), { formId: 'form-1', applicantName: 'Dana Cohen' })
  assert.equal(statuses[0].status, 'querying_request')
  assert.equal(statuses[0].opts.restart, true)
})

test('payment status rejects a signup status token', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const token = signGrokSignupStatusToken({ formId: 'form-1', secret: SECRET, now: Date.now() })
  const res = response()
  await handleVisaPaymentStatus(request({
    token,
    body: { formId: 'form-1', status: 'querying_request' },
  }), res, {
    setStatus: async () => {
      throw new Error('status must not be written without a payment token')
    },
  })
  assert.equal(res.statusCode, 401)
})
