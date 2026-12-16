import assert from 'node:assert/strict'
import test from 'node:test'

import {
  handleMondayRetry,
  handleTranslateCallback,
  handleTranslateStart,
  handleTranslateStatus,
  memoryJobStore,
} from '../lib/ds160TranslateHandlers.js'
import {
  buildWebhookBody,
  clientJobView,
  displayedStatus,
  hashToken,
} from '../lib/ds160TranslateJob.js'
import {
  createTranslationUpdateQuery,
  fileColumnQuery,
  fileUpdateQuery,
} from '../lib/ds160TranslateMonday.js'

const PRESIGN = 'https://files.example/passport.jpg?X-Amz-Signature=sig'
const SECRET = 'webhook-secret-value'
const NOTE = 'Note: passport expiry in intake differs from scan; scan used.'

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = String(payload ?? '') },
  }
}

function sent(res) {
  return { status: res.statusCode, json: JSON.parse(res.body || '{}') }
}

function allow() {
  return { ok: true, userId: 'staff', isAdmin: true }
}

function envelope() {
  return {
    payload: {
      schema: 'ds160_israel_form_v1',
      data: {
        firstNameEnglish: 'Dana',
        lastNameEnglish: 'Cohen',
        mondayItemId: '1234567890',
        birthCity: 'תל אביב',
      },
      s3Documents: [{ field: 'passportScan', key: 'abc123/passport.jpg' }],
    },
  }
}

function env(extra = {}) {
  return {
    DS160_TRANSLATE_MODE: 'routine',
    DS160_TRANSLATE_WEBHOOK_URL: 'https://api2.cursor.sh/automations/webhook/test',
    DS160_TRANSLATE_WEBHOOK_SECRET: SECRET,
    PORTAL_BASE_URL: 'https://portal.example',
    MONDAY_API_TOKEN: 'monday-token',
    ...extra,
  }
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return JSON.stringify(body) },
  }
}

function baseDeps(overrides = {}) {
  return {
    store: memoryJobStore(),
    authorize: allow,
    now: () => Date.parse('2026-12-16T12:00:00.000Z'),
    env: env(),
    loadForm: async () => envelope(),
    presignDocument: async () => PRESIGN,
    presignPdf: async () => 'https://files.example/translation.pdf',
    putPdf: async (formId, jobId) => `ds160/translations/${formId}/${jobId}.pdf`,
    getPdf: async () => Buffer.from('%PDF-1.4'),
    ...overrides,
  }
}

test('Monday file mutations use the translation contract', () => {
  assert.equal(
    fileColumnQuery('1234567890', 'files_col'),
    'mutation ($file: File!) { add_file_to_column (item_id: 1234567890, column_id: "files_col", file: $file) { id } }',
  )
  assert.equal(
    createTranslationUpdateQuery('1234567890'),
    'mutation { create_update (item_id: 1234567890, body: "DS-160 translation") { id } }',
  )
  assert.match(fileUpdateQuery('55'), /add_file_to_update \(update_id: 55, file: \$file\)/)
})

test('a large intake is sent as a payload URL instead of inline data', () => {
  const built = buildWebhookBody({
    jobId: 'job',
    formId: 'abc123',
    applicantName: 'Dana Cohen',
    data: { blob: 'x'.repeat(80) },
    completeness: { isComplete: true, missingFields: [] },
    documents: [],
    callbackUrl: 'https://portal.example/api/ds160/translate/callback',
    callbackToken: 'cb',
    payloadUrl: 'https://portal.example/api/ds160/translate/payload?formId=abc123',
    payloadToken: 'pt',
  }, { inlineLimit: 120 })
  assert.equal(built.body.data, undefined)
  assert.equal(built.body.payloadToken, 'pt')
  assert.equal(built.payloadSnapshot.formId, 'abc123')
  assert.equal(built.payloadSnapshot.data.blob.length, 80)
})

