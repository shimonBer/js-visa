import assert from 'node:assert/strict'
import test from 'node:test'
import zlib from 'node:zlib'

import { PDFDocument } from 'pdf-lib'

import { buildReviewPdf, displayRow, shapePdfText } from '../lib/ds160ReviewPdf.js'
import {
  handleMondayRetry,
  handleTranslateCallback,
  handleTranslateJob,
  handleTranslateMode,
  handleTranslateStart,
  handleTranslateStatus,
  memoryJobStore,
} from '../lib/ds160TranslateHandlers.js'
import {
  clientJobView,
  displayedStatus,
  hashToken,
  JOB_TIMEOUT_MS,
} from '../lib/ds160TranslateJob.js'
import {
  createTranslationUpdateQuery,
  fileColumnQuery,
  fileUpdateQuery,
} from '../lib/ds160TranslateMonday.js'

const PRESIGN = 'https://files.example/passport.jpg?X-Amz-Signature=sig'
const SECRET = 'webhook-secret-value'
const NOTE = "Applicant's maiden name LEVI entered as other surname."
const WEBHOOK_KEYS = ['agent_email', 'applicantName', 'attempt', 'callbackUrl', 'formId', 'jobId', 'jobToken', 'jobUrl', 'operationId', 'task']

function pdfStreams(bytes) {
  const raw = Buffer.from(bytes).toString('latin1')
  const parts = []
  const pattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  for (const match of raw.matchAll(pattern)) {
    const buf = Buffer.from(match[1], 'latin1')
    try {
      parts.push(zlib.inflateSync(buf).toString('latin1'))
    } catch {
      parts.push(match[1])
    }
  }
  return parts.join('\n').replace(/<([0-9A-Fa-f]+)>/g, (token, hex) => {
    if (hex.length % 2) return token
    return Buffer.from(hex, 'hex').toString('latin1')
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
        mondayTranslationFingerprint: 'x'.repeat(5000),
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

async function attachmentPdf() {
  const doc = await PDFDocument.create()
  doc.addPage()
  return doc.save()
}

function baseDeps(overrides = {}) {
  return {
    store: memoryJobStore(),
    authorize: allow,
    now: () => Date.parse('2026-12-16T12:00:00.000Z'),
    env: env(),
    loadForm: async () => envelope(),
    resolvePostal: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
    resolveInstitutionStreets: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
    presignDocument: async () => PRESIGN,
    presignPdf: async () => 'https://files.example/translation.pdf',
    putPdf: async (formId, jobId) => `ds160/translations/${formId}/${jobId}.pdf`,
    getPdf: async () => Buffer.from('%PDF-1.4'),
    buildPdf: (input) => buildReviewPdf({ ...input, fontBytes: null }),
    loadDocument: async () => ({ bytes: overrides.attachment, mimeType: 'application/pdf', fileName: 'passport.pdf' }),
    fetch: async () => jsonResponse({
      data: { create_update: { id: '1234567890' }, add_file_to_update: { id: '1' } },
    }),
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

test('money commas are display-only and Hebrew is shaped for the PDF', () => {
  assert.equal(displayRow({ label: 'Monthly Income', value: '22000', type: 'money' }).value, '22,000')
  assert.equal(displayRow({ label: 'Room', value: '22000' }).value, '22000')
  assert.equal(displayRow({ label: 'Address', value: '', type: 'heading' }).kind, 'heading')
  assert.equal(displayRow({ label: 'Street Address (Line 1)', value: '' }).kind, 'label')
  assert.equal(shapePdfText('LEVI'), 'LEVI')
  assert.notEqual(shapePdfText('לוי'), 'לוי')
  assert.equal([...shapePdfText('לוי')].reverse().join(''), 'לוי')
})

test('the webhook body is the small v2 contract and a running job is reused', async () => {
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

    const body = JSON.parse(posts[0].init.body)
    assert.deepEqual(Object.keys(body).sort(), WEBHOOK_KEYS)
    assert.equal(body.task, 'translate')
    assert.equal(body.formId, 'abc123')
    assert.equal(body.applicantName, 'Dana Cohen')
    assert.equal(body.callbackUrl, 'https://portal.example/api/ds160/translate/callback')
    assert.equal(body.jobUrl, `https://portal.example/api/ds160/translate/jobs/${body.jobId}`)
    assert.equal(body.data, undefined)
    assert.equal(body.documents, undefined)
    assert.equal(body.callbackToken, undefined)
    assert.equal(body.payloadUrl, undefined)
    assert.ok(JSON.stringify(body).length < 2000)
    assert.equal(posts[0].init.headers.Authorization, `Bearer ${SECRET}`)

    const stored = await store.get('abc123')
    assert.equal(stored.tokenHash, hashToken(body.jobToken))
    assert.equal(stored.snapshot.data.birthCity, 'תל אביב')
    assert.equal(stored.snapshot.data.mondayTranslationFingerprint, undefined)
    assert.equal(stored.snapshot.documents[0].key, 'abc123/passport.jpg')
    assert.equal(stored.snapshot.documents[0].url, undefined)
    assert.equal(JSON.stringify(stored).includes(body.jobToken), false)
    assert.equal(JSON.stringify(stored).includes(SECRET), false)

    const jobRes = mockRes()
    await handleTranslateJob(mockReq({
      method: 'GET',
      url: `/api/ds160/translate/jobs/${body.jobId}`,
      headers: { authorization: `Bearer ${body.jobToken}` },
    }), jobRes, deps)
    const jobJson = sent(jobRes).json
    assert.equal(jobRes.statusCode, 200)
    assert.equal(jobJson.data.birthCity, 'תל אביב')
    assert.equal(jobJson.data.mondayTranslationFingerprint, undefined)
    assert.equal(jobJson.documents[0].url, PRESIGN)
    assert.equal(jobJson.documents[0].field, 'passportScan')
    assert.equal(JSON.stringify(jobJson).includes('abc123/passport.jpg'), false)

    const noVisa = baseDeps({
      loadForm: async () => ({
        payload: {
          data: {
            firstNameEnglish: 'Limor',
            lastNameEnglish: 'Elbaz',
            hadUSVisa: 'no',
            visaNumber: 'L9066286',
            lastVisaIssueDate: '2016-11-07',
          },
          s3Documents: [
            { field: 'passportScan', key: 'limor/passport.jpg' },
            { field: 'existingVisaScan', key: 'limor/visa.jpg' },
          ],
        },
      }),
    })
    const limor = sent(await postStart(noVisa, { formId: 'limor' }))
    assert.equal(limor.status, 200)
    const limorJob = await noVisa.store.get('limor')
    assert.equal(limorJob.snapshot.data.hadUSVisa, 'no')
    assert.equal(limorJob.snapshot.data.visaNumber, '')
    assert.equal(limorJob.snapshot.data.lastVisaIssueDate, '')
    assert.equal(limorJob.snapshot.documents.some((doc) => doc.field === 'existingVisaScan'), false)
    assert.equal(limorJob.snapshot.documents.some((doc) => doc.field === 'passportScan'), true)
    assert.equal(String(limorJob.fingerprint).includes('L9066286'), true)

    const wrong = mockRes()
    await handleTranslateJob(mockReq({
      method: 'GET',
      url: `/api/ds160/translate/jobs/${body.jobId}`,
      headers: { authorization: 'Bearer nope' },
    }), wrong, deps)
    assert.equal(wrong.statusCode, 401)

    const forced = sent(await postStart(deps, { formId: 'abc123', force: true }))
    assert.notEqual(forced.json.jobId, first.json.jobId)
    const stale = mockRes()
    await handleTranslateJob(mockReq({
      method: 'GET',
      url: `/api/ds160/translate/jobs/${body.jobId}`,
      headers: { authorization: `Bearer ${body.jobToken}` },
    }), stale, deps)
    assert.equal(stale.statusCode, 410)

    const logText = logs.join('\n')
    assert.equal(logText.includes(SECRET), false)
    assert.equal(logText.includes(PRESIGN), false)
    assert.equal(logText.includes(body.jobToken), false)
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

test('translate mode is public and follows DS160_TRANSLATE_MODE', async () => {
  const openai = mockRes()
  await handleTranslateMode({ method: 'GET' }, openai, baseDeps({
    env: env({ DS160_TRANSLATE_MODE: 'openai' }),
  }))
  assert.equal(sent(openai).status, 200)
  assert.equal(sent(openai).json.mode, 'openai')

  const routine = mockRes()
  await handleTranslateMode({ method: 'GET' }, routine, baseDeps())
  assert.equal(sent(routine).json.mode, 'routine')

  const rejected = mockRes()
  await handleTranslateMode({ method: 'POST' }, rejected, baseDeps())
  assert.equal(sent(rejected).status, 405)
})

test('openai mode does not call the webhook', async () => {
  let calls = 0
  const res = sent(await postStart(baseDeps({
    env: env({ DS160_TRANSLATE_MODE: 'openai' }),
    fetch: async () => {
      calls += 1
      return jsonResponse({ ok: true })
    },
  })))
  assert.equal(res.status, 200)
  assert.equal(res.json.mode, 'openai')
  assert.equal(calls, 0)
})

test('callback auth rejects a wrong token and a missing job', async () => {
  const store = memoryJobStore()
  await store.put(queuedJob())
  const wrong = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer nope' },
    body: { formId: 'abc123', jobId: 'job-1', status: 'processing' },
  }), wrong, baseDeps({ store }))
  assert.equal(wrong.statusCode, 401)
  assert.equal((await store.get('abc123')).status, 'queued')

  const missing = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: { formId: 'missing', jobId: 'missing-job', status: 'processing' },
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
    body: { formId: 'abc123', jobId: 'newer-job', status: 'valid', reviewText: 'Surname: COHEN' },
  }), res, baseDeps({ store }))
  assert.equal(res.statusCode, 200)
  assert.deepEqual(sent(res).json, { ignored: 'stale job' })
  assert.equal(JSON.stringify(await store.get('abc123')), before)
})

test('a valid callback stores the review and builds the PDF without uploading Monday', async () => {
  const store = memoryJobStore()
  await store.put(queuedJob())
  const fileCalls = []
  const storedPdfs = []
  let builds = 0
  const attachment = await attachmentPdf()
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
  const deps = baseDeps({
    store,
    fetch: fetchImpl,
    attachment,
    putPdf: async (formId, jobId, bytes) => {
      storedPdfs.push(bytes)
      return `ds160/translations/${formId}/${jobId}.pdf`
    },
    buildPdf: (input) => {
      builds += 1
      assert.equal(JSON.stringify(input).includes(NOTE), false)
      return buildReviewPdf({ ...input, fontBytes: null })
    },
  })
  const first = mockRes()
  await handleTranslateCallback(callbackReq(), first, deps)
  assert.equal(first.statusCode, 200)
  assert.equal(fileCalls.length, 0)
  assert.equal(builds, 1)
  const saved = await store.get('abc123')
  assert.equal(saved.status, 'valid')
  assert.equal(saved.reviewText.includes('22000'), true)
  assert.equal(saved.reviewText.includes('22,000'), false)
  assert.equal(saved.sections[0].rows[0].value, '22000')
  assert.deepEqual(saved.translatorNotes, [NOTE])
  assert.equal(saved.mondayUpload, '')
  assert.equal(saved.pdfStatus, 'done')
  assert.equal(saved.pdfBase64, undefined)

  const raw = pdfStreams(storedPdfs[0])
  assert.match(raw, /22,000/)
  assert.match(raw, /Room 4/)
  assert.equal(raw.includes(NOTE), false)
  assert.equal(raw.includes('maiden name'), false)
  const pdf = await PDFDocument.load(storedPdfs[0])
  assert.ok(pdf.getPageCount() >= 2)

  const duplicate = mockRes()
  await handleTranslateCallback(callbackReq(), duplicate, deps)
  assert.equal(duplicate.statusCode, 200)
  assert.equal(fileCalls.length, 0)
  assert.equal(builds, 1)

  const late = mockRes()
  await handleTranslateCallback(mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: { formId: 'abc123', jobId: 'job-1', status: 'processing' },
  }), late, deps)
  assert.equal(sent(late).json.ignored, 'late processing')
  assert.equal((await store.get('abc123')).status, 'valid')

  const statusRes = mockRes()
  await handleTranslateStatus(mockReq({
    method: 'GET',
    url: '/api/ds160/translate/status?formId=abc123',
  }), statusRes, deps)
  const view = sent(statusRes).json
  assert.equal(view.status, 'valid')
  assert.equal(view.reviewText.includes('COHEN'), true)
  assert.equal(Object.hasOwn(view, 'translatorNotes'), false)
  assert.equal(JSON.stringify(view).includes('LEVI'), false)
  assert.equal(view.mondayUpload, '')
  assert.equal(view.pdfUrl, 'https://files.example/translation.pdf')
  assert.equal(view.pdfStatus, 'done')
})

