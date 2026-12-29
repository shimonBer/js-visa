import assert from 'node:assert/strict'
import test from 'node:test'

import { putFormObject, getFormObject, resetMemoryFormStore } from '../lib/formObjectStore.js'
import { readStatusIndex, setApplicantFillStatus, StatusIndexReadError } from '../lib/formStatusIndex.js'

async function textOf(pathname) {
  const result = await getFormObject(pathname)
  return new Response(result.stream).text()
}

test('a corrupt status index is not replaced by the next status write', async () => {
  process.env.FORM_STORE = 'memory'
  resetMemoryFormStore()
  const formA = '11111111-1111-4111-8111-111111111111'
  const formB = '22222222-2222-4222-8222-222222222222'
  const pathA = `forms/alpha_test_${formA}.json`
  const pathB = `forms/beta_test_${formB}.json`
  await putFormObject(pathA, JSON.stringify({ formId: formA, data: { formUUID: formA } }), { allowOverwrite: true })
  await putFormObject(pathB, JSON.stringify({ formId: formB, data: { formUUID: formB } }), { allowOverwrite: true })
  const broken = '{"kept":true'
  await putFormObject('forms-meta/status.json', JSON.stringify({
    [pathA]: { formId: formA, fillStatus: 'draft' },
    [pathB]: { formId: formB, fillStatus: 'finished_success', guestToken: 'guest-beta' },
  }), { allowOverwrite: true })
  await putFormObject('forms-meta/status.json', broken, { allowOverwrite: true })

  await assert.rejects(() => readStatusIndex(), StatusIndexReadError)
  await assert.rejects(() => setApplicantFillStatus(formA, 'submitted_for_autofill'), StatusIndexReadError)
  assert.equal(await textOf('forms-meta/status.json'), broken)
})
