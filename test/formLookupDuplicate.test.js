import assert from 'node:assert/strict'
import test from 'node:test'

import {
  deleteFormObject,
  putFormObject,
  resetMemoryFormStore,
} from '../lib/formObjectStore.js'
import {
  loadFormById,
  loadFormByPathname,
  readStatusIndex,
  writeStatusIndex,
} from '../lib/formStatusIndex.js'
import { handleTranslateStart, memoryJobStore } from '../lib/ds160TranslateHandlers.js'

const FORM_ID = 'fc827dc4-e065-45ec-a850-5c83c7205c54'
const SHORT_PATH = `forms/עדיה_רחל_בן_${FORM_ID}.json`
const FULL_PATH = `forms/עדיה_רחל_בן_סעדון_${FORM_ID}.json`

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

function envelope(lastName, extra = {}) {
  return {
    schema: 'ds160_israel_form_v1',
    data: {
      formUUID: FORM_ID,
      firstName: 'עדיה רחל',
      lastName,
      firstNameEnglish: lastName === 'בן' ? 'ADIA RACHELבן' : 'ADIA RACHEL',
      lastNameEnglish: lastName === 'בן' ? '' : 'BEN SADON',
      birthCity: lastName === 'בן' ? '' : 'פתח תקווה',
      ...extra,
    },
    s3Documents: [{ field: 'passportScan', key: `${FORM_ID}/passport.jpg` }],
  }
}

async function seedDuplicateForms({ missingShortFile = false } = {}) {
  await putFormObject(FULL_PATH, JSON.stringify(envelope('בן סעדון')), { allowOverwrite: true })
  if (!missingShortFile) {
    await putFormObject(SHORT_PATH, JSON.stringify(envelope('בן')), { allowOverwrite: true })
  }
  await writeStatusIndex({
    [SHORT_PATH]: { displayName: 'עדיה רחל בן', updatedAt: '2026-12-28T10:48:00.000Z' },
    [FULL_PATH]: { displayName: 'עדיה רחל בן סעדון', updatedAt: '2026-12-28T12:00:00.000Z' },
  })
}

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = String(payload ?? '') },
  }
}

test('lookup by formId skips a status path whose file is gone', withMemoryStore(async () => {
  await seedDuplicateForms({ missingShortFile: true })
  const loaded = await loadFormById(FORM_ID)
  assert.equal(loaded?.pathname, FULL_PATH)
  assert.equal(loaded?.payload?.data?.lastName, 'בן סעדון')
}))

test('lookup by formId still returns the first existing index match', withMemoryStore(async () => {
  await seedDuplicateForms()
  const loaded = await loadFormById(FORM_ID)
  assert.equal(loaded?.pathname, SHORT_PATH)
  assert.equal(loaded?.payload?.data?.lastName, 'בן')
}))

test('loadFormByPathname reads the named copy of a shared formId', withMemoryStore(async () => {
  await seedDuplicateForms()
  const loaded = await loadFormByPathname(FULL_PATH, FORM_ID)
  assert.equal(loaded?.pathname, FULL_PATH)
  assert.equal(loaded?.payload?.data?.lastNameEnglish, 'BEN SADON')
  assert.equal(await loadFormByPathname(FULL_PATH, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'), null)
}))

test('translation start uses the open form pathname, not the first index match', withMemoryStore(async () => {
  await seedDuplicateForms()
  const store = memoryJobStore()
  const posts = []
  const res = mockRes()
  await handleTranslateStart(
    {
      method: 'POST',
      url: '/api/ds160/translate/start',
      headers: {},
      body: { formId: FORM_ID, pathname: FULL_PATH },
    },
    res,
    {
      store,
      authorize: async () => ({ ok: true, userId: 'staff', isAdmin: true }),
      env: {
        DS160_TRANSLATE_MODE: 'routine',
        DS160_TRANSLATE_WEBHOOK_URL: 'https://api2.cursor.sh/automations/webhook/test',
        DS160_TRANSLATE_WEBHOOK_SECRET: 'webhook-secret-value',
        PORTAL_BASE_URL: 'https://portal.example',
      },
      resolvePostal: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
      resolveInstitutionStreets: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
      fetch: async (url, init) => {
        posts.push({ url: String(url), init })
        return { ok: true, status: 200, async text() { return '{}' } }
      },
    },
  )
  assert.equal(res.statusCode, 200)
  const job = await store.get(FORM_ID)
  assert.equal(job.snapshot.data.lastName, 'בן סעדון')
  assert.equal(job.snapshot.data.lastNameEnglish, 'BEN SADON')
  assert.equal(job.snapshot.data.birthCity, 'פתח תקווה')
  assert.equal(job.applicantName.includes('BEN SADON') || job.applicantName.includes('בן סעדון'), true)
  const index = await readStatusIndex()
  assert.equal(Boolean(index[SHORT_PATH]), true)
}))

test('translation start without a pathname still loads by formId', withMemoryStore(async () => {
  await seedDuplicateForms({ missingShortFile: true })
  await deleteFormObject(SHORT_PATH)
  const store = memoryJobStore()
  const res = mockRes()
  await handleTranslateStart(
    {
      method: 'POST',
      url: '/api/ds160/translate/start',
      headers: {},
      body: { formId: FORM_ID },
    },
    res,
    {
      store,
      authorize: async () => ({ ok: true, userId: 'staff', isAdmin: true }),
      env: {
        DS160_TRANSLATE_MODE: 'routine',
        DS160_TRANSLATE_WEBHOOK_URL: 'https://api2.cursor.sh/automations/webhook/test',
        DS160_TRANSLATE_WEBHOOK_SECRET: 'webhook-secret-value',
        PORTAL_BASE_URL: 'https://portal.example',
      },
      resolvePostal: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
      resolveInstitutionStreets: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
      fetch: async () => ({ ok: true, status: 200, async text() { return '{}' } }),
    },
  )
  assert.equal(res.statusCode, 200)
  const job = await store.get(FORM_ID)
  assert.equal(job.snapshot.data.lastName, 'בן סעדון')
}))
