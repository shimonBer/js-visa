import { GROK_FILL_STATUSES, normalizeFillStatus } from './applicantFillStatus.js'
import { submittedPdfsFromDocuments } from './ds160SubmittedPdfs.js'
import { getFormObject } from './formObjectStore.js'
import { loadFormById, readApplicantFillStatus, saveFormPayload, setApplicantFillStatus, setApplicantI94Status, setApplicantPaymentStatus, setApplicantSignupStatus } from './formStatusIndex.js'
import { portalMondayLink, uploadGrokPdfToMonday } from './grokMondayUpload.js'
import { authorizeStaffRequest } from './staffAuthorize.js'
import { withAgentEmail } from './formAssignment.js'
import { gateStageDispatch, getFlowConfig, isStageEnabled } from './flowConfig.js'
import { shadowQueueDispatch } from './shadowQueue.js'
import { beginDispatchOperation, guardOperationStatus, readOperationStatus, withOperationFields } from './operationContract.js'
import { missingFieldsInReviewText, MISSING_REVIEW_ERROR } from './ds160ReviewGate.js'
import {
  buildGrokFillPackage,
  buildGrokI94Package,
  grokSignupWebhookPost,
  GROK_I94_PAYLOAD_FILE,
  GROK_I94_RESULT_FILE,
  GROK_PAYLOAD_FILE,
  GROK_PDF_MAX_BYTES,
  normalizeI94History,
  verifyGrokCallbackToken,
  verifyGrokI94PayloadToken,
  verifyGrokI94ResultToken,
  verifyGrokI94StatusToken,
  verifyGrokPayloadToken,
  verifyGrokSignupStatusToken,
  verifyGrokStatusToken,
} from './grokBotFill.js'
import {
  applicationIdFromPdfBytes,
  buildVisaAccountPost,
  cleanVisaUsername,
  exactVisaCredential,
  normalizeVisaSecurityQuestions,
  reportVisaAccountUsername,
  verifyVisaAccountPayloadToken,
  verifyVisaAccountStatusToken,
  visaAccountCredentialsPresent,
} from './visaAccount.js'
import {
  missingPostalDispatchError,
  resolveApplicantPostalCodes,
} from './applicantPostalCode.js'
import { applicantMailingPostalCode } from './postalCode.js'
import {
  buildVisaPaymentPost,
  verifyVisaPaymentStatusToken,
} from './visaPayment.js'

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  return JSON.parse(raw)
}

async function readBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function callbackOrigin(req) {
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  return host ? `${proto}://${host}` : ''
}

