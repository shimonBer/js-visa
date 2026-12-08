import assert from 'node:assert/strict'
import test from 'node:test'

import { handleGrokSignupStatus } from '../lib/grokBotRoutes.js'
import { signGrokSignupStatusToken, signGrokStatusToken } from '../lib/grokBotFill.js'

const SECRET = 'signup-status-test-key'

function response() {
  return {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(payload) {
      this.body = payload
    },
  }
}

function request({ method = 'POST', token = '', body = {} } = {}) {
  return {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  }
}

test('sign-up status rejects an unknown status before checking the token', async () => {
  globalThis.process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const res = response()
  await handleGrokSignupStatus(request({ body: { formId: 'form-1', status: 'banana' } }), res)
  assert.equal(res.statusCode, 400)
  assert.match(res.body, /Status must be/)
})

test('sign-up status rejects a DS-160 status token', async () => {
  globalThis.process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const token = signGrokStatusToken({ formId: 'form-1', secret: SECRET, now: Date.now() })
  const res = response()
  await handleGrokSignupStatus(request({
    token,
    body: { formId: 'form-1', status: 'querying_request' },
  }), res)
  assert.equal(res.statusCode, 401)
})

test('sign-up status token is not the DS-160 status token', () => {
  const now = 1_700_000_000_000
  assert.notEqual(
    signGrokSignupStatusToken({ formId: 'form-1', secret: SECRET, now }),
    signGrokStatusToken({ formId: 'form-1', secret: SECRET, now }),
  )
})
