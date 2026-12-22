import crypto from 'node:crypto'

import { parseApplicationId } from '../autofill/application-id-store.js'
import { postMondayTextUpdate } from './ds160TranslateMonday.js'
import { applicantMailingPostalCode } from './postalCode.js'

export const VISA_ACCOUNT_TTL_MS = 6 * 60 * 60 * 1000

function sanitizeFormId(formId) {
  const id = String(formId ?? '').trim().slice(0, 120)
  if (!id || id === 'incomplete' || !/^[a-zA-Z0-9_-]+$/.test(id)) return ''
  return id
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

function isoDate(value) {
  const text = String(value || '').trim()
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : ''
}

function birthDate(data) {
  const year = String(data.birthDateYear || '').trim()
  const month = String(data.birthDateMonth || '').trim().padStart(2, '0')
  const day = String(data.birthDateDay || '').trim().padStart(2, '0')
  if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) || !/^\d{2}$/.test(day)) return ''
  if (month === '00' || day === '00') return ''
  return `${year}-${month}-${day}`
}

function text(value) {
  return String(value || '').trim()
}

/** Israeli mobile, kept as +972 when the country code is Israel. */
export function israeliMobilePhone(data) {
  const rawCode = text(data?.phoneCountryCode)
  const digitsCode = rawCode.replace(/[^\d]/g, '')
  const number = text(data?.phoneNumber)
  if (!number) return ''
  if (digitsCode === '972' || /israel/i.test(rawCode)) {
    const local = number.replace(/[^\d]/g, '').replace(/^0/, '')
    return local ? `+972${local}` : ''
  }
  return [rawCode, number].filter(Boolean).join(' ')
}

export function ds160ApplicationIdFromForm(data) {
  const form = data && typeof data === 'object' ? data : {}
  const direct = [form.ds160ApplicationId, form.applicationId, form.appId, form.ceacApplicationId]
  for (const value of direct) {
    const id = parseApplicationId(value)
    if (id.startsWith('AA')) return id
  }
  const matches = JSON.stringify(form).match(/\bAA[A-Z0-9]{8}\b/gi) || []
  for (const match of matches) {
    const id = parseApplicationId(match)
    if (id) return id
  }
  return ''
}

/** CEAC confirmation PDFs keep the Application ID as plain text. */
export function applicationIdFromPdfBytes(bytes) {
  if (!bytes) return ''
  const text = Buffer.isBuffer(bytes) ? bytes.toString('latin1') : Buffer.from(bytes).toString('latin1')
  const match = text.match(/AA[A-Z0-9]{8}/i)
  const id = match ? parseApplicationId(match[0]) : ''
  return id.startsWith('AA') ? id : ''
}

/** Applicant details the visa-site bot needs to open an account and fill Applicant Details. */
export function visaAccountApplicant(data) {
  const form = data && typeof data === 'object' ? data : {}
  const mailingDiffers = text(form.mailingAddressSame).toLowerCase() === 'no'
  const street = mailingDiffers
    ? [text(form.mailingStreet), text(form.mailingStreet2)].filter(Boolean).join(', ')
    : [text(form.addressStreet), text(form.addressStreet2)].filter(Boolean).join(', ')
  const city = mailingDiffers ? text(form.mailingCity) : text(form.addressCity)
  const issuePlace = [text(form.passportIssuingCity), text(form.passportIssuingCountry)].filter(Boolean).join(', ')
  return {
    firstName: text(form.firstNameEnglish || form.firstName),
    lastName: text(form.lastNameEnglish || form.lastName),
    birthDate: birthDate(form),
    birthCountry: text(form.birthCountry),
    nationality: text(form.nationality),
    passportNumber: text(form.passportId),
    passportIssueDate: isoDate(form.passportIssueDate),
    passportIssuePlace: issuePlace,
    passportExpirationDate: isoDate(form.passportExpirationDate),
    mobilePhone: israeliMobilePhone(form),
    email: text(form.email),
    address: {
      street,
      city,
      postalCode: applicantMailingPostalCode(form),
    },
    ds160ApplicationId: ds160ApplicationIdFromForm(form),
  }
}

/**
 * Outbound webhook body for task visa_account.
 * @param {{ formId: string, data?: object, publicOrigin: string, secret: string, now?: number }} input
 */