function bearerToken(req) {
  const auth = String(req.headers?.authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

/** Portal card only. A Monday id on the request body is not the writer. */
async function mondayLinkForPackage(formId) {
  try {
    const link = await portalMondayLink(formId)
    return { mondayItemId: link.mondayItemId, mondayItemUrl: link.mondayItemUrl }
  } catch (err) {
    console.warn('[grok monday] portal link', err?.message || err)
    return { mondayItemId: '', mondayItemUrl: '' }
  }
}

/**
 * POST /api/upload?grok=fill
 * Body: { formId, reviewText, firstName, lastName }
 * Stores the full review, then posts only a pointer to the webhook.
 * @param {Function} storeFormUpload
 */
export async function handleGrokFill(req, res, storeFormUpload) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { started: false, error: 'Method not allowed' })
  }

  const auth = await authorizeStaffRequest(req, 'fillDS160')
  if (!auth.ok) return json(res, auth.status, { started: false, error: auth.error })

  const webhookUrl = process.env.JVISA_WEBHOOK_URL?.trim()
  const webhookSecret = process.env.JVISA_WEBHOOK_SECRET?.trim()
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!webhookUrl || !webhookSecret || !secret) {
    return json(res, 503, { started: false, error: 'Grok Bot is not configured' })
  }

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { started: false, error: 'Invalid JSON body' })
  }

  const missingFields = missingFieldsInReviewText(input.reviewText)
  if (missingFields.length) {
    return json(res, 400, { started: false, error: MISSING_REVIEW_ERROR, missingFields })
  }

  const monday = await mondayLinkForPackage(input.formId)
  const built = buildGrokFillPackage({
    formId: input.formId,
    reviewText: input.reviewText,
    firstName: input.firstName,
    lastName: input.lastName,
    publicOrigin: callbackOrigin(req),
    secret,
    mondayItemId: monday.mondayItemId,
    mondayItemUrl: monday.mondayItemUrl,
  })
  if (!built.ok) {
    return json(res, 400, {
      started: false,
      error: built.error,
      ...(built.missingFields ? { missingFields: built.missingFields } : {}),
    })
  }

  const stageGate = await gateStageDispatch('ds-160', { retry: input?.retry === true })
  if (!stageGate.ok) return json(res, stageGate.status, { started: false, ...stageGate.body })

  const saved = await storeFormUpload({
    formId: built.stored.formId,
    fileName: GROK_PAYLOAD_FILE,
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify(built.stored)),
  })
  if (!saved.ok) {
    return json(res, saved.status === 400 ? 500 : saved.status, { started: false, error: 'Could not store the DS-160 review' })
  }

  const operation = await beginDispatchOperation({
    kind: 'ds160',
    formId: built.post.formId,
    applicantName: built.post.applicantName,
  })
  const fillPost = withOperationFields(built.post, operation)

  try {
    const grok = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${webhookSecret}`,
      },
      body: JSON.stringify(await withAgentEmail(fillPost, fillPost.formId)),
      signal: AbortSignal.timeout(20_000),
    })
    if (!grok.ok) {
      console.error('[grok-bot-fill] webhook rejected', grok.status)
      return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
    }
    await shadowQueueDispatch({
      kind: 'ds160',
      formId: built.post.formId,
      applicantName: built.post.applicantName,
      operationId: operation.operationId,
      attempt: operation.attempt,
    })
    return json(res, 200, { started: true })
  } catch (err) {
    console.error('[grok-bot-fill] webhook failed', err?.message || err)
    return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
  }
}

/**
 * POST /api/upload?grok=signup
 * Body: { formId, reviewText, firstName, lastName }
 * Posts task "signup" so only the US sign-up bot runs again.
 */
export async function handleGrokSignup(req, res, storeFormUpload) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { started: false, error: 'Method not allowed' })
  }

  const auth = await authorizeStaffRequest(req, 'embassyRegister')
  if (!auth.ok) return json(res, auth.status, { started: false, error: auth.error })

  const webhookUrl = process.env.JVISA_WEBHOOK_URL?.trim()
  const webhookSecret = process.env.JVISA_WEBHOOK_SECRET?.trim()
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!webhookUrl || !webhookSecret || !secret) {
    return json(res, 503, { started: false, error: 'Grok Bot is not configured' })
  }

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { started: false, error: 'Invalid JSON body' })
  }

  const monday = await mondayLinkForPackage(input.formId)
  const built = buildGrokFillPackage({
    formId: input.formId,
    reviewText: input.reviewText,
    firstName: input.firstName,
    lastName: input.lastName,
    publicOrigin: callbackOrigin(req),
    secret,
    mondayItemId: monday.mondayItemId,
    mondayItemUrl: monday.mondayItemUrl,
  })
  if (!built.ok) return json(res, 400, { started: false, error: built.error })
  const signupOperation = await beginDispatchOperation({
    kind: 'visa_account',
    formId: built.post.formId,
    applicantName: built.post.applicantName,
  })
  const post = withOperationFields(grokSignupWebhookPost(built.post), signupOperation)

  const stageGate = await gateStageDispatch('signup', { retry: input?.retry === true })
  if (!stageGate.ok) return json(res, stageGate.status, { started: false, ...stageGate.body })

  const saved = await storeFormUpload({
    formId: built.stored.formId,
    fileName: GROK_PAYLOAD_FILE,
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify(built.stored)),
  })
  if (!saved.ok) {
    return json(res, saved.status === 400 ? 500 : saved.status, { started: false, error: 'Could not store the DS-160 review' })
  }

  try {
    const grok = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${webhookSecret}`,
      },
      body: JSON.stringify(await withAgentEmail(post, post.formId)),
      signal: AbortSignal.timeout(20_000),
    })
    if (!grok.ok) {
      console.error('[grok-signup] webhook rejected', grok.status)
      return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
    }
  } catch (err) {
    console.error('[grok-signup] webhook failed', err?.message || err)
    return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
  }

  await shadowQueueDispatch({
    kind: 'visa_account',
    formId: post.formId,
    applicantName: post.applicantName,
    operationId: signupOperation.operationId,
    attempt: signupOperation.attempt,
  })

  const stamped = await setApplicantSignupStatus(post.formId, 'querying_request', { restart: true })
  if (!stamped.ok) console.warn('[grok-signup] status', stamped.error || stamped.status)
  return json(res, 200, { started: true })
}

/**
 * GET /api/upload?grok=payload&formId=
 * Authorization: Bearer <payloadToken>
 * @param {Function} readFormUpload
 */
export async function handleGrokPayload(req, res, readFormUpload) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }

  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { error: 'Grok Bot is not configured' })

  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const formId = String(requestUrl.searchParams.get('formId') || '').trim()
  const check = verifyGrokPayloadToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { error: check.error })

  const loaded = await readFormUpload({ formId, fileName: GROK_PAYLOAD_FILE })
  if (!loaded.ok) {
    const status = loaded.status === 404 ? 404 : loaded.status
    return json(res, status, { error: status === 404 ? 'DS-160 review not found' : 'Could not load the DS-160 review' })
  }

  let stored
  try {
    stored = JSON.parse(loaded.body.toString('utf8'))
  } catch {
    return json(res, 500, { error: 'Stored DS-160 review is unreadable' })
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end()
    return
  }
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'private, no-store')
  res.end(JSON.stringify(stored))
}

/**
 * POST /api/upload?grok=status
 * Body: { formId, status: "querying_request" | "starting_request" | "finished_success" | "finished_failure", detail? }
 * Authorization: Bearer <statusToken from the payload>
 */
