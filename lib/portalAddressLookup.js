/**
 * In-form address and postal-code lookups for the DS-160 questionnaire.
 * The OpenAI key stays on the server. The browser only sends the fields
 * needed for one lookup and receives a street or postal code.
 */

import { lookupPortalApplicantPostalCode } from './applicantPostalCode.js'
import { lookupPortalInstitutionStreet } from './institutionAddresses.js'

function text(value) {
  return String(value ?? '').trim().slice(0, 120)
}

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) return req.body
  if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {}
  if (Buffer.isBuffer(req.body)) {
    const raw = req.body.toString('utf8')
    return raw ? JSON.parse(raw) : {}
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  try { return JSON.parse(raw) } catch { throw new Error('Invalid JSON body') }
}

export async function handlePortalAddressLookup(req, res, {
  apiKey = process.env.OPENAI_API_KEY?.trim() || '',
  lookupInstitution = lookupPortalInstitutionStreet,
  lookupPostal = lookupPortalApplicantPostalCode,
} = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return json(res, 405, { error: 'Method not allowed' })
  }

  let body
  try {
    body = await readBodyJson(req)
  } catch {
    return json(res, 400, { error: 'Invalid JSON body' })
  }

  const kind = text(body?.kind)
  try {
    if (kind === 'institution') {
      const result = await lookupInstitution(
        {
          name: text(body.name),
          city: text(body.city),
          state: text(body.state),
          country: text(body.country),
        },
        apiKey,
        { log: (message) => console.log('[lookup-address]', message) },
      )
      return json(res, 200, {
        street: result.street || '',
        city: result.city || '',
        postalCode: result.postalCode || '',
        source: result.source || 'none',
        found: !!result.found,
      })
    }

    if (kind === 'postal') {
      const field = text(body.field)
      const result = await lookupPostal(
        {
          mailingAddressSame: field === 'mailingZip' ? 'no' : 'yes',
          addressStreet: text(body.street),
          addressStreet2: text(body.street2),
          addressCity: text(body.city),
          addressState: text(body.state),
          addressCountry: text(body.country),
          mailingStreet: text(body.street),
          mailingStreet2: text(body.street2),
          mailingCity: text(body.city),
          mailingState: text(body.state),
          mailingCountry: text(body.country),
          addressZip: '',
          mailingZip: '',
        },
        field,
        apiKey,
        { log: (message) => console.log('[lookup-address]', message) },
      )
      return json(res, 200, {
        postalCode: result.postalCode || '',
        source: result.source || 'none',
        found: !!result.found,
      })
    }

    return json(res, 400, { error: 'Unknown lookup kind' })
  } catch (err) {
    console.error('[lookup-address]', err)
    return json(res, 500, { error: 'Lookup failed' })
  }
}