export function buildVisaAccountPost({
  formId,
  data,
  publicOrigin,
  secret,
  now = Date.now(),
} = {}) {
  const id = sanitizeFormId(formId)
  const origin = String(publicOrigin || '').trim().replace(/\/+$/, '')
  if (!id) return { ok: false, error: 'Missing form id' }
  if (!secret) return { ok: false, error: 'Grok Bot is not configured' }
  if (!origin) return { ok: false, error: 'Missing payload URL' }
  const exp = now + VISA_ACCOUNT_TTL_MS
  const applicant = visaAccountApplicant(data)
  const applicantName = [applicant.firstName, applicant.lastName].filter(Boolean).join(' ')
  const post = {
    task: 'visa_account',
    formId: id,
    applicantName,
    payloadUrl: `${origin}/api/upload?grok=visa-account-payload&formId=${encodeURIComponent(id)}`,
    payloadToken: signToken({ purpose: 'visa-account-payload', formId: id, exp }, secret),
    statusUpdate: {
      url: `${origin}/api/upload?grok=visa-account-status`,
      token: signToken({ purpose: 'visa-account-status', formId: id, exp }, secret),
    },
  }
  return { ok: true, post, applicant: { formId: id, ...applicant } }
}

function verifyPurpose(token, { secret, formId, purpose, now = Date.now() }) {
  const id = sanitizeFormId(formId)
  const parsed = readToken(token, secret)
  if (!parsed.ok) return parsed
  const claims = parsed.payload || {}
  if (claims.purpose !== purpose || claims.formId !== id) return { ok: false, error: 'Invalid token' }
  if (!Number.isFinite(claims.exp) || claims.exp < now) return { ok: false, error: 'Token expired' }
  return { ok: true, formId: id }
}

export function verifyVisaAccountPayloadToken(token, options) {
  return verifyPurpose(token, { ...options, purpose: 'visa-account-payload' })
}

export function verifyVisaAccountStatusToken(token, options) {
  return verifyPurpose(token, { ...options, purpose: 'visa-account-status' })
}

/** Username only. Blank input stays blank so a success update cannot post an empty Monday comment. */
export function cleanVisaUsername(value) {
  const name = String(value ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 120)
  return name
}

/** Password and answers stay exactly as received, including case and spaces. */
export function exactVisaCredential(value) {
  return typeof value === 'string' ? value : ''
}

export function escapeMondayUpdateHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function mondayVisibleText(value) {
  return escapeMondayUpdateHtml(value).replace(/\r\n|\r|\n/g, '<br>')
}

/**
 * Accept [{ question, answer }] or { [question]: answer }.
 * Question and answer text keep their original capitalization.
 */
export function normalizeVisaSecurityQuestions(value) {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return []
      const question = exactVisaCredential(entry.question)
      const answer = exactVisaCredential(entry.answer)
      if (!question && !answer) return []
      return [{ question, answer }]
    })
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([question, answer]) => {
      const text = exactVisaCredential(answer)
      if (!question && !text) return []
      return [{ question, answer: text }]
    })
  }
  return []
}

export function visaAccountCredentialsPresent({ password, securityQuestions } = {}) {
  return Boolean(exactVisaCredential(password)) || normalizeVisaSecurityQuestions(securityQuestions).length > 0
}

/**
 * Username-only comment stays the historical plain text.
 * When a password or security questions are present, post one organized HTML body
 * so Monday keeps line breaks and characters such as # and <.
 */
export function buildVisaAccountMondayBody({
  username,
  password,
  securityQuestions,
} = {}) {
  const name = cleanVisaUsername(username)
  if (!name) return ''
  const pass = exactVisaCredential(password)
  const questions = normalizeVisaSecurityQuestions(securityQuestions)
  if (!pass && !questions.length) return `שם משתמש באתר הוויזה: ${name}`

  const lines = [
    'פרטי כניסה לאתר הוויזה',
    `שם משתמש: ${name}`,
  ]
  if (pass) lines.push(`סיסמה: ${pass}`)
  if (questions.length) {
    lines.push('שאלות אבטחה:')
    questions.forEach((entry, index) => {
      lines.push(`${index + 1}. ${entry.question}`)
      lines.push(`תשובה: ${entry.answer}`)
    })
  }
  return lines.map((line) => mondayVisibleText(line)).join('<br>')
}

export async function reportVisaAccountUsername({
  itemId,
  username,
  password,
  securityQuestions,
  fetchImpl,
  env,
} = {}) {
  const name = cleanVisaUsername(username)
  if (!name) return { posted: false, reason: 'missing_username', credentialsIncluded: false }
  const credentialsIncluded = visaAccountCredentialsPresent({ password, securityQuestions })
  const posted = await postMondayTextUpdate({
    itemId,
    body: buildVisaAccountMondayBody({ username: name, password, securityQuestions }),
    fetchImpl,
    env,
  })
  return { ...posted, credentialsIncluded }
}