export async function handleGrokStatus(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Invalid JSON body' })
  }

  const formId = String(input.formId || '').trim()
  const status = normalizeFillStatus(input.status)
  if (!GROK_FILL_STATUSES.includes(status)) {
    return json(res, 400, {
      ok: false,
      error: 'Status must be querying_request, starting_request, finished_success, or finished_failure',
    })
  }
  const check = verifyGrokStatusToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })

  const stale = await guardOperationStatus({ operationId: input.operationId, formId, kind: 'ds160', status })
  if (stale) return json(res, stale.status, stale.body)

  const detail = String(input.detail || input.reason || input.error || '').trim()
  const saved = await setApplicantFillStatus(formId, status, { detail })
  if (!saved.ok) return json(res, saved.status || 500, { ok: false, error: saved.error || 'Could not update status' })
  return json(res, 200, { ok: true, fillStatus: saved.fillStatus, unchanged: Boolean(saved.unchanged) })
}

/**
 * POST /api/upload?grok=signup-status
 * Body: { formId, status: "querying_request" | "starting_request" | "finished_success" | "finished_failure", detail? }
 * Authorization: Bearer <signup status token from the webhook body>
 */
export async function handleGrokSignupStatus(req, res, overrides = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Invalid JSON body' })
  }

  const formId = String(input.formId || '').trim()
  const status = normalizeFillStatus(input.status)
  if (!GROK_FILL_STATUSES.includes(status)) {
    return json(res, 400, {
      ok: false,
      error: 'Status must be querying_request, starting_request, finished_success, or finished_failure',
    })
  }
  const check = verifyGrokSignupStatusToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })

  const stale = await guardOperationStatus({ operationId: input.operationId, formId, kind: 'visa_account', status })
  if (stale) return json(res, stale.status, stale.body)

  const detail = String(input.detail || input.reason || input.error || '').trim()
  const setStatus = overrides.setStatus || setApplicantSignupStatus
  const saved = await setStatus(formId, status, { detail })
  if (!saved.ok) return json(res, saved.status || 500, { ok: false, error: saved.error || 'Could not update status' })
  if (status === 'finished_success' && saved.signupStatus === 'finished_success') {
    await startPaymentAfterSuccessfulSignup(req, formId, overrides)
  }
  return json(res, 200, { ok: true, signupStatus: saved.signupStatus, unchanged: Boolean(saved.unchanged) })
}

async function rememberFillStatus(formId, status) {
  try {
    await setApplicantFillStatus(formId, status)
  } catch (err) {
    console.warn('[grok status]', status, err?.message || err)
  }
}

/**
 * POST /api/upload?grok=result
 * Raw PDF body. Headers: Authorization Bearer callback token, X-Form-Id, X-File-Name.
 * @param {Function} storeFormUpload
 * @param {Function} readFormUpload
 */
export async function handleGrokResult(req, res, storeFormUpload, readFormUpload) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }

  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  const formId = String(req.headers['x-form-id'] || '').trim()
  const fileName = String(req.headers['x-file-name'] || '').trim()
  const check = verifyGrokCallbackToken(bearerToken(req), { secret, formId, fileName })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })

  let body
  try {
    body = await readBodyBuffer(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Could not read body' })
  }
  if (body.length > GROK_PDF_MAX_BYTES) return json(res, 413, { ok: false, error: 'File too large' })

  const stored = await storeFormUpload({
    formId,
    fileName,
    contentType: 'application/pdf',
    body,
  })
  if (!stored.ok) {
    return json(res, stored.status, { ok: false, error: stored.error })
  }

  let monday = { uploaded: false, reason: 'skipped' }
  const mondayGate = await gateStageDispatch('monday', { automatic: true })
  if (mondayGate.ok) {
    try {
      monday = await uploadGrokPdfToMonday({
        formId,
        fileName,
        objectKey: stored.key,
        pdf: body,
        readFormUpload,
      })
    } catch (err) {
      console.warn('[grok monday] upload failed', err?.message || err)
      monday = { uploaded: false, reason: 'error' }
    }
  }
  if (monday.uploaded) {
    await rememberFillStatus(formId, 'sent_to_monday')
  } else {
    await rememberFillStatus(formId, 'finished_success')
  }
  return json(res, 200, { ok: true, key: stored.key, monday })
}

const I94_RESULT_MAX_BYTES = 1_000_000

/**
 * POST /api/upload?grok=i94
 * Body: { formId, firstName, lastName, birthDate, passportNumber, country }
 * Stores the applicant fields, then posts task "i94" to the JVisa webhook.
 */
