import { authHeaders } from './auth.js'

async function readJson(res) {
  const text = await res.text()
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return { error: text.slice(0, 300) }
  }
}

/** The OpenAI rollback still rewrites intake in the browser. The bot does that itself. */
export function translatorRewritesIntake(mode) {
  return mode === 'openai'
}

export async function fetchDs160TranslateMode(fetchImpl = globalThis.fetch) {
  const res = await fetchImpl('/api/ds160/translate/mode', { headers: authHeaders() })
  const json = await readJson(res)
  if (!res.ok) throw new Error(json.error || `Translate mode failed (${res.status})`)
  return json.mode === 'openai' ? 'openai' : 'routine'
}

export async function startDs160Translation({ formId, pathname, force = false } = {}, fetchImpl = globalThis.fetch) {
  const body = { formId, force: force === true }
  const path = String(pathname || '').trim()
  if (path) body.pathname = path
  const res = await fetchImpl('/api/ds160/translate/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
  })
  const json = await readJson(res)
  if (!res.ok) {
    const err = new Error(json.detail || json.error || `Translate failed (${res.status})`)
    err.status = json.status || ''
    err.detail = json.detail || ''
    throw err
  }
  return json
}

export async function fetchDs160TranslationStatus(formId, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`/api/ds160/translate/status?formId=${encodeURIComponent(formId)}`, {
    headers: authHeaders(),
  })
  const json = await readJson(res)
  if (!res.ok) throw new Error(json.error || `Status failed (${res.status})`)
  return json
}

export async function retryDs160MondayUpload(formId, fetchImpl = globalThis.fetch, options = {}) {
  const res = await fetchImpl('/api/ds160/translate/monday-retry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({
      formId,
      retry: options.retry === true,
      automatic: options.automatic === true,
    }),
  })
  const json = await readJson(res)
  if (!res.ok && !json.mondayUpload) {
    throw new Error(json.mondayUploadError || json.error || 'Monday upload failed')
  }
  return json
}

export function translationJobIsRunning(status) {
  return status === 'queued' || status === 'processing'
}

export function translationJobNeedsPoll(status) {
  if (!status || typeof status !== 'object') return translationJobIsRunning(status)
  if (translationJobIsRunning(status.status)) return true
  if (status.status !== 'valid') return false
  if (status.pdfStatus === 'pending') return true
  return status.mondayUpload === 'pending'
}

/**
 * Opening or switching to a form must not pop the translation review.
 * A stored, running, or finished translation stays closed until the user
 * opens it in that session.
 */
export function translationReviewShouldOpen() {
  return false
}

/** Keep a review the user opened; never reopen one they closed or never opened. */
export function reviewDialogVisible({ open = false, dismissed = false, reveal = false } = {}) {
  if (dismissed) return false
  if (reveal) return true
  return Boolean(open)
}
