/**
 * Server-side storage for full form JSON (via /api/form-blob).
 * FORM_STORE=blob uses BLOB_READ_WRITE_TOKEN. FORM_STORE=s3 uses the document bucket.
 */
import { authHeaders } from './auth.js'

/**
 * @param {object} payload
 * @param {string} [pathnameOverride] — if provided, the server will write to this exact pathname
 *   instead of generating one from form data. Pass the blob key the form was originally loaded from.
 */
export async function saveFormBlobPayload(payload, pathnameOverride) {
  const res = await fetch('/api/form-blob', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ payload, ...(pathnameOverride ? { pathname: pathnameOverride } : {}) }),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(text.slice(0, 400) || `Blob save failed (${res.status})`)
  }
  try {
    return JSON.parse(text)
  } catch {
    return { ok: true }
  }
}

export async function listFormBlobsFromApi() {
  const res = await fetch('/api/form-blob', { headers: authHeaders() })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(text.slice(0, 400) || `List failed (${res.status})`)
  }
  return JSON.parse(text)
}

export async function fetchFormBlobPayload(pathname) {
  const res = await fetch(`/api/form-blob?pathname=${encodeURIComponent(pathname)}`, {
    headers: authHeaders(),
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(text.slice(0, 400) || `Load failed (${res.status})`)
  }
  return JSON.parse(text)
}

/**
 * Deletes the form JSON blob and any S3 objects listed in its `s3Documents` array.
 * Same-origin POST `/api/delete-form` (requires `vercel dev` or production).
 *
 * @param {string} pathname — e.g. `forms/shimi_berko_123_2026-05-09.json`
 * @returns {Promise<{ ok: boolean, pathname: string, s3Deleted: string[], s3Errors: { key: string, error: string }[] }>}
 */
export async function fetchFillStatus(formId) {
  const res = await fetch(`/api/form-blob?fillStatus=${encodeURIComponent(formId)}`, {
    headers: authHeaders(),
  })
  if (res.status === 404) return null
  const text = await res.text()
  if (!res.ok) throw new Error(text.slice(0, 400) || `Status failed (${res.status})`)
  const data = JSON.parse(text)
  if (data?.found === false) return null
  return data
}

export async function fetchPipelineStatuses() {
  const res = await fetch('/api/form-blob?pipeline=1', { headers: authHeaders() })
  const text = await res.text()
  if (!res.ok) throw new Error(text.slice(0, 400) || `Status list failed (${res.status})`)
  return JSON.parse(text)
}

export async function resetApplicantSteps(formId) {
  const res = await fetch('/api/form-blob', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ resetSteps: { formId } }),
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  if (!res.ok) throw new Error(json.error || text.slice(0, 400) || `Step reset failed (${res.status})`)
  return json
}

export async function setApplicantStatus(formId, status, { restart = false } = {}) {
  const res = await fetch('/api/form-blob', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ fillStatus: { formId, status, restart } }),
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  if (!res.ok) throw new Error(json.error || text.slice(0, 400) || `Status update failed (${res.status})`)
  return json
}

export async function deleteFormFromCloud(pathname) {
  const res = await fetch('/api/delete-form', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ pathname }),
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(text.slice(0, 400) || `Delete failed (${res.status})`)
  }
  if (!res.ok) {
    throw new Error(json.error || text.slice(0, 400) || `Delete failed (${res.status})`)
  }
  return json
}
