/**
 * HTTP handlers for the async DS-160 translation job (contract v2).
 * Start and status use the same staff Bearer token as the rest of the portal.
 * The job GET and the callback are public and are authenticated only by the per-job token.
 */
import crypto from 'node:crypto'

import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { omitInactivePreviousVisa, withoutInactiveVisaScan } from '../src/lib/previousVisaIntake.js'
import { buildTranslationFingerprint } from '../src/lib/translationCache.js'
import { loadFormById, loadFormByPathname, saveFormPayload, setTranslationRunning } from './formStatusIndex.js'
import { pathnameMatchesFormId } from './ds160SubmittedPdfs.js'
import { resolveApplicantPostalCodes } from './applicantPostalCode.js'
import { resolvePortalInstitutionStreets } from './institutionAddresses.js'
import { getFormObject, putFormObject } from './formObjectStore.js'
import { uploadTranslationToMonday } from './ds160TranslateMonday.js'
import { portalMondayLink } from './grokMondayUpload.js'
import { familyParentFormId } from './mondayTarget.js'
import { gateStageDispatch } from './flowConfig.js'
import { buildReviewPdf } from './ds160ReviewPdf.js'
import { fetchS3FormDocumentBytes } from './s3FormDocuments.js'
import {
  applicantNameFromData,
  clientJobView,
  currentJobKey,
  hashToken,
  historyJobKey,
  intakeSnapshot,
  jobTimedOut,
  memoryJobStore,
  normalizeIssues,
  normalizeSections,
  planCallback,
  portalBaseUrl,
  reusableInFlightJob,
  safeFormId,
  safeJobId,
  tokenMatches,
  translateMode,
  translationPdfFileName,
  translatorNoteList,
  webhookBody,
} from './ds160TranslateJob.js'
import {
  getTranslationPdf,
  presignIntakeDocument,
  presignTranslationPdf,
  putTranslationPdf,
} from './ds160TranslateS3.js'
import { appendConfirmedLogicalWarnings } from './ds160LogicalWarnings.js'
import { shadowQueueDispatch } from './shadowQueue.js'
import { beginDispatchOperation, withOperationFields } from './operationContract.js'
import { shadowTranslateStatus } from './shadowWrite.js'
import { authorizeStaffRequest } from './staffAuthorize.js'
import { assignOnTranslate, withAgentEmail } from './formAssignment.js'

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