test('a 20 minute timeout is stored as an error and a retry starts a new job', async () => {
  const now = Date.parse('2026-12-16T12:00:00.000Z')
  const store = memoryJobStore()
  await store.put({
    ...queuedJob(),
    startedAt: new Date(now - JOB_TIMEOUT_MS - 1000).toISOString(),
  })
  const res = mockRes()
  await handleTranslateStatus(mockReq({
    method: 'GET',
    url: '/api/ds160/translate/status?formId=abc123',
  }), res, baseDeps({ store, now: () => now }))
  assert.equal(sent(res).json.status, 'timeout')
  assert.equal((await store.get('abc123')).status, 'error')
  assert.equal((await store.get('abc123')).detail, 'timeout')

  const posts = []
  const started = sent(await postStart(baseDeps({
    store,
    now: () => now,
    fetch: async (url, init) => {
      posts.push(JSON.parse(init.body))
      return jsonResponse({ ok: true })
    },
  })))
  assert.equal(started.status, 200)
  assert.notEqual(started.json.jobId, 'job-1')
  assert.equal(posts.length, 1)

  const legacy = {
    status: 'validating',
    startedAt: new Date(now - 60 * 1000).toISOString(),
  }
  assert.equal(displayedStatus(legacy, now), 'timeout')
  const hidden = clientJobView({
    ...queuedJob(),
    status: 'valid',
    translatorNotes: [NOTE],
    reviewText: 'Surname: COHEN',
    warnings: [],
  }, now)
  assert.equal(Object.hasOwn(hidden, 'translatorNotes'), false)
  assert.equal(JSON.stringify(hidden).includes(NOTE), false)
})