export async function handleGrokI94(req, res, storeFormUpload) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { started: false, error: 'Method not allowed' })
  }

  const auth = await authorizeStaffRequest(req, 'i94Check')
  if (!auth.ok) return json(res, auth.status, { started: false, error: auth.error })

  const webhookUrl = process.env.JVISA_WEBHOOK_URL?.trim()
  const webhookSecret = process.env.JVISA_WEBHOOK_SECRET?.trim()
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!webhookUrl || !webhookSecret || !secret) {
    return json(res, 503, { started: false, error: 'Grok Bot is not configured' })
  }

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { started: false, error: 'Invalid JSON body' })
  }

  const built = buildGrokI94Package({
    formId: input.formId,
    firstName: input.firstName,
    lastName: input.lastName,
    birthDate: input.birthDate,
    passportNumber: input.passportNumber,
    country: input.country,
    publicOrigin: callbackOrigin(req),
    secret,
  })
  if (!built.ok) return json(res, 400, { started: false, error: built.error })

  const stageGate = await gateStageDispatch('i94', { retry: input?.retry === true })
  if (!stageGate.ok) return json(res, stageGate.status, { started: false, ...stageGate.body })

  const saved = await storeFormUpload({
    formId: built.stored.formId,
    fileName: GROK_I94_PAYLOAD_FILE,
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify(built.stored)),
  })
  if (!saved.ok) {
    return json(res, saved.status === 400 ? 500 : saved.status, { started: false, error: 'Could not store the I-94 lookup' })
  }

  const i94Operation = await beginDispatchOperation({
    kind: 'i94',
    formId: built.post.formId,
    applicantName: built.post.applicantName,
  })
  const i94Post = withOperationFields(built.post, i94Operation)

  try {
    const grok = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${webhookSecret}`,
      },
      body: JSON.stringify(await withAgentEmail(i94Post, i94Post.formId)),
      signal: AbortSignal.timeout(20_000),
    })
    if (!grok.ok) {
      console.error('[grok-i94] webhook rejected', grok.status)
      await setApplicantI94Status(built.post.formId, 'finished_failure', {
        restart: true,
        detail: 'I-94 bot did not start',
      }).catch(() => {})
      return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
    }
  } catch (err) {
    console.error('[grok-i94] webhook failed', err?.message || err)
    await setApplicantI94Status(built.post.formId, 'finished_failure', {
      restart: true,
      detail: 'I-94 bot did not start',
    }).catch(() => {})
    return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
  }

  const stamped = await setApplicantI94Status(built.post.formId, 'querying_request', { restart: true })
  if (!stamped.ok) console.warn('[grok-i94] status', stamped.error || stamped.status)
  await shadowQueueDispatch({
    kind: 'i94',
    formId: built.post.formId,
    applicantName: built.post.applicantName,
    operationId: i94Operation.operationId,
    attempt: i94Operation.attempt,
  })
  return json(res, 200, { started: true })
}

/**
 * GET /api/upload?grok=i94-payload&formId=
 * Authorization: Bearer <payloadToken>
 */
export async function handleGrokI94Payload(req, res, readFormUpload) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { error: 'Grok Bot is not configured' })

  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const formId = String(requestUrl.searchParams.get('formId') || '').trim()
  const check = verifyGrokI94PayloadToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { error: check.error })

  const loaded = await readFormUpload({ formId, fileName: GROK_I94_PAYLOAD_FILE })
  if (!loaded.ok) {
    const status = loaded.status === 404 ? 404 : loaded.status
    return json(res, status, { error: status === 404 ? 'I-94 lookup not found' : 'Could not load the I-94 lookup' })
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end()
    return
  }
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'private, no-store')
  res.end(loaded.body)
}

/**
 * POST /api/upload?grok=i94-status
 * Body: { formId, status, detail? }
 * Authorization: Bearer <i94 status token>
 */
export async function handleGrokI94Status(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Invalid JSON body' })
  }

  const formId = String(input.formId || '').trim()
  const status = normalizeFillStatus(input.status)
  if (!GROK_FILL_STATUSES.includes(status)) {
    return json(res, 400, {
      ok: false,
      error: 'Status must be querying_request, starting_request, finished_success, or finished_failure',
    })
  }
  const check = verifyGrokI94StatusToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })

  const stale = await guardOperationStatus({ operationId: input.operationId, formId, kind: 'i94', status })
  if (stale) return json(res, stale.status, stale.body)

  const detail = String(input.detail || input.reason || input.error || '').trim()
  const saved = await setApplicantI94Status(formId, status, { detail })
  if (!saved.ok) return json(res, saved.status || 500, { ok: false, error: saved.error || 'Could not update status' })
  return json(res, 200, { ok: true, i94Status: saved.i94Status, unchanged: Boolean(saved.unchanged) })
}

/**
 * POST /api/upload?grok=i94-result — raw history JSON into S3 (`{formId}/i94-travel-history.json`).
 * The I-94 bot uses its result token. A signed-in staff session can store the same file.
 * GET  /api/upload?grok=i94-result&formId= — staff session reads that file.
 */
export async function handleGrokI94Result(req, res, storeFormUpload, readFormUpload) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    const auth = await authorizeStaffRequest(req, 'i94Check')
    if (!auth.ok) return json(res, auth.status, { ok: false, error: auth.error })
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const formId = String(requestUrl.searchParams.get('formId') || '').trim()
    if (!formId) return json(res, 400, { ok: false, error: 'Missing form id' })
    const loaded = await readFormUpload({ formId, fileName: GROK_I94_RESULT_FILE })
    if (!loaded.ok) {
      if (loaded.status === 404) return json(res, 200, { ok: true, found: false, history: null })
      return json(res, loaded.status, { ok: false, error: 'Could not load the I-94 history' })
    }
    if (req.method === 'HEAD') {
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end()
      return
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'private, no-store')
    res.end(loaded.body)
    return
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Invalid JSON body' })
  }
  const formId = String(input.formId || '').trim()
  const staff = await authorizeStaffRequest(req, 'i94Check')
  if (!staff.ok) {
    const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
    if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })
    const check = verifyGrokI94ResultToken(bearerToken(req), { secret, formId })
    if (!check.ok) return json(res, 401, { ok: false, error: check.error })
  }

  const history = normalizeI94History(input, formId)
  const body = Buffer.from(JSON.stringify(history))
  if (body.length > I94_RESULT_MAX_BYTES) return json(res, 413, { ok: false, error: 'File too large' })

  const stored = await storeFormUpload({
    formId,
    fileName: GROK_I94_RESULT_FILE,
    contentType: 'application/json',
    body,
  })
  if (!stored.ok) return json(res, stored.status, { ok: false, error: stored.error })

  const stamped = await setApplicantI94Status(formId, 'finished_success')
  if (!stamped.ok) console.warn('[grok-i94] result status', stamped.error || stamped.status)
  return json(res, 200, { ok: true, success: history.success })
}

async function postVisaWebhook(webhookUrl, webhookSecret, post) {
  const grok = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${webhookSecret}`,
    },
    body: JSON.stringify(post),
    signal: AbortSignal.timeout(20_000),
  })
  return grok
}

