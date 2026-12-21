import crypto from 'node:crypto'

import { autofillSourceText } from '../src/lib/localAutofill.js'
import { MISSING_REVIEW_ERROR, missingFieldsInReviewText } from './ds160ReviewGate.js'
import { GROK_FILL_STATUSES } from './applicantFillStatus.js'
import { ds160SubmittedPdfKeys, isDs160SubmittedPdfFileName } from './ds160SubmittedPdfs.js'
import { canonicalMondayLink } from './mondayTarget.js'
import { namesFromTranslatedText } from './translatedFileName.js'

export const GROK_REVIEW_MAX_CHARS = 200_000
export const GROK_CALLBACK_TTL_MS = 6 * 60 * 60 * 1000
export const GROK_PDF_MAX_BYTES = 25 * 1024 * 1024
export const GROK_PAYLOAD_FILE = 'ds160-webhook-payload.json'
export const GROK_I94_PAYLOAD_FILE = 'i94-webhook-payload.json'
export const GROK_I94_RESULT_FILE = 'i94-travel-history.json'

/** Same security question CEAC setup uses in ds160-autofill-agent-prompt.md. */
export const DS160_SECURITY_QUESTION = 'WHAT WAS YOUR HOME PHONE NUMBER WHEN YOU WERE A CHILD?'
export const DS160_SECURITY_ANSWER = '049824393'

function sanitizeFormId(formId) {
  const id = String(formId ?? '').trim().slice(0, 120)
  if (!id || id === 'incomplete' || !/^[a-zA-Z0-9_-]+$/.test(id)) return ''
  return id
}

function applicantDisplayName(firstName, lastName, review) {
  const direct = [firstName, lastName].map((part) => String(part || '').trim()).filter(Boolean).join(' ')
  if (direct) return direct
  const parsed = namesFromTranslatedText(review)
  return [parsed.firstName, parsed.lastName].filter(Boolean).join(' ')
}

function signToken(claims, secret) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

function readToken(token, secret) {
  const raw = String(token || '')
  const dot = raw.lastIndexOf('.')
  if (dot < 1 || !secret) return { ok: false, error: 'Invalid token' }
  const payloadPart = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  const expected = crypto.createHmac('sha256', secret).update(payloadPart).digest('base64url')
  const got = Buffer.from(sig)
  const want = Buffer.from(expected)
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return { ok: false, error: 'Invalid token' }
  }
  try {
    return { ok: true, payload: JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) }
  } catch {
    return { ok: false, error: 'Invalid token' }
  }
}

/**
 * Full review stays in `stored`. `post` is the small webhook body.
 * @param {{ formId: string, reviewText: string, firstName?: string, lastName?: string, publicOrigin: string, secret: string, now?: number, mondayItemId?: string, mondayItemUrl?: string }} input
 */