test('start is idempotent until force, and logs omit secrets', async () => {
  const store = memoryJobStore()
  const posts = []
  const logs = []
  const original = console.info
  console.info = (...args) => { logs.push(args.map(String).join(' ')) }
  try {
    const fetchImpl = async (url, init) => {
      posts.push({ url: String(url), init })
      return jsonResponse({ ok: true })
    }
    const deps = baseDeps({ store, fetch: fetchImpl })
    const first = sent(await postStart(deps))
    const second = sent(await postStart(deps))
    assert.equal(first.status, 200)
    assert.equal(first.json.status, 'queued')
    assert.equal(second.json.jobId, first.json.jobId)
    assert.equal(posts.length, 1)

    const forced = sent(await postStart(deps, { formId: 'abc123', force: true }))
    assert.notEqual(forced.json.jobId, first.json.jobId)
    assert.equal(posts.length, 2)

    const body = JSON.parse(posts[0].init.body)
    assert.equal(body.task, 'translate')
    assert.equal(body.formId, 'abc123')
    assert.equal(body.applicantName, 'Dana Cohen')
    assert.equal(body.mondayItemId, '1234567890')
    assert.equal(body.schema, 'ds160_israel_form_v1')
    assert.equal(body.data.firstNameEnglish, 'Dana')
    assert.equal(body.data.birthCity, 'תל אביב')
    assert.equal(body.documents[0].field, 'passportScan')
    assert.equal(body.documents[0].url, PRESIGN)
    assert.equal(body.callbackUrl, 'https://portal.example/api/ds160/translate/callback')
    assert.equal(posts[0].init.headers.Authorization, `Bearer ${SECRET}`)

    const stored = await store.get('abc123')
    assert.equal(stored.jobId, forced.json.jobId)
    assert.equal(stored.tokenHash, hashToken(JSON.parse(posts[1].init.body).callbackToken))
    assert.equal(JSON.stringify(stored).includes(JSON.parse(posts[1].init.body).callbackToken), false)
    assert.equal(JSON.stringify(stored).includes(SECRET), false)
    const logText = logs.join('\n')
    assert.equal(logText.includes(SECRET), false)
    assert.equal(logText.includes(PRESIGN), false)
    assert.equal(logText.includes(JSON.parse(posts[1].init.body).callbackToken), false)
  } finally {
    console.info = original
  }
})

test('a webhook 5xx is retried once and stored as an error', async () => {
  const store = memoryJobStore()
  let calls = 0
  const deps = baseDeps({
    store,
    fetch: async () => {
      calls += 1
      return jsonResponse({ error: 'down' }, 502)
    },
  })
  const res = sent(await postStart(deps))
  assert.equal(calls, 2)
  assert.equal(res.status, 502)
  assert.equal(res.json.detail, 'webhook 502')
  assert.equal((await store.get('abc123')).status, 'error')
})

test('callback auth rejects a wrong token and a missing job', async () => {
  const store = memoryJobStore()
  await store.put(queuedJob())
  const wrong = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer nope' },
    body: { formId: 'abc123', jobId: 'job-1', status: 'validating' },
  }), wrong, baseDeps({ store }))
  assert.equal(wrong.statusCode, 401)
  assert.equal((await store.get('abc123')).status, 'queued')

  const missing = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: { formId: 'missing', jobId: 'job-1', status: 'validating' },
  }), missing, baseDeps({ store }))
  assert.equal(missing.statusCode, 404)
})

test('a stale job id is ignored', async () => {
  const store = memoryJobStore()
  await store.put(queuedJob())
  const before = JSON.stringify(await store.get('abc123'))
  const res = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: { formId: 'abc123', jobId: 'newer-job', status: 'valid' },
  }), res, baseDeps({ store }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(sent(res).json, { ignored: 'stale job' })
  assert.equal(JSON.stringify(await store.get('abc123')), before)
})

test('a valid callback stores notes, uploads Monday once, and ignores a duplicate', async () => {
  const store = memoryJobStore()
  await store.put(queuedJob())
  const fileCalls = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.endsWith('/v2/file')) {
      fileCalls.push(target)
      return jsonResponse({ data: { add_file_to_update: { id: '1' } } })
    }
    const parsed = JSON.parse(init.body)
    if (String(parsed.variables?.body || '').includes('translator notes')) {
      return jsonResponse({ data: { create_update: { id: '77' } } })
    }
    assert.match(parsed.query, /DS-160 translation/)
    return jsonResponse({ data: { create_update: { id: '1234567890' } } })
  }
  const deps = baseDeps({ store, fetch: fetchImpl })
  const first = mockRes()
  await handleTranslateCallback(callbackReq(), first, deps)
  assert.equal(first.statusCode, 200)
  assert.equal(fileCalls.length, 1)
  const saved = await store.get('abc123')
  assert.equal(saved.status, 'valid')
  assert.deepEqual(saved.translatorNotes, [NOTE])
  assert.equal(saved.mondayUpload, 'done')
  assert.equal(saved.pdfBase64, undefined)
  assert.equal(String(saved.translated).includes('15,000'), false)

  const duplicate = mockRes()
  await handleTranslateCallback(callbackReq(), duplicate, deps)
  assert.equal(duplicate.statusCode, 200)
  assert.equal(fileCalls.length, 1)
  assert.equal((await store.get('abc123')).mondayUpload, 'done')

  const late = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: { formId: 'abc123', jobId: 'job-1', status: 'validating' },
  }), late, deps)
  assert.equal(sent(late).json.ignored, 'late validating')
  assert.equal((await store.get('abc123')).status, 'valid')

  const statusRes = mockRes()
  await handleTranslateStatus(mockReq({
    method: 'GET',
    url: '/api/ds160/translate/status?formId=abc123',
  }), statusRes, deps)
  const view = sent(statusRes).json
  assert.equal(view.status, 'valid')
  assert.equal(view.translated.includes('COHEN'), true)
  assert.equal(Object.hasOwn(view, 'translatorNotes'), false)
  assert.equal(JSON.stringify(view).includes('scan used'), false)
  assert.equal(view.mondayUpload, 'done')
  assert.equal(view.pdfUrl, 'https://files.example/translation.pdf')
})

