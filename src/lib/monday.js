/**
 * Browser client for POST /api/monday (Vercel serverless).
 * Secrets stay on the server; this module only sends applicant name + PDF base64.
 */
import { authHeaders } from './auth.js'

/**
 * Full URL or path to the Monday integration handler (POST).
 * Production: `/api/monday`. Local: set `VITE_MONDAY_API_URL` to e.g. `http://localhost:3000/api/monday` when using `vercel dev`.
 *
 * @param {{ apiBase?: string }} [opts]
 * @returns {string}
 */
export function getMondayApiBase(opts = {}) {
  if (opts.apiBase) return String(opts.apiBase).replace(/\/$/, '')
  const explicit = import.meta.env.VITE_MONDAY_API_URL
  if (explicit) return String(explicit).replace(/\/$/, '')
  return '/api/monday'
}

/**
 * Derives the monday-lookup endpoint URL from the monday base URL.
 * @param {{ apiBase?: string }} [opts]
 */
function getMondayLookupUrl(opts = {}) {
  return getMondayApiBase(opts).replace(/\/monday$/, '/monday-lookup')
}

/**
 * Search for an existing Monday board item by phone, then by email if the phone misses.
 *
 * @param {{ phone?: string, email?: string }} params
 * @param {{ apiBase?: string }} [opts]
 * @returns {Promise<{ found: true, itemId: string, itemName: string, itemUrl?: string } | { found: false }>}
 */
export async function searchMondayItem({ phone, email } = {}, opts = {}) {
  const url = getMondayLookupUrl(opts)
  const phoneStr = String(phone || '').trim()
  const emailStr = String(email || '').trim()
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({
      ...(phoneStr ? { phone: phoneStr } : {}),
      ...(emailStr ? { email: emailStr } : {}),
    }),
  })

  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`Monday lookup returned invalid JSON (${res.status}): ${text.slice(0, 200)}`)
  }

  if (!res.ok) {
    throw new Error(typeof json.error === 'string' ? json.error : `Lookup failed (${res.status})`)
  }

  if (json.found === true && typeof json.itemId === 'string') {
    return {
      found: true,
      itemId: json.itemId,
      itemName: String(json.itemName || json.itemId),
      ...(typeof json.itemUrl === 'string' && json.itemUrl.trim() ? { itemUrl: json.itemUrl.trim() } : {}),
    }
  }
  return { found: false }
}

/**
 * Send a PDF to an existing Monday card. The server skips the upload when no card exists.
 *
 * @param {object} payload
 * @param {string} payload.applicantName
 * @param {string} payload.pdfBase64
 * @param {string} [payload.phone] — applicant phone for Monday lookup / column population
 * @param {string} [payload.email] — applicant email for Monday lookup / column population
 * @param {string} [payload.mondayItemId] — pre-stored Monday item id (skips lookup)
 * @param {string} [payload.fileName] — PDF name stored on the Monday card
 * @param {string} [payload.updateBody] — plain-text update shown with the file
 * @param {string} [payload.status]
 * @param {Record<string, unknown>} [payload.metadata]
 * @param {{ apiBase?: string }} [opts]
 * @returns {Promise<{ success: true, itemId: string, isNew: false, itemUrl: string, fileUpload: Record<string, unknown> }>}
 */
export async function sendPdfToMonday(payload, opts = {}) {
  const postUrl = getMondayApiBase(opts)
  if (!postUrl) {
    throw new Error(
      'Monday API URL is not configured. Use production build, `vercel dev`, or set VITE_MONDAY_API_URL.',
    )
  }

  const res = await fetch(postUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({
      applicantName: payload.applicantName,
      pdfBase64: payload.pdfBase64,
      ...(payload.phone != null && String(payload.phone).trim() ? { phone: String(payload.phone).trim() } : {}),
      ...(payload.email != null && String(payload.email).trim() ? { email: String(payload.email).trim() } : {}),
      ...(payload.mondayItemId != null && String(payload.mondayItemId).trim()
        ? { mondayItemId: String(payload.mondayItemId).trim() }
        : {}),
      ...(payload.fileName != null && String(payload.fileName).trim()
        ? { fileName: String(payload.fileName).trim() }
        : {}),
      ...(payload.updateBody != null && String(payload.updateBody).trim()
        ? { updateBody: String(payload.updateBody).trim() }
        : {}),
      ...(payload.status != null && payload.status !== '' ? { status: payload.status } : {}),
      ...(payload.metadata && typeof payload.metadata === 'object' ? { metadata: payload.metadata } : {}),
      ...(payload.automatic === true ? { automatic: true } : {}),
      ...(payload.retry === true ? { retry: true } : {}),
    }),
  })

  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`Monday API returned invalid JSON (${res.status}): ${text.slice(0, 200)}`)
  }

  if (!res.ok || json.success === false) {
    const err = new Error(typeof json.error === 'string' ? json.error : `Request failed (${res.status})`)
    if (typeof json.code === 'string' && json.code) err.code = json.code
    if (json.skipped === true) err.skipped = true
    throw err
  }

  if (json.success !== true || typeof json.itemId !== 'string') {
    throw new Error('Monday API returned an unexpected success payload')
  }

  return {
    success: true,
    itemId: json.itemId,
    isNew: false,
    itemUrl: typeof json.itemUrl === 'string' ? json.itemUrl : '',
    fileUpload: /** @type {Record<string, unknown>} */ (json.fileUpload ?? {}),
  }
}
