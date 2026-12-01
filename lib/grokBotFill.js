import crypto from 'node:crypto'

import { autofillSourceText } from '../src/lib/localAutofill.js'
import { ds160SubmittedPdfKeys, isDs160SubmittedPdfFileName } from './ds160SubmittedPdfs.js'

export const GROK_REVIEW_MAX_CHARS = 200_000
export const GROK_CALLBACK_TTL_MS = 6 * 60 * 60 * 1000
export const GROK_PDF_MAX_BYTES = 25 * 1024 * 1024

/** Same security question CEAC setup uses in ds160-autofill-agent-prompt.md. */
export const DS160_SECURITY_QUESTION = 'WHAT WAS YOUR HOME PHONE NUMBER WHEN YOU WERE A CHILD?'
export const DS160_SECURITY_ANSWER = '049824393'

function sanitizeFormId(formId) {
  const id = String(formId ?? '').trim().slice(0, 120)
  if (!id || id === 'incomplete' || !/^[a-zA-Z0-9_-]+$/.test(id)) return ''
  return id
}

/**
 * @param {{ formId: string, reviewText: string, firstName?: string, lastName?: string, callbackUrl: string, secret: string, now?: number }} input
 */
export function buildGrokWebhookPayload({
  formId,
  reviewText,
  firstName,
  lastName,
  callbackUrl,
  secret,
  now = Date.now(),
} = {}) {
  const id = sanitizeFormId(formId)
  const review = autofillSourceText(reviewText, id)
  if (!id) return { ok: false, error: 'Missing form id' }
  if (!review) return { ok: false, error: 'Missing translation' }
  if (review.length > GROK_REVIEW_MAX_CHARS) return { ok: false, error: 'Translation is too long' }
  if (!secret) return { ok: false, error: 'Grok Bot is not configured' }
  const url = String(callbackUrl || '').trim()
  if (!url) return { ok: false, error: 'Missing callback URL' }

  const files = ds160SubmittedPdfKeys(id, { firstName, lastName, translatedText: review }).map(
    ({ field, fileName }) => ({ field, fileName }),
  )
  const callbackToken = signGrokCallbackToken({
    formId: id,
    fileNames: files.map((file) => file.fileName),
    secret,
    now,
  })
  return {
    ok: true,
    body: {
      formId: id,
      reviewText: review,
      files,
      callbackUrl: url,
      callbackToken,
      securityQuestion: {
        select: DS160_SECURITY_QUESTION,
        answer: DS160_SECURITY_ANSWER,
      },
    },
  }
}

export function signGrokCallbackToken({ formId, fileNames, secret, now = Date.now(), ttlMs = GROK_CALLBACK_TTL_MS }) {
  const payload = Buffer.from(JSON.stringify({
    formId: String(formId),
    exp: now + ttlMs,
    files: fileNames,
  })).toString('base64url')
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

/**
 * @param {string} token
 * @param {{ secret: string, formId: string, fileName?: string, now?: number }} opts
 */
export function verifyGrokCallbackToken(token, { secret, formId, fileName, now = Date.now() } = {}) {
  const raw = String(token || '')
  const dot = raw.lastIndexOf('.')
  if (dot < 1 || !secret) return { ok: false, error: 'Invalid callback token' }
  const payloadPart = raw.slice(0, dot)
  const sig = raw.slice(dot + 1)
  const expected = crypto.createHmac('sha256', secret).update(payloadPart).digest('base64url')
  const got = Buffer.from(sig)
  const want = Buffer.from(expected)
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return { ok: false, error: 'Invalid callback token' }
  }
  let payload
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'))
  } catch {
    return { ok: false, error: 'Invalid callback token' }
  }
  if (payload.formId !== formId) return { ok: false, error: 'Callback token is for a different form' }
  if (typeof payload.exp !== 'number' || now >= payload.exp) return { ok: false, error: 'Callback token expired' }
  if (fileName) {
    if (!isDs160SubmittedPdfFileName(fileName) || !Array.isArray(payload.files) || !payload.files.includes(fileName)) {
      return { ok: false, error: 'That file is not a DS-160 result PDF for this run' }
    }
  }
  return { ok: true, payload }
}
