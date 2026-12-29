import assert from 'node:assert/strict'
import test from 'node:test'

import { authorizeDocumentRequest } from '../lib/documentAccess.js'
import { putFormObject, resetMemoryFormStore } from '../lib/formObjectStore.js'

const FORM_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'

test('a document request without a session or guest token is rejected', async () => {
  process.env.FORM_STORE = 'memory'
  resetMemoryFormStore()
  const missing = await authorizeDocumentRequest({ headers: {} }, 'documentsDownload', FORM_ID)
  assert.equal(missing.status, 401)
  const upload = await authorizeDocumentRequest({ headers: {} }, 'documentsUpload', FORM_ID)
  assert.equal(upload.status, 401)
})

test('a guest token can reach only its own form', async () => {
  process.env.FORM_STORE = 'memory'
  resetMemoryFormStore()
  await putFormObject('forms-meta/status.json', JSON.stringify({
    [`forms/alpha_${FORM_ID}.json`]: { formId: FORM_ID, guestToken: 'guest-alpha' },
    [`forms/beta_${OTHER_ID}.json`]: { formId: OTHER_ID, guestToken: 'guest-beta' },
  }), { allowOverwrite: true })

  const own = await authorizeDocumentRequest(
    { headers: { 'x-guest-token': 'guest-alpha' } },
    'documentsUpload',
    FORM_ID,
  )
  assert.equal(own.ok, true)
  assert.equal(own.guest, true)

  const other = await authorizeDocumentRequest(
    { headers: { 'x-guest-token': 'guest-alpha' } },
    'documentsDownload',
    OTHER_ID,
  )
  assert.equal(other.status, 403)
})
