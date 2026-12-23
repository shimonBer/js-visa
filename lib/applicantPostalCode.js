/**
 * Look up a missing applicant home or mailing postal code from that
 * applicant's own street and city.
 *
 * The institution-address lookup in this repo is for employers and schools,
 * and the DS-160 preparer block has its own office zip. Neither is an
 * applicant address, so this lookup never reads those fields and never
 * substitutes them when the applicant zip is empty.
 */

import { OPENAI_MODELS } from './openaiModels.js'
import {
  applicantMailingPostalCode,
  cleanPostalCode,
  isMissingPostalCode,
  usablePostalCode,
} from './postalCode.js'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

const SYSTEM_PROMPT = `You find the postal code of one private residential address.
Search the web and reply with JSON only:
{"postal_code":"<code or empty>","source":"<url you took it from>","confidence":"high"|"low"}

Rules:
- Use only the street, city, and country given in the user message. That is the applicant's own home or mailing address.
- Do not use a visa preparer, lawyer, agency, employer, school, or organization address, even if it is in the same city.
- Do not return a nearby office, campus, or municipal building code in place of the residence.
- Prefer official postal sources for that country.
- If you cannot verify the postal code of that exact street and city, return an empty postal_code with confidence "low". Never guess.`

function text(value) {
  return String(value || '').trim()
}

function mailingDiffers(data) {
  return String(data?.mailingAddressSame || '').trim().toLowerCase() === 'no'
}

/** Applicant address used for one missing zip. Never a preparer or institution. */
export function applicantPostalLookupTarget(data, field) {
  const form = data && typeof data === 'object' ? data : {}
  if (field === 'mailingZip') {
    return {
      field: 'mailingZip',
      street: [text(form.mailingStreet), text(form.mailingStreet2)].filter(Boolean).join(', '),
      city: text(form.mailingCity),
      state: text(form.mailingState),
      country: text(form.mailingCountry) || text(form.addressCountry),
    }
  }
  return {
    field: 'addressZip',
    street: [text(form.addressStreet), text(form.addressStreet2)].filter(Boolean).join(', '),
    city: text(form.addressCity),
    state: text(form.addressState),
    country: text(form.addressCountry),
  }
}

function lookupQuery(target) {
  return [target.street, target.city, target.state, target.country].filter(Boolean).join(', ')
}

/**
 * @returns {Promise<{postalCode: string, source: string, confidence: string}|null>}
 */
export async function lookupApplicantPostalCode(
  target,
  apiKey,
  { fetchImpl = fetch, model = OPENAI_MODELS.addressLookup, timeoutMs = 30_000 } = {},
) {
  const query = lookupQuery(target || {})
  if (!apiKey || !target?.street || !target?.city || !query) return null

  const response = await fetchImpl(OPENAI_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: query },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`postal lookup HTTP ${response.status}`)

  const payload = await response.json()
  const content = payload?.choices?.[0]?.message?.content?.trim()
  if (!content) return null
  const json = content.match(/\{[\s\S]*\}/)
  if (!json) return null

  let parsed
  try {
    parsed = JSON.parse(json[0])
  } catch {
    return null
  }

  if (String(parsed.confidence || '').toLowerCase() !== 'high') return null
  const postalCode = usablePostalCode(parsed.postal_code)
  if (!postalCode) return null
  return {
    postalCode,
    source: String(parsed.source ?? '').trim(),
    confidence: 'high',
  }
}

async function lookupWithRetry(target, apiKey, options) {
  let found = null
  for (let attempt = 0; attempt < 2 && !found; attempt += 1) {
    try {
      found = await lookupApplicantPostalCode(target, apiKey, options)
    } catch (err) {
      options.log?.(`[postal-lookup] ${target.field} failed: ${err.message}`)
      break
    }
  }
  return found
}

/**
 * Fill missing applicant home/mailing zips from the applicant's own address.
 * Existing applicant values are left unchanged. Does not invent a code.
 *
 * @returns {Promise<{ data: object, resolved: object[], unresolved: object[], changed: boolean }>}
 */