/**
 * POST /api/upload?grok=visa-account
 * Body: { formId, retry? }
 * Posts task "visa_account" so the US visa-site bot opens an account and fills Applicant Details.
 */
export async function handleVisaAccount(req, res, overrides = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { started: false, error: 'Method not allowed' })
  }
  const auth = await authorizeStaffRequest(req, 'embassyRegister', overrides.verify)
  if (!auth.ok) return json(res, auth.status, { started: false, error: auth.error })

  const webhookUrl = process.env.JVISA_WEBHOOK_URL?.trim()
  const webhookSecret = process.env.JVISA_WEBHOOK_SECRET?.trim()
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!webhookUrl || !webhookSecret || !secret) {
    return json(res, 503, { started: false, error: 'Grok Bot is not configured' })
  }

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { started: false, error: 'Invalid JSON body' })
  }

  const loadForm = overrides.loadForm || loadFormById
  const saveForm = overrides.saveForm || saveFormPayload
  const setStatus = overrides.setStatus || setApplicantSignupStatus
  const postWebhook = overrides.postWebhook || ((post) => postVisaWebhook(webhookUrl, webhookSecret, post))
  const resolvePostal = overrides.resolvePostal || resolveApplicantPostalCodes
  const loaded = await loadForm(input.formId)
  if (!loaded?.payload) return json(res, 404, { started: false, error: 'Form not found' })
  let data = loaded.payload.data && typeof loaded.payload.data === 'object' ? loaded.payload.data : {}

  const postal = await resolvePostal(data, process.env.OPENAI_API_KEY?.trim() || '', {
    log: (message) => console.log('[visa-account]', message),
  })
  data = postal?.data && typeof postal.data === 'object' ? postal.data : data
  if (postal?.changed && loaded.pathname) {
    await saveForm(loaded.pathname, { ...loaded.payload, data })
  }
  if (!applicantMailingPostalCode(data)) {
    const error = missingPostalDispatchError(postal?.unresolved, data)
    const current = await setStatus(input.formId, 'finished_failure', { detail: error })
    if (!current.ok) console.warn('[visa-account] missing zip status', current.error || current.status)
    return json(res, 400, { started: false, error })
  }

  const built = buildVisaAccountPost({
    formId: input.formId,
    data,
    publicOrigin: callbackOrigin(req),
    secret,
  })
  if (!built.ok) return json(res, 400, { started: false, error: built.error })

  const stageGate = overrides.gate
    ? await overrides.gate('signup', { retry: input?.retry === true })
    : await gateStageDispatch('signup', { retry: input?.retry === true })
  if (!stageGate.ok) return json(res, stageGate.status, { started: false, ...stageGate.body })

  try {
    const accountOperation = await beginDispatchOperation({
      kind: 'visa_account',
      formId: built.post.formId,
      applicantName: built.post.applicantName,
    })
    const grok = await postWebhook(await withAgentEmail(withOperationFields(built.post, accountOperation), built.post.formId))
    if (!grok?.ok) {
      console.error('[visa-account] webhook rejected', grok?.status)
      return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
    }
    built.operation = accountOperation
  } catch (err) {
    console.error('[visa-account] webhook failed', err?.message || err)
    return json(res, 502, { started: false, error: 'Grok Bot did not start the run' })
  }

  const saved = await setStatus(built.post.formId, 'querying_request', { restart: true })
  if (!saved.ok) console.warn('[visa-account] start status', saved.error || saved.status)
  await shadowQueueDispatch({
    kind: 'visa_account',
    formId: built.post.formId,
    applicantName: built.post.applicantName,
    operationId: built.operation?.operationId,
    attempt: built.operation?.attempt,
  })
  return json(res, 200, { started: true })
}

/**
 * GET /api/upload?grok=visa-account-payload&formId=
 * Authorization: Bearer <payloadToken>
 */