export function buildGrokFillPackage({
  formId,
  reviewText,
  firstName,
  lastName,
  publicOrigin,
  secret,
  now = Date.now(),
  mondayItemId = '',
  mondayItemUrl = '',
} = {}) {
  const id = sanitizeFormId(formId)
  const review = autofillSourceText(reviewText, id)
  const origin = String(publicOrigin || '').trim().replace(/\/+$/, '')
  if (!id) return { ok: false, error: 'Missing form id' }
  if (!review) return { ok: false, error: 'Missing translation' }
  const missingFields = missingFieldsInReviewText(review)
  if (missingFields.length) {
    return { ok: false, error: MISSING_REVIEW_ERROR, missingFields }
  }
  if (review.length > GROK_REVIEW_MAX_CHARS) return { ok: false, error: 'Translation is too long' }
  if (!secret) return { ok: false, error: 'Grok Bot is not configured' }
  if (!origin) return { ok: false, error: 'Missing payload URL' }
  const pdfCallback = `${origin}/api/upload?grok=result`
  const statusUrl = `${origin}/api/upload?grok=status`
  const fetchUrl = `${origin}/api/upload?grok=payload&formId=${encodeURIComponent(id)}`

  const fileNames = ds160SubmittedPdfKeys(id, { firstName, lastName, translatedText: review }).map(
    (file) => file.fileName,
  )
  const callbackToken = signGrokCallbackToken({ formId: id, fileNames, secret, now })
  const payloadToken = signGrokPayloadToken({ formId: id, secret, now })
  const statusToken = signGrokStatusToken({ formId: id, secret, now })
  const signupStatusToken = signGrokSignupStatusToken({ formId: id, secret, now })
  const monday = canonicalMondayLink({ formData: { mondayItemId, mondayItemUrl } })
  const stored = {
    formId: id,
    mondayItemId: monday.mondayItemId,
    mondayItemUrl: monday.mondayItemUrl,
    reviewText: review,
    securityQuestion: {
      select: DS160_SECURITY_QUESTION,
      answer: DS160_SECURITY_ANSWER,
    },
    files: fileNames,
    callbackUrl: pdfCallback,
    callbackToken,
    statusUpdate: {
      url: statusUrl,
      token: statusToken,
      method: 'POST',
      statuses: GROK_FILL_STATUSES,
      instruction: [
        `As soon as you receive this request, POST {"formId":"${id}","status":"querying_request"} to ${statusUrl}.`,
        `When you start filling the DS-160, POST {"formId":"${id}","status":"starting_request"} to the same URL.`,
        `When you finish, POST {"formId":"${id}","status":"finished_success"} or {"formId":"${id}","status":"finished_failure","detail":"short reason"}.`,
        `Header every status call with Authorization: Bearer ${statusToken} and Content-Type: application/json.`,
        `After a success, upload each result PDF as raw bytes to ${pdfCallback} with Authorization: Bearer ${callbackToken}, X-Form-Id: ${id}, and X-File-Name set to the file name. That call stores the file and attaches it to the applicant card on Monday.`,
      ].join(' '),
    },
  }
  const signupStatusUrl = `${origin}/api/upload?grok=signup-status`
  const post = {
    formId: id,
    applicantName: applicantDisplayName(firstName, lastName, review),
    mondayItemId: monday.mondayItemId,
    mondayItemUrl: monday.mondayItemUrl,
    payloadUrl: fetchUrl,
    payloadToken,
    statusUpdate: {
      url: statusUrl,
      token: statusToken,
    },
    signupStatusUpdate: {
      url: signupStatusUrl,
      token: signupStatusToken,
    },
  }
  return { ok: true, stored, post }
}

/** Webhook body for a US sign-up retry. The DS-160 fill is not started again. */
export function grokSignupWebhookPost(fillPost) {
  return {
    task: 'signup',
    formId: fillPost.formId,
    applicantName: fillPost.applicantName,
    mondayItemId: String(fillPost.mondayItemId || ''),
    mondayItemUrl: String(fillPost.mondayItemUrl || ''),
    payloadUrl: fillPost.payloadUrl,
    payloadToken: fillPost.payloadToken,
    signupStatusUpdate: fillPost.signupStatusUpdate,
  }
}

