/**
 * HTTP handlers for the async DS-160 translation job.
 * Start and status use the same staff Bearer token as the rest of the portal.
 * The callback is public and is authenticated only by the per-job token.
 */
import crypto from 'node:crypto'

import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { loadFormById } from './formStatusIndex.js'
import { getFormObject, putFormObject } from './formObjectStore.js'
import { uploadTranslationToMonday } from './ds160TranslateMonday.js'
import {
  applicantNameFromData,
  buildWebhookBody,
  clientJobView,
  currentJobKey,
  decodePdfBase64,
  hashToken,
  normalizeIssues,
  historyJobKey,
  intakeDocuments,
  memoryJobStore,
  planCallback,
  portalBaseUrl,
  reusableInFlightJob,
  safeFormId,
  safeJobId,
  tokenMatches,
  translateMode,
  TRANSLATE_SCHEMA,
  translatorNoteList,
} from './ds160TranslateJob.js'
import {
  getTranslationPdf,
  presignIntakeDocument,
  presignTranslationPdf,
  putTranslationPdf,
} from './ds160TranslateS3.js'
import { verifyRequest } from './verifyToken.js'

export { memoryJobStore }

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

function bearer(req) {
  const auth = String(req.headers?.authorization || req.headers?.Authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

async function readJson(req) {
  if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {}
  if (Buffer.isBuffer(req.body)) {
    const raw = req.body.toString('utf8')
    return raw ? JSON.parse(raw) : {}
  }
  if (req.body && typeof req.body === 'object') return req.body
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

function requestUrl(req) {
  return new URL(req.url || '/', 'http://localhost')
}

function logTransition(formId, jobId, status) {
  console.info(`[ds160-translate] formId=${formId} jobId=${jobId} status=${status}`)
}

async function readStoredJson(pathname) {
  const result = await getFormObject(pathname)
  if (!result || result.statusCode !== 200 || !result.stream) return null
  const text = Buffer.from(await new Response(result.stream).arrayBuffer()).toString('utf8')
  return JSON.parse(text)
}

export function formObjectJobStore() {
  return {
    async get(formId) {
      const key = currentJobKey(formId)
      if (!key) return null
      try {
        return await readStoredJson(key)
      } catch (err) {
        console.warn('[ds160-translate] job read failed', err?.message || err)
        return null
      }
    },
    async put(job) {
      const key = currentJobKey(job?.formId)
      if (!key) throw new Error('Invalid form id')
      const copy = { ...job }
      delete copy.callbackToken
      delete copy.payloadToken
      delete copy.pdfBase64
      const body = JSON.stringify(copy)
      await putFormObject(key, body, { allowOverwrite: true })
      const history = historyJobKey(job?.jobId)
      if (history) {
        try {
          await putFormObject(history, body, { allowOverwrite: true })
        } catch (err) {
          console.warn('[ds160-translate] history save failed', err?.message || err)
        }
      }
      return copy
    },
  }
}

function runtime(overrides = {}) {
  return {
    store: formObjectJobStore(),
    fetch: globalThis.fetch,
    now: () => Date.now(),
    authorize: verifyRequest,
    loadForm: loadFormById,
    presignDocument: presignIntakeDocument,
    putPdf: putTranslationPdf,
    getPdf: getTranslationPdf,
    presignPdf: presignTranslationPdf,
    uploadTranslationToMonday,
    env: process.env,
    ...overrides,
  }
}

async function postWebhook(url, secret, body, fetchImpl) {
  let status = 0
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      })
      status = res.status
      if (res.ok) return { ok: true, status }
      if (status < 500) return { ok: false, status }
    } catch {
      status = 0
    }
  }
  return { ok: false, status }
}

async function afterResponse(work, env) {
  if (env?.VERCEL) {
    try {
      const mod = await import('@vercel/functions')
      if (typeof mod.waitUntil === 'function') {
        mod.waitUntil(work())
        return
      }
    } catch (err) {
      console.warn('[ds160-translate] waitUntil unavailable', err?.message || err)
    }
  }
  await work()
}