export async function handleVisaAccountPayload(req, res, overrides = {}) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const formId = String(requestUrl.searchParams.get('formId') || '').trim()
  const check = verifyVisaAccountPayloadToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })
  const loadForm = overrides.loadForm || loadFormById
  const loaded = await loadForm(formId)
  if (!loaded?.payload) return json(res, 404, { ok: false, error: 'Form not found' })
  const data = loaded.payload.data && typeof loaded.payload.data === 'object' ? loaded.payload.data : {}
  if (!applicantMailingPostalCode(data)) {
    return json(res, 400, { ok: false, error: missingPostalDispatchError([], data) })
  }
  const built = buildVisaAccountPost({ formId, data, publicOrigin: 'https://placeholder.local', secret })
  if (!built.ok) return json(res, 400, { ok: false, error: built.error })
  let applicant = built.applicant
  if (!applicant.ds160ApplicationId) {
    const fromPdf = await applicationIdFromConfirmation(loaded.payload, formId, overrides.readObject)
    if (fromPdf) applicant = { ...applicant, ds160ApplicationId: fromPdf }
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.end()
    return
  }
  return json(res, 200, applicant)
}

async function applicationIdFromConfirmation(payload, formId, readObject = getFormObject) {
  const docs = submittedPdfsFromDocuments(payload?.s3Documents, formId)
  const confirmation = docs.find((doc) => doc.field === 'ds160ConfirmationPdf') || docs[0]
  if (!confirmation?.key || typeof readObject !== 'function') return ''
  try {
    const result = await readObject(confirmation.key)
    if (!result || result.statusCode !== 200 || !result.stream) return ''
    const buf = Buffer.from(await new Response(result.stream).arrayBuffer())
    return applicationIdFromPdfBytes(buf)
  } catch (err) {
    console.error('[visa-account] confirmation unread', err?.message || err)
    return ''
  }
}

/**
 * POST /api/upload?grok=visa-account-status
 * Authorization: Bearer <statusUpdate.token>
 * A signed-in staff session may also post finished_success credentials for an
 * applicant whose signup is already finished, without restarting the stage.
 * Body: { formId, status, username?, password?, securityQuestions?, repostMonday?, detail? }
 */
export async function handleVisaAccountStatus(req, res, overrides = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Invalid JSON body' })
  }

  const formId = String(input.formId || '').trim()
  const status = normalizeFillStatus(input.status)
  if (!GROK_FILL_STATUSES.includes(status)) {
    return json(res, 400, {
      ok: false,
      error: 'Status must be querying_request, starting_request, finished_success, or finished_failure',
    })
  }
  const check = verifyVisaAccountStatusToken(bearerToken(req), { secret, formId })
  let staffRepost = false
  if (!check.ok) {
    const staff = await authorizeStaffRequest(req, 'embassyRegister', overrides.verify)
    if (!staff.ok) return json(res, 401, { ok: false, error: check.error })
    staffRepost = true
  }

  const stale = await guardOperationStatus({ operationId: input.operationId, formId, kind: 'visa_account', status })
  if (stale) return json(res, stale.status, stale.body)

  const setStatus = overrides.setStatus || setApplicantSignupStatus
  const loadForm = overrides.loadForm || loadFormById
  const saveForm = overrides.saveForm || saveFormPayload
  const reportUsername = overrides.reportUsername || reportVisaAccountUsername
  const username = status === 'finished_success' ? cleanVisaUsername(input.username) : ''
  const password = status === 'finished_success' ? exactVisaCredential(input.password) : ''
  const securityQuestions = status === 'finished_success'
    ? normalizeVisaSecurityQuestions(input.securityQuestions)
    : []
  const credentialsIncluded = visaAccountCredentialsPresent({ password, securityQuestions })
  const repostMonday = input.repostMonday === true
  if (staffRepost && (status !== 'finished_success' || (!credentialsIncluded && !repostMonday))) {
    return json(res, 403, { ok: false, error: 'Staff can only post visa-account credentials for a finished signup' })
  }
  const detail = String(input.detail || input.reason || input.error || '').trim()
  const saved = await setStatus(formId, status, { detail, username })
  if (!saved.ok) return json(res, saved.status || 500, { ok: false, error: saved.error || 'Could not update status' })

  if (status === 'finished_success' && saved.signupStatus === 'finished_success') {
    await startPaymentAfterSuccessfulSignup(req, formId, overrides)
  }

  if (status !== 'finished_success') {
    return json(res, 200, { ok: true, signupStatus: saved.signupStatus, unchanged: Boolean(saved.unchanged) })
  }

  const alreadyFinished = saved.statusUnchanged === true
    || (saved.statusUnchanged == null && saved.unchanged === true && saved.signupStatus === 'finished_success')

  let loaded = null
  if (username || alreadyFinished || credentialsIncluded || repostMonday) {
    loaded = await loadForm(formId)
  }
  const data = loaded?.payload?.data && typeof loaded.payload.data === 'object' ? loaded.payload.data : {}
  const storedUsername = cleanVisaUsername(data.visaAccountUsername || saved.visaAccountUsername)
  const postedUsername = username || storedUsername

  if (!postedUsername) {
    console.error('[visa-account] finished_success without username', formId)
    return json(res, 200, {
      ok: true,
      signupStatus: saved.signupStatus,
      usernameSaved: false,
      mondayPosted: false,
      credentialsIncluded: false,
    })
  }

  if (username && loaded?.pathname && loaded.payload) {
    await saveForm(loaded.pathname, {
      ...loaded.payload,
      data: { ...data, visaAccountUsername: username },
    })
  }

  if (alreadyFinished && !credentialsIncluded) {
    return json(res, 200, {
      ok: true,
      signupStatus: saved.signupStatus,
      unchanged: true,
      usernameSaved: Boolean(username || storedUsername),
      mondayPosted: false,
      credentialsIncluded: false,
    })
  }

  let itemId = ''
  try {
    const linked = await portalMondayLink(formId, { loadForm })
    itemId = linked.mondayItemId
  } catch (err) {
    console.error('[visa-account] monday link failed', formId, err?.message || err)
  }
  let mondayPosted = false
  try {
    const report = await reportUsername({
      itemId,
      username: postedUsername,
      ...(credentialsIncluded ? { password, securityQuestions } : {}),
    })
    mondayPosted = report?.posted === true
    if (!mondayPosted) console.error('[visa-account] monday update skipped', formId, report?.reason || 'not posted')
  } catch (err) {
    console.error('[visa-account] monday update failed', formId, err?.message || err)
  }
  return json(res, 200, {
    ok: true,
    signupStatus: saved.signupStatus,
    usernameSaved: true,
    mondayPosted,
    credentialsIncluded,
  })
}

