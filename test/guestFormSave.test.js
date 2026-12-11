import assert from 'node:assert/strict'
import test from 'node:test'

import { mergeGuestPayload } from '../lib/guestFormSave.js'

test('a guest save keeps the monday link and the family link', () => {
  const merged = mergeGuestPayload(
    {
      guestToken: 'tok',
      formId: 'form-1',
      data: {
        firstName: 'ספיר',
        mondayItemId: '801',
        mondayItemUrl: 'https://example.com/801',
        parentId: 'shell',
        familyShell: false,
        formUUID: 'form-1',
      },
      translation: { translated: 'keep' },
    },
    {
      formId: 'other',
      data: {
        firstName: 'ספיר',
        lastName: 'ארביט',
        mondayItemId: 'hacked',
        parentId: '',
        familyShell: true,
      },
      s3Documents: [{ field: 'passportScan', key: 'form-1/passportScan.jpg' }],
      translation: { translated: 'replaced' },
    },
  )
  assert.equal(merged.data.mondayItemId, '801')
  assert.equal(merged.data.parentId, 'shell')
  assert.equal(merged.data.familyShell, false)
  assert.equal(merged.data.lastName, 'ארביט')
  assert.equal(merged.guestToken, 'tok')
  assert.equal(merged.translation.translated, 'keep')
  assert.equal(merged.s3Documents[0].key, 'form-1/passportScan.jpg')
})