test('a valid callback may arrive after a timeout', async () => {
  const store = memoryJobStore()
  await store.put({ ...queuedJob(), status: 'error', detail: 'timeout' })
  const res = mockRes()
  await handleTranslateCallback(callbackReq(), res, baseDeps({
    store,
    buildPdf: async () => Buffer.from('%PDF-1.4'),
    loadDocument: async () => null,
  }))
  assert.equal(res.statusCode, 200)
  assert.equal((await store.get('abc123')).status, 'valid')
  assert.equal((await store.get('abc123')).reviewText.includes('COHEN'), true)
})

test('approving before the PDF is ready uploads Monday once the PDF exists', async () => {
  const store = memoryJobStore()
  await store.put(queuedJob())
  let releasePdf
  const pdfGate = new Promise((resolve) => { releasePdf = resolve })
  const fileCalls = []
  const deps = baseDeps({
    store,
    fetch: async (url) => {
      if (String(url).endsWith('/v2/file')) {
        fileCalls.push(String(url))
        return jsonResponse({ data: { add_file_to_update: { id: '1' } } })
      }
      return jsonResponse({ data: { create_update: { id: '1234567890' } } })
    },
    buildPdf: async () => {
      await pdfGate
      return Buffer.from('%PDF-1.4')
    },
    loadDocument: async () => null,
  })
  const pending = handleTranslateCallback(callbackReq(), mockRes(), deps)
  let queued = null
  for (let attempt = 0; attempt < 50 && queued?.status !== 'valid'; attempt += 1) {
    queued = await store.get('abc123')
    if (queued?.status === 'valid') break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(queued.status, 'valid')
  assert.equal(queued.pdfStatus, 'pending')
  const retry = mockRes()
  await handleMondayRetry(mockReq({ body: { formId: 'abc123' } }), retry, deps)
  assert.equal(sent(retry).json.mondayUpload, 'pending')
  assert.equal((await store.get('abc123')).mondayUpload, 'requested')
  assert.equal(fileCalls.length, 0)
  releasePdf()
  await pending
  const ready = await store.get('abc123')
  assert.equal(ready.pdfStatus, 'done')
  assert.equal(ready.mondayUpload, 'requested')
  assert.equal(fileCalls.length, 0)
  const upload = mockRes()
  await handleMondayRetry(mockReq({ body: { formId: 'abc123' } }), upload, deps)
  assert.equal(fileCalls.length, 1)
  assert.equal(sent(upload).json.mondayUpload, 'done')
  assert.equal((await store.get('abc123')).mondayUpload, 'done')
})

test('Monday retry uploads the stored PDF again after a previous success', async () => {
  const store = memoryJobStore()
  await store.put({
    ...queuedJob(),
    status: 'valid',
    pdfKey: 'ds160/translations/abc123/job-1.pdf',
    pdfStatus: 'done',
    fileName: 'DS160_Translation_DanaCohenabc123.pdf',
    reviewText: 'Surname: COHEN',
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
  await handleMondayRetry(mockReq({ body: { formId: 'abc123' } }), again, baseDeps({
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
  assert.equal(sent(again).json.mondayUpload, 'done')
  assert.equal(files, 2)
})

function queuedJob() {
  return {
    formId: 'abc123',
    jobId: 'job-1',
    tokenHash: hashToken('token-1'),
    status: 'queued',
    startedAt: '2026-12-16T11:59:00.000Z',
    mondayItemId: '1234567890',
    applicantName: 'Dana Cohen',
    fileName: 'DS160_Translation_DanaCohenabc123.pdf',
    snapshot: {
      data: { firstNameEnglish: 'Dana', lastNameEnglish: 'Cohen' },
      documents: [{ field: 'passportScan', key: 'abc123/passport.jpg', fileName: 'passport.jpg', mimeType: 'image/jpeg' }],
      completeness: { isComplete: false, missingFields: [] },
    },
  }
}

function callbackReq() {
  return mockReq({
    headers: { authorization: 'Bearer token-1' },
    body: {
      formId: 'abc123',
      jobId: 'job-1',
      status: 'valid',
      sentAt: '2026-12-16T20:40:00+02:00',
      sections: [
        {
          title: 'WORK / EDUCATION / TRAINING',
          rows: [
            { label: 'Monthly Income in Local Currency (if employed)', value: '22000', type: 'money' },
            { label: 'Room', value: 'Room 4' },
          ],
        },
      ],
      reviewText: '# DS160_FORM_ID: abc123\nSurname: COHEN\nMonthly Income: 22000\n',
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