export function signGrokPayloadToken({ formId, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({ formId: String(formId), exp: now + ttlMs, purpose: 'payload' }, secret)
}

export function signGrokStatusToken({ formId, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({ formId: String(formId), exp: now + ttlMs, purpose: 'status' }, secret)
}

export function signGrokSignupStatusToken({ formId, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({ formId: String(formId), exp: now + ttlMs, purpose: 'signup-status' }, secret)
}

export function verifyGrokStatusToken(token, { secret, formId, now = Date.now() } = {}) {
  const read = readToken(token, secret)
  if (!read.ok) return { ok: false, error: 'Invalid status token' }
  const payload = read.payload
  if (payload.purpose !== 'status') return { ok: false, error: 'Invalid status token' }
  if (payload.formId !== formId) return { ok: false, error: 'Status token is for a different form' }
  if (typeof payload.exp !== 'number' || now >= payload.exp) return { ok: false, error: 'Status token expired' }
  return { ok: true, payload }
}

export function verifyGrokSignupStatusToken(token, { secret, formId, now = Date.now() } = {}) {
  const read = readToken(token, secret)
  if (!read.ok) return { ok: false, error: 'Invalid status token' }
  const payload = read.payload
  if (payload.purpose !== 'signup-status') return { ok: false, error: 'Invalid status token' }
  if (payload.formId !== formId) return { ok: false, error: 'Status token is for a different form' }
  if (typeof payload.exp !== 'number' || now >= payload.exp) return { ok: false, error: 'Status token expired' }
  return { ok: true, payload }
}

export function verifyGrokPayloadToken(token, { secret, formId, now = Date.now() } = {}) {
  const read = readToken(token, secret)
  if (!read.ok) return { ok: false, error: 'Invalid payload token' }
  const payload = read.payload
  if (payload.purpose !== 'payload') return { ok: false, error: 'Invalid payload token' }
  if (payload.formId !== formId) return { ok: false, error: 'Payload token is for a different form' }
  if (typeof payload.exp !== 'number' || now >= payload.exp) return { ok: false, error: 'Payload token expired' }
  return { ok: true, payload }
}

export function signGrokCallbackToken({ formId, fileNames, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({
    formId: String(formId),
    exp: now + ttlMs,
    files: fileNames,
    purpose: 'callback',
  }, secret)
}

/**
 * @param {string} token
 * @param {{ secret: string, formId: string, fileName?: string, now?: number }} opts
 */
export function verifyGrokCallbackToken(token, { secret, formId, fileName, now = Date.now() } = {}) {
  const read = readToken(token, secret)
  if (!read.ok) return { ok: false, error: 'Invalid callback token' }
  const payload = read.payload
  if (payload.purpose !== 'callback') return { ok: false, error: 'Invalid callback token' }
  if (payload.formId !== formId) return { ok: false, error: 'Callback token is for a different form' }
  if (typeof payload.exp !== 'number' || now >= payload.exp) return { ok: false, error: 'Callback token expired' }
  if (fileName) {
    if (!isDs160SubmittedPdfFileName(fileName) || !Array.isArray(payload.files) || !payload.files.includes(fileName)) {
      return { ok: false, error: 'That file is not a DS-160 result PDF for this run' }
    }
  }
  return { ok: true, payload }
}

function i94BirthDate(value) {
  const raw = String(value || '').trim()
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`
  const mdy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (!mdy) return ''
  return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`
}

/**
 * Applicant identity stays in `stored`. `post` is the small webhook body JVisa forwards to the I-94 bot.
 */
export function buildGrokI94Package({
  formId,
  firstName,
  lastName,
  birthDate,
  passportNumber,
  country,
  publicOrigin,
  secret,
  now = Date.now(),
} = {}) {
  const id = sanitizeFormId(formId)
  const origin = String(publicOrigin || '').trim().replace(/\/+$/, '')
  const applicant = {
    firstName: String(firstName || '').trim(),
    lastName: String(lastName || '').trim(),
    birthDate: i94BirthDate(birthDate),
    passportNumber: String(passportNumber || '').trim(),
    country: String(country || '').trim(),
  }
  if (!id) return { ok: false, error: 'Missing form id' }
  if (!applicant.firstName || !applicant.lastName || !applicant.birthDate || !applicant.passportNumber || !applicant.country) {
    return { ok: false, error: 'Missing I-94 applicant fields' }
  }
  if (!secret) return { ok: false, error: 'Grok Bot is not configured' }
  if (!origin) return { ok: false, error: 'Missing payload URL' }

  const statusUrl = `${origin}/api/upload?grok=i94-status`
  const fetchUrl = `${origin}/api/upload?grok=i94-payload&formId=${encodeURIComponent(id)}`
  const callbackUrl = `${origin}/api/upload?grok=i94-result`
  const payloadToken = signGrokI94PayloadToken({ formId: id, secret, now })
  const statusToken = signGrokI94StatusToken({ formId: id, secret, now })
  const callbackToken = signGrokI94ResultToken({ formId: id, secret, now })
  const stored = {
    formId: id,
    task: 'i94',
    applicant,
    callbackUrl,
    callbackToken,
    statusUpdate: {
      url: statusUrl,
      token: statusToken,
      method: 'POST',
      statuses: GROK_FILL_STATUSES,
      instruction: [
        `This is an I-94 travel-history lookup for form ${id}, not a DS-160.`,
        `POST {"formId":"${id}","status":"querying_request"} to ${statusUrl}.`,
        `When you open the CBP lookup, POST {"formId":"${id}","status":"starting_request"} to the same URL.`,
        `When you finish, POST {"formId":"${id}","status":"finished_success"} or {"formId":"${id}","status":"finished_failure","detail":"short reason"}.`,
        `Header every status call with Authorization: Bearer ${statusToken} and Content-Type: application/json.`,
        `Before finished_success, POST the history JSON to ${callbackUrl} with Authorization: Bearer ${callbackToken} and Content-Type: application/json.`,
      ].join(' '),
    },
  }
  const post = {
    task: 'i94',
    formId: id,
    applicantName: [applicant.firstName, applicant.lastName].filter(Boolean).join(' '),
    payloadUrl: fetchUrl,
    payloadToken,
    statusUpdate: {
      url: statusUrl,
      token: statusToken,
    },
  }
  return { ok: true, stored, post }
}

export function signGrokI94PayloadToken({ formId, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({ formId: String(formId), exp: now + ttlMs, purpose: 'i94-payload' }, secret)
}

export function signGrokI94StatusToken({ formId, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({ formId: String(formId), exp: now + ttlMs, purpose: 'i94-status' }, secret)
}

export function signGrokI94ResultToken({ formId, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  return signToken({ formId: String(formId), exp: now + ttlMs, purpose: 'i94-result' }, secret)
}

function verifyI94Token(token, { secret, formId, purpose, now, wrongPurposeError }) {
  const read = readToken(token, secret)
  if (!read.ok) return { ok: false, error: wrongPurposeError }
  const payload = read.payload
  if (payload.purpose !== purpose) return { ok: false, error: wrongPurposeError }
  if (payload.formId !== formId) return { ok: false, error: wrongPurposeError }
  if (typeof payload.exp !== 'number' || now >= payload.exp) return { ok: false, error: wrongPurposeError }
  return { ok: true, payload }
}

export function verifyGrokI94PayloadToken(token, { secret, formId, now = Date.now() } = {}) {
  return verifyI94Token(token, { secret, formId, purpose: 'i94-payload', now, wrongPurposeError: 'Invalid payload token' })
}

export function verifyGrokI94StatusToken(token, { secret, formId, now = Date.now() } = {}) {
  return verifyI94Token(token, { secret, formId, purpose: 'i94-status', now, wrongPurposeError: 'Invalid status token' })
}

export function verifyGrokI94ResultToken(token, { secret, formId, now = Date.now() } = {}) {
  return verifyI94Token(token, { secret, formId, purpose: 'i94-result', now, wrongPurposeError: 'Invalid callback token' })
}

export function normalizeI94History(input, formId) {
  const rows = Array.isArray(input?.history) ? input.history : []
  const history = rows.slice(0, 100).map((row) => ({
    date: String(row?.date ?? '').trim().slice(0, 40),
    type: String(row?.type ?? '').trim().slice(0, 40),
    location: String(row?.location ?? '').trim().slice(0, 160),
  })).filter((row) => row.date)
  return {
    formId,
    success: input?.success === true && history.length > 0,
    history,
    error: String(input?.error || input?.detail || '').trim().slice(0, 300),
  }
}