/**
 * Post task "payment" to JVisa and stamp the payment stage as querying.
 * The payment status token is created here so JVisa can later report status.
 */
async function dispatchVisaPaymentJob(req, formId, overrides = {}) {
  const webhookUrl = process.env.JVISA_WEBHOOK_URL?.trim()
  const webhookSecret = process.env.JVISA_WEBHOOK_SECRET?.trim()
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!webhookUrl || !webhookSecret || !secret) {
    return { started: false, status: 503, error: 'Grok Bot is not configured' }
  }

  const loadForm = overrides.loadForm || loadFormById
  const setPaymentStatus = overrides.setPaymentStatus || setApplicantPaymentStatus
  const postWebhook = overrides.postWebhook || ((post) => postVisaWebhook(webhookUrl, webhookSecret, post))
  const loaded = await loadForm(formId)
  if (!loaded?.payload) return { started: false, status: 404, error: 'Form not found' }
  const data = loaded.payload.data && typeof loaded.payload.data === 'object' ? loaded.payload.data : {}
  const built = buildVisaPaymentPost({
    formId,
    data,
    publicOrigin: callbackOrigin(req),
    secret,
  })
  if (!built.ok) return { started: false, status: 400, error: built.error }

  try {
    const paymentOperation = await beginDispatchOperation({
      kind: 'payment',
      formId: built.post.formId,
      applicantName: built.post.applicantName,
    })
    built.operation = paymentOperation
    const grok = await postWebhook(await withAgentEmail(withOperationFields(built.post, paymentOperation), built.post.formId))
    if (!grok?.ok) {
      console.error('[visa-payment] webhook rejected', grok?.status)
      return { started: false, status: 502, error: 'Grok Bot did not start the run' }
    }
  } catch (err) {
    console.error('[visa-payment] webhook failed', err?.message || err)
    return { started: false, status: 502, error: 'Grok Bot did not start the run' }
  }

  const saved = await setPaymentStatus(built.post.formId, 'querying_request', { restart: true })
  if (!saved.ok) console.warn('[visa-payment] start status', saved.error || saved.status)
  await shadowQueueDispatch({
    kind: 'payment',
    formId: built.post.formId,
    applicantName: built.post.applicantName,
    operationId: built.operation?.operationId,
    attempt: built.operation?.attempt,
  })
  return { started: true, status: 200 }
}

/**
 * After a successful embassy registration, start payment only when that stage
 * is enabled. A disabled stage is a silent skip and does not call the webhook.
 * An existing payment status means this applicant's payment already started.
 */
async function startPaymentAfterSuccessfulSignup(req, formId, overrides = {}) {
  try {
    if (typeof overrides.startPaymentAfterSignup === 'function') {
      return overrides.startPaymentAfterSignup(formId)
    }
    const config = overrides.getFlowConfig ? await overrides.getFlowConfig() : await getFlowConfig()
    const stages = config?.stages || config
    if (!isStageEnabled(stages, 'payment')) {
      return { started: false, skipped: true, reason: 'stage_disabled' }
    }
    const readStatus = overrides.readStatus || readApplicantFillStatus
    const row = await readStatus(formId)
    if (normalizeFillStatus(row?.paymentStatus)) {
      return { started: false, skipped: true, reason: 'already_started' }
    }
    const setPaymentStatus = overrides.setPaymentStatus || setApplicantPaymentStatus
    const claimed = await setPaymentStatus(formId, 'querying_request', { restart: true })
    if (!claimed?.ok) {
      console.warn('[visa-payment] after signup claim', claimed?.error || claimed?.status)
      return { started: false, skipped: true, reason: 'claim_failed' }
    }
    if (claimed.unchanged && normalizeFillStatus(claimed.paymentStatus) === 'querying_request') {
      return { started: false, skipped: true, reason: 'already_started' }
    }
    const started = await dispatchVisaPaymentJob(req, formId, {
      ...overrides,
      setPaymentStatus,
    })
    if (!started.started) {
      console.warn('[visa-payment] after signup', started.error || started.status)
      await setPaymentStatus(formId, 'finished_failure', { detail: started.error || 'Payment did not start' }).catch(() => {})
    }
    return started
  } catch (err) {
    console.warn('[visa-payment] after signup', err?.message || err)
    return { started: false, error: 'Payment did not start' }
  }
}

