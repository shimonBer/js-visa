import assert from 'node:assert/strict'
import test from 'node:test'

import {
  keysSafeToDelete,
  listRemainingFormCopies,
} from '../lib/deleteStoredForm.js'
import {
  deleteFormObject,
  getFormObject,
  putFormObject,
  resetMemoryFormStore,
} from '../lib/formObjectStore.js'
import {
  readStatusIndex,
  removeStatusIndexPath,
  writeStatusIndex,
} from '../lib/formStatusIndex.js'

const FORM_ID = 'fc827dc4-e065-45ec-a850-5c83c7205c54'
const SHORT_PATH = `forms/עדיה_רחל_בן_${FORM_ID}.json`
const FULL_PATH = `forms/עדיה_רחל_בן_סעדון_${FORM_ID}.json`
const PASSPORT_KEY = `${FORM_ID}/passport.jpg`

function withMemoryStore(fn) {
  return async () => {
    const prev = process.env.FORM_STORE
    process.env.FORM_STORE = 'memory'
    resetMemoryFormStore()
    try {
      await fn()
    } finally {
      resetMemoryFormStore()
      if (prev === undefined) delete process.env.FORM_STORE
      else process.env.FORM_STORE = prev
    }
  }
}

function payload(lastName) {
  return {
    data: {
      formUUID: FORM_ID,
      firstName: 'עדיה רחל',
      lastName,
      firstNameEnglish: 'ADIA RACHEL',
      lastNameEnglish: lastName === 'בן' ? '' : 'BEN SADON',
    },
    s3Documents: [{ field: 'passportScan', key: PASSPORT_KEY }],
  }
}

test('shared passport scan stays when another copy of the form remains', () => {
  const planned = keysSafeToDelete(payload('בן'), [payload('בן סעדון')])
  assert.equal(planned.keys.includes(PASSPORT_KEY), false)
  assert.equal(planned.kept.includes(PASSPORT_KEY), true)
  assert.equal(planned.keys.includes(`${FORM_ID}/translation.pdf`), false)
})

test('the last copy of a form still deletes its own documents', () => {
  const planned = keysSafeToDelete(payload('בן סעדון'), [])
  assert.equal(planned.keys.includes(PASSPORT_KEY), true)
  assert.equal(planned.keys.includes(`${FORM_ID}/translation.pdf`), true)
})

test('deleting one stored copy removes its status record and keeps the shared scan', withMemoryStore(async () => {
  await putFormObject(SHORT_PATH, JSON.stringify(payload('בן')), { allowOverwrite: true })
  await putFormObject(FULL_PATH, JSON.stringify(payload('בן סעדון')), { allowOverwrite: true })
  await writeStatusIndex({
    [SHORT_PATH]: { displayName: 'עדיה רחל בן' },
    [FULL_PATH]: { displayName: 'עדיה רחל בן סעדון' },
  })

  const remaining = await listRemainingFormCopies(FORM_ID, SHORT_PATH)
  assert.equal(remaining.length, 1)
  const planned = keysSafeToDelete(payload('בן'), remaining)
  assert.equal(planned.keys.includes(PASSPORT_KEY), false)

  await deleteFormObject(SHORT_PATH)
  await removeStatusIndexPath(SHORT_PATH)

  const index = await readStatusIndex()
  assert.equal(Object.prototype.hasOwnProperty.call(index, SHORT_PATH), false)
  assert.equal(Object.prototype.hasOwnProperty.call(index, FULL_PATH), true)
  assert.equal(await getFormObject(SHORT_PATH), null)
  const kept = await getFormObject(FULL_PATH)
  assert.equal(kept?.statusCode, 200)
}))
