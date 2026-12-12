import { authHeaders } from './auth.js'

/**
 * Ask the server to start a Grok Bot DS-160 run for this translation.
 * The webhook key never reaches the browser.
 */
export async function startGrokBotFill({
  formId,
  reviewText,
  firstName,
  lastName,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(reviewText || '').trim() || typeof fetchImpl !== 'function') {
    return { started: false, error: 'Missing translation' }
  }
  try {
    const res = await fetchImpl('/api/upload?grok=fill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, reviewText, firstName, lastName }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.started === false) {
      return { started: false, error: data.error || 'Grok Bot did not start the run' }
    }
    return { started: true }
  } catch {
    return { started: false, error: 'Grok Bot did not start the run' }
  }
}

/**
 * Start an I-94 travel-history lookup. The browser only sends the five
 * applicant fields; the webhook key stays on the server.
 */
export async function startGrokI94Fill({
  formId,
  firstName,
  lastName,
  birthDate,
  passportNumber,
  country,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== 'function') return { started: false, error: 'Missing I-94 applicant fields' }
  try {
    const res = await fetchImpl('/api/upload?grok=i94', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, firstName, lastName, birthDate, passportNumber, country }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.status === 503) {
      return { started: false, notConfigured: true, error: data.error || 'Grok Bot is not configured' }
    }
    if (!res.ok || data.started === false) {
      return { started: false, error: data.error || 'Grok Bot did not start the run' }
    }
    return { started: true }
  } catch {
    return { started: false, error: 'Grok Bot did not start the run' }
  }
}

/** Staff read of the history JSON the I-94 bot stored for this form. */
export async function fetchGrokI94Result(formId, fetchImpl = globalThis.fetch) {
  if (!formId || typeof fetchImpl !== 'function') return null
  try {
    const res = await fetchImpl(`/api/upload?grok=i94-result&formId=${encodeURIComponent(formId)}`, {
      headers: authHeaders(),
    })
    if (res.status === 404) return null
    const data = await res.json().catch(() => null)
    if (!res.ok || !data || !Array.isArray(data.history)) return null
    return data
  } catch {
    return null
  }
}