export async function handleTranslateStart(req, res, overrides) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const auth = deps.authorize(req)
  if (!auth.ok) return json(res, auth.status, { error: auth.error })

  if (translateMode(deps.env) === 'openai') {
    return json(res, 200, { mode: 'openai' })
  }

  let input
  try {
    input = await readJson(req)
  } catch {
    return json(res, 400, { error: 'Invalid JSON body' })
  }
  const formId = safeFormId(input?.formId)
  if (!formId) return json(res, 400, { error: 'Missing form id' })

  const nowMs = deps.now()
  const force = input?.force === true
  const existing = await deps.store.get(formId)
  if (reusableInFlightJob(existing, nowMs, force)) {
    logTransition(formId, existing.jobId, existing.status)
    return json(res, 200, { jobId: existing.jobId, status: existing.status })
  }

  const webhookUrl = String(deps.env.DS160_TRANSLATE_WEBHOOK_URL || '').trim()
  const webhookSecret = String(deps.env.DS160_TRANSLATE_WEBHOOK_SECRET || '').trim()
  const origin = portalBaseUrl(deps.env)
  if (!webhookUrl || !webhookSecret) {
    return json(res, 503, { error: 'DS-160 translation webhook is not configured' })
  }
  if (!origin) return json(res, 503, { error: 'PORTAL_BASE_URL is not configured' })

  let loaded
  try {
    loaded = await deps.loadForm(formId)
  } catch (err) {
    console.warn('[ds160-translate] form load failed', err?.message || err)
    return json(res, 502, { error: 'Could not load the form' })
  }
  const envelope = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : null
  const data = envelope?.data && typeof envelope.data === 'object' ? envelope.data : null
  if (!data) return json(res, 404, { error: 'Form not found' })

  const documents = []
  try {
    for (const doc of intakeDocuments(envelope.s3Documents)) {
      const url = await deps.presignDocument(doc.key, { expiresIn: 3600 })
      documents.push({
        field: doc.field,
        url,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
      })
    }
  } catch (err) {
    console.warn('[ds160-translate] presign failed', err?.name || err?.code || 'error')
    return json(res, 502, { error: 'Could not prepare document links' })
  }

  const jobId = crypto.randomUUID()
  const callbackToken = crypto.randomBytes(32).toString('base64url')
  const payloadToken = crypto.randomBytes(32).toString('base64url')
  const mondayItemId = String(data.mondayItemId || '').trim()
  const built = buildWebhookBody({
    jobId,
    formId,
    applicantName: applicantNameFromData(data),
    mondayItemId,
    data,
    completeness: calculateCompleteness(data),
    documents,
    callbackUrl: `${origin}/api/ds160/translate/callback`,
    callbackToken,
    payloadUrl: `${origin}/api/ds160/translate/payload?formId=${encodeURIComponent(formId)}`,
    payloadToken,
  })

  const job = {
    formId,
    jobId,
    tokenHash: hashToken(callbackToken),
    payloadTokenHash: built.payloadSnapshot ? hashToken(payloadToken) : '',
    payloadSnapshot: built.payloadSnapshot,
    status: 'queued',
    startedAt: new Date(nowMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
    mondayItemId,
    schema: TRANSLATE_SCHEMA,
  }
  await deps.store.put(job)
  logTransition(formId, jobId, 'queued')

  const posted = await postWebhook(webhookUrl, webhookSecret, built.body, deps.fetch)
  if (!posted.ok) {
    const failed = {
      ...job,
      status: 'error',
      detail: `webhook ${posted.status}`,
      updatedAt: new Date(deps.now()).toISOString(),
    }
    await deps.store.put(failed)
    logTransition(formId, jobId, 'error')
    return json(res, 502, { jobId, status: 'error', detail: failed.detail })
  }
  return json(res, 200, { jobId, status: 'queued' })
}

async function applyMondayUpload(deps, job, pdfBytes) {
  const result = await deps.uploadTranslationToMonday(job, {
    fetchImpl: deps.fetch,
    getPdf: async () => pdfBytes,
    env: deps.env,
  })
  const current = await deps.store.get(job.formId)
  if (!current || current.jobId !== job.jobId || current.status !== 'valid') return
  const next = {
    ...current,
    mondayUpload: result.mondayUpload,
    mondayUploadError: result.error || '',
    updatedAt: new Date().toISOString(),
  }
  await deps.store.put(next)
  logTransition(job.formId, job.jobId, `monday ${result.mondayUpload}`)
}

export async function handleTranslateCallback(req, res, overrides) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  let body
  try {
    body = await readJson(req)
  } catch {
    return json(res, 400, { error: 'Invalid JSON body' })
  }
  const formId = safeFormId(body?.formId)
  if (!formId) return json(res, 404, { error: 'Unknown job' })
  const job = await deps.store.get(formId)
  if (!job) return json(res, 404, { error: 'Unknown job' })
  if (!tokenMatches(bearer(req), job.tokenHash)) return json(res, 401, { error: 'Unauthorized' })

  const plan = planCallback(job, body)
  if (plan.kind === 'ignore') return json(res, plan.httpStatus, plan.response)

  if (plan.patch.status !== 'valid') {
    const next = {
      ...job,
      ...plan.patch,
      updatedAt: new Date(deps.now()).toISOString(),
    }
    await deps.store.put(next)
    logTransition(formId, job.jobId, next.status)
    return json(res, 200, { ok: true })
  }

  const pdfBytes = decodePdfBase64(body.pdfBase64)
  if (!pdfBytes) {
    const next = {
      ...job,
      status: 'error',
      detail: 'invalid pdf',
      updatedAt: new Date(deps.now()).toISOString(),
    }
    await deps.store.put(next)
    logTransition(formId, job.jobId, 'error')
    return json(res, 200, { ok: true })
  }

  let pdfKey = ''
  try {
    pdfKey = await deps.putPdf(formId, job.jobId, pdfBytes)
  } catch (err) {
    console.warn('[ds160-translate] pdf store failed', err?.name || err?.code || 'error')
    return json(res, 500, { error: 'Could not store the PDF' })
  }

  const itemId = String(body.mondayItemId || job.mondayItemId || '').trim()
  const notes = translatorNoteList(body.translatorNotes)
  const next = {
    ...job,
    status: 'valid',
    pdfKey,
    fileName: String(body.fileName || '').slice(0, 180),
    translated: String(body.translated || ''),
    answerSheet: body.answerSheet && typeof body.answerSheet === 'object' ? body.answerSheet : null,
    warnings: normalizeIssues(body.warnings),
    translatorNotes: notes,
    mondayItemId: itemId,
    mondayItemUrl: typeof body.mondayItemUrl === 'string' ? body.mondayItemUrl : '',
    applicantName: typeof body.applicantName === 'string' ? body.applicantName : (job.applicantName || ''),
    mondayUpload: itemId ? 'pending' : 'skipped',
    mondayUploadError: itemId ? '' : 'no Monday item linked',
    updatedAt: new Date(deps.now()).toISOString(),
  }
  delete next.pdfBase64
  await deps.store.put(next)
  logTransition(formId, job.jobId, 'valid')

  const upload = () => applyMondayUpload(deps, next, pdfBytes)
  if (deps.env.VERCEL) {
    json(res, 200, { ok: true })
    await afterResponse(upload, deps.env)
    return undefined
  }
  await afterResponse(upload, deps.env)
  return json(res, 200, { ok: true })
}