export async function resolveApplicantPostalCodes(
  data,
  apiKey,
  { fetchImpl = fetch, model, log = () => {}, timeoutMs, lookup = lookupWithRetry } = {},
) {
  const form = data && typeof data === 'object' ? { ...data } : {}
  const resolved = []
  const unresolved = []
  const fields = ['addressZip']
  if (mailingDiffers(form)) fields.push('mailingZip')

  for (const field of fields) {
    if (!isMissingPostalCode(form[field])) {
      form[field] = usablePostalCode(form[field])
      continue
    }
    const target = applicantPostalLookupTarget(form, field)
    if (!target.street || !target.city) {
      unresolved.push({
        field,
        reason: `חסרה כתובת מגורים לחיפוש מיקוד (${field})`,
        street: target.street,
        city: target.city,
      })
      continue
    }
    if (!apiKey) {
      unresolved.push({
        field,
        reason: 'לא ניתן לחפש מיקוד: שירות החיפוש אינו מוגדר',
        street: target.street,
        city: target.city,
      })
      continue
    }
    const found = await lookup(target, apiKey, { fetchImpl, model, timeoutMs, log })
    if (!found?.postalCode) {
      unresolved.push({
        field,
        reason: `לא נמצא מיקוד מאומת לכתובת המבקש ${target.street}, ${target.city}`,
        street: target.street,
        city: target.city,
      })
      log(`[postal-lookup] No verified postal code for ${target.street}, ${target.city}`)
      continue
    }
    form[field] = found.postalCode
    resolved.push({
      field,
      postalCode: found.postalCode,
      source: found.source || '',
      street: target.street,
      city: target.city,
    })
    log(`[postal-lookup] ${target.street}, ${target.city} → ${found.postalCode}` +
      (found.source ? ` (${found.source})` : ''))
  }

  if (!mailingDiffers(form) && isMissingPostalCode(form.mailingZip) && !isMissingPostalCode(form.addressZip)) {
    form.mailingZip = usablePostalCode(form.addressZip)
  }

  const changed = resolved.length > 0 ||
    usablePostalCode(data?.addressZip) !== usablePostalCode(form.addressZip) ||
    usablePostalCode(data?.mailingZip) !== usablePostalCode(form.mailingZip)

  return {
    data: form,
    resolved,
    unresolved,
    changed,
    mailingPostalCode: applicantMailingPostalCode(form),
  }
}

/**
 * One in-form postal lookup for the applicant's own home or mailing address.
 * Never reads a preparer, employer, school, or organization zip.
 */
export async function lookupPortalApplicantPostalCode(
  data,
  field,
  apiKey,
  options = {},
) {
  const form = data && typeof data === 'object' ? data : {}
  if (field !== 'addressZip' && field !== 'mailingZip') {
    return { postalCode: '', source: 'none', found: false }
  }
  if (field === 'mailingZip' && !mailingDiffers(form)) {
    return { postalCode: '', source: 'none', found: false }
  }
  if (!isMissingPostalCode(form[field])) {
    return { postalCode: usablePostalCode(form[field]), source: 'existing', found: false }
  }
  const target = applicantPostalLookupTarget(form, field)
  if (!target.street || !target.city) {
    return { postalCode: '', source: 'none', found: false }
  }
  if (!apiKey) {
    return { postalCode: '', source: 'unavailable', found: false }
  }
  const found = await lookupWithRetry(target, apiKey, options)
  if (!found?.postalCode) {
    return { postalCode: '', source: 'none', found: false }
  }
  return {
    postalCode: found.postalCode,
    source: 'lookup',
    found: true,
    lookupSource: found.source || '',
  }
}

export function missingPostalDispatchError(unresolved, data) {
  if (applicantMailingPostalCode(data)) return ''
  const first = Array.isArray(unresolved) ? unresolved[0] : null
  if (first?.reason) return first.reason
  return 'חסר מיקוד לכתובת המבקש, וההרשמה לשגרירות לא נשלחה'
}

export { cleanPostalCode }