test('status reports timeout without overwriting the job', async () => {
  const now = Date.parse('2026-12-16T12:00:00.000Z')
  const store = memoryJobStore()
  await store.put({
    ...queuedJob(),
    startedAt: new Date(now - (4 * 60 * 1000)).toISOString(),
  })
  const res = mockRes()
  await handleTranslateStatus(mockReq({
    method: 'GET',
    url: '/api/ds160/translate/status?formId=abc123',
  }), res, baseDeps({ store, now: () => now }))
  assert.equal(sent(res).json.status, 'timeout')
  assert.equal((await store.get('abc123')).status, 'queued')

  const validating = {
    status: 'validating',
    startedAt: new Date(now - (11 * 60 * 1000)).toISOString(),
  }
  assert.equal(displayedStatus(validating, now), 'timeout')
  assert.equal(displayedStatus({ status: 'validating', startedAt: new Date(now - (5 * 60 * 1000)).toISOString() }, now), 'validating')
  const hidden = clientJobView({
    ...queuedJob(),
    status: 'valid',
    translatorNotes: [NOTE],
    translated: 'Surname: COHEN',
    warnings: [],
  }, now)
  assert.equal(Object.hasOwn(hidden, 'translatorNotes'), false)
  assert.equal(JSON.stringify(hidden).includes(NOTE), false)
})

test('Monday retry reads the stored PDF and uploads once', async () => {
  const store = memoryJobStore()
  await store.put({
    ...queuedJob(),
    status: 'valid',
    pdfKey: 'ds160/translations/abc123/job-1.pdf',
    fileName: 'DS160_Translation_Dana_Cohen_abc123.pdf',
    translated: 'Surname: COHEN',
    mondayUpload: 'failed',
    mondayUploadError: 'Monday HTTP 500',
    translatorNotes: [],
  })
  let files = 0
  const res = mockRes()
  await handleMondayRetry(mockReq({ body: { formId: 'abc123' } }), res, baseDeps({
    store,
    fetch: async (url) => {
      if (String(url).endsWith('/v2/file')) {
        files += 1
        return jsonResponse({ data: { add_file_to_column: { id: '9' } } })
      }
      return jsonResponse({ data: { create_update: { id: '1234567890' } } })
    },
    env: env({ MONDAY_TRANSLATION_FILE_COLUMN_ID: 'files_col' }),
  }))
  assert.equal(res.statusCode, 200)
  assert.equal(files, 1)
  assert.equal((await store.get('abc123')).mondayUpload, 'done')
  const again = mockRes()
  await handleMondayRetry(mockReq({ body: { formId: 'abc123' } }), again, baseDeps({ store }))
  assert.equal(sent(again).json.mondayUpload, 'done')
  assert.equal(files, 1)
})

function queuedJob() {
  return {
    formId: 'abc123',
    jobId: 'job-1',
    tokenHash: hashToken('token-1'),
    status: 'queued',
    startedAt: '2026-12-16T11:59:00.000Z',
    mondayItemId: '1234567890',
  }
}

function callbackReq() {
  return mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: {
      formId: 'abc123',
      jobId: 'job-1',
      status: 'valid',
      mondayItemId: '1234567890',
      fileName: 'DS160_Translation_Dana_Cohen_abc123.pdf',
      mimeType: 'application/pdf',
      pdfBase64: Buffer.from('%PDF-1.4\n').toString('base64'),
      translated: 'Surname: COHEN\nMonthly Salary: 15000\n\n━━━ DS160_ANSWER_SHEET ━━━\n{}',
      answerSheet: { schema: 'ds160_review_sheet_v1', formId: 'abc123' },
      warnings: [{ field: 'passportExpirationDate', label: 'תוקף', severity: 'warning', message: 'קצר' }],
      translatorNotes: [NOTE],
    },
  })
}

function mockReq({ method = 'POST', url = '/', headers = {}, body = {} } = {}) {
  return { method, url, headers, body }
}

async function postStart(deps, body = { formId: 'abc123' }) {
  const res = mockRes()
  await handleTranslateStart(mockReq({ body }), res, deps)
  return res
}