export async function handleTranslateStatus(req, res, overrides) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const auth = deps.authorize(req)
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  const formId = safeFormId(requestUrl(req).searchParams.get('formId'))
  if (!formId) return json(res, 400, { error: 'Missing form id' })
  const job = await deps.store.get(formId)
  if (!job) return json(res, 200, clientJobView(null))
  let pdfUrl = ''
  if (job.status === 'valid' && job.pdfKey) {
    try {
      pdfUrl = await deps.presignPdf(job.pdfKey, { expiresIn: 3600 })
    } catch (err) {
      console.warn('[ds160-translate] pdf link failed', err?.name || err?.code || 'error')
    }
  }
  return json(res, 200, clientJobView(job, deps.now(), { pdfUrl }))
}

export async function handleTranslatePayload(req, res, overrides) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const formId = safeFormId(requestUrl(req).searchParams.get('formId'))
  if (!formId) return json(res, 404, { error: 'Unknown job' })
  const job = await deps.store.get(formId)
  if (!job?.payloadTokenHash || !job.payloadSnapshot) return json(res, 404, { error: 'Unknown job' })
  if (!tokenMatches(bearer(req), job.payloadTokenHash)) return json(res, 401, { error: 'Unauthorized' })
  const jobId = safeJobId(requestUrl(req).searchParams.get('jobId'))
  if (jobId && jobId !== job.jobId) return json(res, 404, { error: 'Unknown job' })
  return json(res, 200, job.payloadSnapshot)
}

export async function handleMondayRetry(req, res, overrides) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const auth = deps.authorize(req)
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  let input
  try {
    input = await readJson(req)
  } catch {
    return json(res, 400, { error: 'Invalid JSON body' })
  }
  const formId = safeFormId(input?.formId)
  if (!formId) return json(res, 400, { error: 'Missing form id' })
  const job = await deps.store.get(formId)
  if (!job || job.status !== 'valid' || !job.pdfKey) return json(res, 404, { error: 'No translation PDF' })
  if (job.mondayUpload === 'done') {
    return json(res, 200, { mondayUpload: 'done', mondayUploadError: '' })
  }

  let itemId = String(job.mondayItemId || '').trim()
  try {
    const loaded = await deps.loadForm(formId)
    const fromForm = String(loaded?.payload?.data?.mondayItemId || '').trim()
    if (fromForm) itemId = fromForm
  } catch {
    /* keep the id stored on the job */
  }
  const next = { ...job, mondayItemId: itemId, mondayUpload: itemId ? 'pending' : 'skipped' }
  let pdfBytes = null
  try {
    pdfBytes = await deps.getPdf(job.pdfKey)
  } catch (err) {
    console.warn('[ds160-translate] pdf read failed', err?.name || err?.code || 'error')
  }
  if (!pdfBytes?.length) {
    const failed = { ...next, mondayUpload: 'failed', mondayUploadError: 'PDF is missing from storage' }
    await deps.store.put(failed)
    return json(res, 502, { mondayUpload: 'failed', mondayUploadError: failed.mondayUploadError })
  }
  const result = await deps.uploadTranslationToMonday(next, {
    fetchImpl: deps.fetch,
    getPdf: async () => pdfBytes,
    env: deps.env,
  })
  const saved = {
    ...next,
    mondayUpload: result.mondayUpload,
    mondayUploadError: result.error || '',
    updatedAt: new Date(deps.now()).toISOString(),
  }
  await deps.store.put(saved)
  logTransition(formId, job.jobId, `monday ${result.mondayUpload}`)
  const http = result.mondayUpload === 'failed' ? 502 : 200
  return json(res, http, { mondayUpload: result.mondayUpload, mondayUploadError: result.error || '' })
}