export function jobIdFromRequest(req) {
  const queryId = safeJobId(req.query?.jobId)
  if (queryId) return queryId
  const parts = requestUrl(req).pathname.split('/').filter(Boolean)
  const idx = parts.lastIndexOf('jobs')
  if (idx >= 0) return safeJobId(decodeURIComponent(parts[idx + 1] || ''))
  return ''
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

function cleanStoredJob(job) {
  const copy = { ...job }
  delete copy.callbackToken
  delete copy.payloadToken
  delete copy.jobToken
  delete copy.pdfBase64
  return copy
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
    async getByJobId(jobId) {
      const key = historyJobKey(jobId)
      if (!key) return null
      try {
        return await readStoredJson(key)
      } catch (err) {
        console.warn('[ds160-translate] job history read failed', err?.message || err)
        return null
      }
    },
    async put(job) {
      const key = currentJobKey(job?.formId)
      if (!key) throw new Error('Invalid form id')
      const copy = cleanStoredJob(job)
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

async function defaultLoadDocument(doc) {
  const loaded = await fetchS3FormDocumentBytes(doc?.key)
  if (!loaded?.bytes?.length) return null
  return {
    bytes: loaded.bytes,
    mimeType: loaded.contentType || doc.mimeType,
    fileName: doc.fileName || loaded.fileName,
  }
}

function runtime(overrides = {}) {
  return {
    store: formObjectJobStore(),
    fetch: globalThis.fetch,
    now: () => Date.now(),
    authorize: (req) => authorizeStaffRequest(req, 'translate'),
    loadForm: async (formId, pathname) => (
      pathname ? loadFormByPathname(pathname, formId) : loadFormById(formId)
    ),
    saveForm: saveFormPayload,
    resolvePostal: resolveApplicantPostalCodes,
    resolveInstitutionStreets: resolvePortalInstitutionStreets,
    presignDocument: presignIntakeDocument,
    putPdf: putTranslationPdf,
    getPdf: getTranslationPdf,
    presignPdf: presignTranslationPdf,
    uploadTranslationToMonday,
    setTranslationRunning,
    buildPdf: buildReviewPdf,
    loadDocument: defaultLoadDocument,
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

function translationIsRunning(status) {
  return status === 'queued' || status === 'processing'
}

function translationPathMatchesForm(pathname, formId) {
  if (!pathname || pathname.length > 500 || pathname.includes('..')) return false
  if (!pathname.startsWith('forms/') || !pathname.endsWith('.json')) return false
  return pathnameMatchesFormId(pathname, formId) || pathname === `forms/${formId}.json`
}

async function syncTranslationRunning(deps, formId, status) {
  if (typeof deps.setTranslationRunning !== 'function') return
  try {
    await deps.setTranslationRunning(formId, translationIsRunning(status))
  } catch (err) {
    console.warn('[ds160-translate] running flag failed', err?.message || err)
  }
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

function completenessFor(envelope, data) {
  const given = envelope?.completeness
  if (given && typeof given === 'object') return given
  try {
    return calculateCompleteness(data)
  } catch (err) {
    console.warn('[ds160-translate] completeness failed', err?.message || err)
    return null
  }
}

/** Public: guests and staff both need this before they edit, and it only names the mode. */
export function handleTranslateMode(req, res, overrides) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  return json(res, 200, { mode: translateMode(deps.env) })
}

export async function handleTranslateStart(req, res, overrides) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const auth = await Promise.resolve(deps.authorize(req))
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
  const requestedPath = typeof input?.pathname === 'string' ? input.pathname.trim() : ''
  if (requestedPath && !translationPathMatchesForm(requestedPath, formId)) {
    return json(res, 400, { error: 'Invalid form pathname' })
  }

  const stageGate = await gateStageDispatch('translation', { retry: input?.force === true })
  if (!stageGate.ok) return json(res, stageGate.status, stageGate.body)

  const nowMs = deps.now()
  const force = input?.force === true
  const existing = await deps.store.get(formId)
  if (reusableInFlightJob(existing, nowMs, force)) {
    logTransition(formId, existing.jobId, existing.status)
    await syncTranslationRunning(deps, formId, existing.status)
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
    loaded = await deps.loadForm(formId, requestedPath || undefined)
  } catch (err) {
    console.warn('[ds160-translate] form load failed', err?.message || err)
    return json(res, 502, { error: 'Could not load the form' })
  }
  const envelope = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : null
  let data = envelope?.data && typeof envelope.data === 'object' ? envelope.data : null
  if (!data) return json(res, 404, { error: 'Form not found' })

  const postal = await deps.resolvePostal(data, String(deps.env.OPENAI_API_KEY || '').trim(), {
    log: (message) => console.log('[ds160-translate]', message),
  })
  if (postal?.data && typeof postal.data === 'object') data = postal.data
  if (postal?.changed && loaded.pathname) {
    envelope.data = data
    await deps.saveForm(loaded.pathname, envelope)
  }

  const streets = await deps.resolveInstitutionStreets(data, String(deps.env.OPENAI_API_KEY || '').trim(), {
    log: (message) => console.log('[ds160-translate]', message),
  })
  if (streets?.data && typeof streets.data === 'object') data = streets.data
  if (streets?.changed && loaded.pathname) {
    envelope.data = data
    await deps.saveForm(loaded.pathname, envelope)
  }

  const jobId = crypto.randomUUID()
  const jobToken = crypto.randomBytes(32).toString('base64url')
  const applicantName = applicantNameFromData(data)
  let mondayItemId = familyParentFormId(data) ? '' : String(data.mondayItemId || '').trim()
  try {
    const linked = await portalMondayLink(formId, { loadForm: deps.loadForm })
    mondayItemId = linked.mondayItemId
  } catch (err) {
    console.warn('[ds160-translate] monday link failed', err?.message || err)
  }
  const snapshot = intakeSnapshot(data, envelope.s3Documents, completenessFor(envelope, data))
  const fingerprint = buildTranslationFingerprint(data, envelope.s3Documents || [], {})
  snapshot.data = omitInactivePreviousVisa(snapshot.data)
  snapshot.documents = withoutInactiveVisaScan(snapshot.documents, data)
  if (auth.user) {
    try {
      await assignOnTranslate(formId, auth.user)
    } catch (err) {
      console.warn('[ds160-translate] assignment skipped', err?.message || err)
    }
  }
  const translateOperation = await beginDispatchOperation({
    kind: 'translate',
    formId,
    applicantName,
  })
  const body = await withAgentEmail(withOperationFields(webhookBody({
    jobId,
    formId,
    applicantName,
    callbackUrl: `${origin}/api/ds160/translate/callback`,
    jobUrl: `${origin}/api/ds160/translate/jobs/${jobId}`,
    jobToken,
  }), translateOperation), formId)

  const job = {
    formId,
    jobId,
    tokenHash: hashToken(jobToken),
    status: 'queued',
    startedAt: new Date(nowMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
    mondayItemId,
    applicantName,
    snapshot,
    fingerprint,
    fileName: translationPdfFileName(applicantName, formId),
  }
  await deps.store.put(job)
  logTransition(formId, jobId, 'queued')
  await syncTranslationRunning(deps, formId, 'queued')

  const posted = await postWebhook(webhookUrl, webhookSecret, body, deps.fetch)
  if (!posted.ok) {
    const failed = {
      ...job,
      status: 'error',
      detail: `webhook ${posted.status}`,
      updatedAt: new Date(deps.now()).toISOString(),
    }
    await deps.store.put(failed)
    logTransition(formId, jobId, 'error')
    await syncTranslationRunning(deps, formId, 'error')
    return json(res, 502, { jobId, status: 'error', detail: failed.detail })
  }
  await shadowQueueDispatch({
    kind: 'translate',
    formId,
    applicantName,
    operationId: translateOperation.operationId,
    attempt: translateOperation.attempt,
  })
  return json(res, 200, { jobId, status: 'queued' })
}

async function documentBinaries(deps, documents) {
  const out = []
  for (const doc of Array.isArray(documents) ? documents : []) {
    try {
      const loaded = await deps.loadDocument(doc)
      if (!loaded?.bytes?.length) continue
      out.push({
        field: doc.field,
        fileName: loaded.fileName || doc.fileName,
        mimeType: loaded.mimeType || doc.mimeType,
        bytes: loaded.bytes,
      })
    } catch (err) {
      console.warn('[ds160-translate] document read failed', doc?.field || '', err?.message || err)
    }
  }
  return out
}

async function finishValidJob(deps, job) {
  let pdfBytes = null
  try {
    const documents = await documentBinaries(deps, job.snapshot?.documents)
    pdfBytes = await deps.buildPdf({
      applicantName: job.applicantName || '',
      formId: job.formId,
      generatedAt: new Date(deps.now()).toLocaleDateString('en-GB'),
      sections: job.sections || [],
      documents,
    })
    const pdfKey = await deps.putPdf(job.formId, job.jobId, pdfBytes)
    const current = await deps.store.get(job.formId)
    if (!current || current.jobId !== job.jobId || current.status !== 'valid') return
    const again = await deps.store.get(job.formId)
    const mondayRequested = again?.mondayUpload === 'requested' || again?.mondayUpload === 'pending'
    const saved = {
      ...current,
      pdfKey,
      pdfStatus: 'done',
      fileName: current.fileName || translationPdfFileName(current.applicantName, current.formId),
      mondayItemId: again?.mondayItemId || current.mondayItemId,
      mondayUpload: mondayRequested ? again.mondayUpload : (current.mondayUpload || ''),
      updatedAt: new Date(deps.now()).toISOString(),
    }
    await deps.store.put(saved)
    logTransition(job.formId, job.jobId, 'pdf done')
  } catch (err) {
    console.warn('[ds160-translate] pdf build failed', err?.message || err)
    const current = await deps.store.get(job.formId)
    if (!current || current.jobId !== job.jobId || current.status !== 'valid') return
    await deps.store.put({
      ...current,
      pdfStatus: 'failed',
      updatedAt: new Date(deps.now()).toISOString(),
    })
    logTransition(job.formId, job.jobId, 'pdf failed')
  }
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
  const jobId = safeJobId(body?.jobId)
  const formId = safeFormId(body?.formId)
  const found = jobId ? await deps.store.getByJobId(jobId) : null
  const job = found || (formId ? await deps.store.get(formId) : null)
  if (!job) return json(res, 404, { error: 'Unknown job' })
  if (!tokenMatches(bearer(req), job.tokenHash)) return json(res, 401, { error: 'Unauthorized' })

  const current = await deps.store.get(job.formId)
  if (!current || current.jobId !== String(body?.jobId || '')) {
    return json(res, 200, { ignored: 'stale job' })
  }

  const plan = planCallback(current, body)
  if (plan.kind === 'ignore') return json(res, plan.httpStatus, plan.response)

  if (plan.patch.status !== 'valid') {
    const next = {
      ...current,
      ...plan.patch,
      updatedAt: new Date(deps.now()).toISOString(),
    }
    await deps.store.put(next)
    logTransition(current.formId, current.jobId, next.status)
    await syncTranslationRunning(deps, current.formId, next.status)
    await shadowTranslateStatus({ formId: current.formId, status: next.status })
    return json(res, 200, { ok: true })
  }

  const itemId = String(body.mondayItemId || current.mondayItemId || '').trim()
  const next = {
    ...current,
    status: 'valid',
    sections: normalizeSections(body.sections),
    reviewText: appendConfirmedLogicalWarnings(String(body.reviewText || ''), current.snapshot?.data),
    warnings: normalizeIssues(body.warnings),
    translatorNotes: translatorNoteList(body.translatorNotes),
    pdfStatus: 'pending',
    fileName: current.fileName || translationPdfFileName(current.applicantName, current.formId),
    mondayItemId: itemId,
    mondayUpload: '',
    mondayUploadError: '',
    updatedAt: new Date(deps.now()).toISOString(),
  }
  await deps.store.put(next)
  logTransition(current.formId, current.jobId, 'valid')
  await syncTranslationRunning(deps, current.formId, 'valid')
  await shadowTranslateStatus({ formId: current.formId, status: 'valid' })

  const finish = () => finishValidJob(deps, next)
  if (deps.env.VERCEL) {
    json(res, 200, { ok: true })
    await afterResponse(finish, deps.env)
    return undefined
  }
  await afterResponse(finish, deps.env)
  return json(res, 200, { ok: true })
}

async function persistTimeout(deps, job) {
  if (!job || !jobTimedOut(job, deps.now())) return job
  if (job.status === 'error' && job.detail === 'timeout') return job
  const next = {
    ...job,
    status: 'error',
    detail: 'timeout',
    updatedAt: new Date(deps.now()).toISOString(),
  }
  await deps.store.put(next)
  logTransition(job.formId, job.jobId, 'error')
  await syncTranslationRunning(deps, job.formId, 'error')
  return next
}

export async function handleTranslateStatus(req, res, overrides) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const auth = await Promise.resolve(deps.authorize(req))
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  const formId = safeFormId(requestUrl(req).searchParams.get('formId'))
  if (!formId) return json(res, 400, { error: 'Missing form id' })
  let job = await deps.store.get(formId)
  if (!job) return json(res, 200, clientJobView(null))
  job = await persistTimeout(deps, job)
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

export async function handleTranslateJob(req, res, overrides) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const jobId = jobIdFromRequest(req)
  if (!jobId) return json(res, 404, { error: 'Unknown job' })
  const job = await deps.store.getByJobId(jobId)
  if (!job) return json(res, 404, { error: 'Unknown job' })
  if (!tokenMatches(bearer(req), job.tokenHash)) return json(res, 401, { error: 'Unauthorized' })
  const current = await deps.store.get(job.formId)
  if (!current || current.jobId !== jobId) return json(res, 410, { error: 'Stale job' })

  const documents = []
  try {
    for (const doc of current.snapshot?.documents || []) {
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
    return json(res, 500, { error: 'Could not prepare document links' })
  }
  return json(res, 200, {
    data: current.snapshot?.data || {},
    documents,
    completeness: current.snapshot?.completeness || null,
  })
}

export async function handleMondayRetry(req, res, overrides) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const deps = runtime(overrides)
  const auth = await Promise.resolve(deps.authorize(req))
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  let input
  try {
    input = await readJson(req)
  } catch {
    return json(res, 400, { error: 'Invalid JSON body' })
  }
  const formId = safeFormId(input?.formId)
  if (!formId) return json(res, 400, { error: 'Missing form id' })
  const stageGate = await gateStageDispatch('monday', {
    retry: input?.retry === true,
    automatic: input?.automatic === true && input?.retry !== true,
  })
  if (!stageGate.ok) {
    if (stageGate.silent) return json(res, 200, { mondayUpload: 'skipped', mondayUploadError: '' })
    return json(res, stageGate.status, stageGate.body)
  }
  const job = await deps.store.get(formId)
  if (!job || job.status !== 'valid') return json(res, 404, { error: 'No translation PDF' })
  let itemId = String(job.mondayItemId || '').trim()
  try {
    const linked = await portalMondayLink(formId, { loadForm: deps.loadForm })
    if (linked.mondayItemId) itemId = linked.mondayItemId
    else if (familyParentFormId(linked.form?.payload?.data)) itemId = ''
  } catch {
    /* keep the id stored on the job */
  }
  const fresh = await deps.store.get(formId)
  const current = fresh && fresh.jobId === job.jobId ? fresh : job
  if (!current.pdfKey) {
    if (current.pdfStatus !== 'pending') return json(res, 404, { error: 'No translation PDF' })
    await deps.store.put({
      ...current,
      mondayItemId: itemId || current.mondayItemId,
      mondayUpload: 'requested',
      mondayUploadError: '',
      updatedAt: new Date(deps.now()).toISOString(),
    })
    const after = await deps.store.get(formId)
    if (!after?.pdfKey) return json(res, 200, { mondayUpload: 'pending', mondayUploadError: '' })
    return uploadStoredTranslation(deps, res, after, itemId || after.mondayItemId)
  }

  return uploadStoredTranslation(deps, res, current, itemId)
}

async function uploadStoredTranslation(deps, res, job, itemId) {
  const next = {
    ...job,
    mondayItemId: itemId || job.mondayItemId,
    mondayUpload: (itemId || job.mondayItemId) ? 'pending' : 'skipped',
  }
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
  logTransition(job.formId, job.jobId, `monday ${result.mondayUpload}`)
  const http = result.mondayUpload === 'failed' ? 502 : 200
  return json(res, http, { mondayUpload: result.mondayUpload, mondayUploadError: result.error || '' })
}