/**
 * POST /api/upload?grok=payment
 * Body: { formId, retry? }
 * Staff starts one approved MRV fee payment. The portal posts task "payment"
 * to JVisa. Nothing here issues a card or talks to the payment bot directly.
 */
export async function handleVisaPayment(req, res, overrides = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { started: false, error: 'Method not allowed' })
  }
  const auth = await authorizeStaffRequest(req, 'embassyRegister', overrides.verify)
  if (!auth.ok) return json(res, auth.status, { started: false, error: auth.error })

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { started: false, error: 'Invalid JSON body' })
  }

  const stageGate = overrides.gate
    ? await overrides.gate('payment', { retry: input?.retry === true })
    : await gateStageDispatch('payment', { retry: input?.retry === true })
  if (!stageGate.ok) return json(res, stageGate.status, { started: false, ...stageGate.body })

  const started = await dispatchVisaPaymentJob(req, input.formId, {
    ...overrides,
    setPaymentStatus: overrides.setPaymentStatus || overrides.setStatus,
  })
  if (!started.started) return json(res, started.status, { started: false, error: started.error })
  return json(res, 200, { started: true })
}

/**
 * POST /api/upload?grok=payment-status
 * Authorization: Bearer <paymentStatusUpdate.token>
 * JVisa coordinator posts payment status here. The payment bot does not.
 * Body: { formId, status, detail? }
 */
export async function handleVisaPaymentStatus(req, res, overrides = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  if (!secret) return json(res, 503, { ok: false, error: 'Grok Bot is not configured' })

  let input
  try {
    input = await readBodyJson(req)
  } catch {
    return json(res, 400, { ok: false, error: 'Invalid JSON body' })
  }

  const formId = String(input.formId || '').trim()
  const status = normalizeFillStatus(input.status)
  if (!GROK_FILL_STATUSES.includes(status)) {
    return json(res, 400, {
      ok: false,
      error: 'Status must be querying_request, starting_request, finished_success, or finished_failure',
    })
  }
  const check = verifyVisaPaymentStatusToken(bearerToken(req), { secret, formId })
  if (!check.ok) return json(res, 401, { ok: false, error: check.error })

  const stale = await guardOperationStatus({ operationId: input.operationId, formId, kind: 'payment', status })
  if (stale) return json(res, stale.status, stale.body)

  const setStatus = overrides.setStatus || setApplicantPaymentStatus
  const detail = String(input.detail || input.reason || input.error || '').trim()
  const saved = await setStatus(formId, status, { detail })
  if (!saved.ok) return json(res, saved.status || 500, { ok: false, error: saved.error || 'Could not update status' })
  return json(res, 200, { ok: true, paymentStatus: saved.paymentStatus, unchanged: Boolean(saved.unchanged) })
}

/**
 * GET /api/upload?grok=operation-status&operationId=
 * Staff session, or the status token for that operation's form and kind.
 */
export async function handleOperationStatus(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET')
    return json(res, 405, { ok: false, error: 'Method not allowed' })
  }
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const operationId = String(requestUrl.searchParams.get('operationId') || '').trim()
  const token = bearerToken(req)
  if (!token) {
    const staff = await authorizeStaffRequest(req, 'casesRead')
    if (!staff.ok) return json(res, staff.status || 401, { ok: false, error: staff.error || 'Authentication required' })
  }
  let operation
  try {
    operation = await readOperationStatus(operationId)
  } catch (err) {
    console.warn('[jvisa-contract] operation read failed', err?.message || err)
    return json(res, 503, { ok: false, error: 'Operation status is unavailable' })
  }
  if (!operation) return json(res, 404, { ok: false, error: 'Operation not found' })

  const secret = process.env.GROK_BOT_WEBHOOK_KEY?.trim()
  const tokenOk = Boolean(token) && secret && (
    (operation.kind === 'ds160' && verifyGrokStatusToken(token, { secret, formId: operation.formId }).ok)
    || (operation.kind === 'i94' && verifyGrokI94StatusToken(token, { secret, formId: operation.formId }).ok)
    || (operation.kind === 'visa_account' && (
      verifyVisaAccountStatusToken(token, { secret, formId: operation.formId }).ok
      || verifyGrokSignupStatusToken(token, { secret, formId: operation.formId }).ok
    ))
    || (operation.kind === 'payment' && verifyVisaPaymentStatusToken(token, { secret, formId: operation.formId }).ok)
  )
  if (!tokenOk) {
    const staff = await authorizeStaffRequest(req, 'casesRead')
    if (!staff.ok) return json(res, staff.status || 401, { ok: false, error: staff.error || 'Authentication required' })
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.end()
    return
  }
  return json(res, 200, { ok: true, operation })
}
