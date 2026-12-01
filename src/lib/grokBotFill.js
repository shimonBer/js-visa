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
