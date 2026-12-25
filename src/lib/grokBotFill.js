import { authHeaders } from './auth.js'

/** Ask the server to open a usvisascheduling.com account and fill Applicant Details. */
export async function startVisaAccount({
  formId,
  retry = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(formId || '').trim() || typeof fetchImpl !== 'function') {
    return { started: false, error: 'Missing form id' }
  }
  try {
    const res = await fetchImpl('/api/upload?grok=visa-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, retry: retry === true }),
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

/** Ask the server to start one approved MRV fee payment. */
export async function startVisaPayment({
  formId,
  retry = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(formId || '').trim() || typeof fetchImpl !== 'function') {
    return { started: false, error: 'Missing form id' }
  }
  try {
    const res = await fetchImpl('/api/upload?grok=payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, retry: retry === true }),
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

/** Ask the server to start only the US sign-up bot again. */
export async function startGrokSignup({
  formId,
  reviewText,
  firstName,
  lastName,
  retry = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(reviewText || '').trim() || typeof fetchImpl !== 'function') {
    return { started: false, error: 'Missing translation' }
  }
  try {
    const res = await fetchImpl('/api/upload?grok=signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, reviewText, firstName, lastName, retry: retry === true }),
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
 * Ask the server to start a Grok Bot DS-160 run for this translation.
 * The webhook key never reaches the browser.
 */
export async function startGrokBotFill({
  formId,
  reviewText,
  firstName,
  lastName,
  retry = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!String(reviewText || '').trim() || typeof fetchImpl !== 'function') {
    return { started: false, error: 'Missing translation' }
  }
  try {
    const res = await fetchImpl('/api/upload?grok=fill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, reviewText, firstName, lastName, retry: retry === true }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.started === false) {
      const missingFields = Array.isArray(data.missingFields)
        ? data.missingFields.map((field) => String(field || '').trim()).filter(Boolean)
        : []
      return {
        started: false,
        error: missingFields.length
          ? `אי אפשר להתחיל מילוי DS-160. חסרים שדות: ${missingFields.join(' · ')}`
          : (data.error || 'Grok Bot did not start the run'),
        missingFields,
      }
    }
    return { started: true, missingFields: [] }
  } catch {
    return { started: false, error: 'Grok Bot did not start the run', missingFields: [] }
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
  retry = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== 'function') return { started: false, error: 'Missing I-94 applicant fields' }
  try {
    const res = await fetchImpl('/api/upload?grok=i94', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ formId, firstName, lastName, birthDate, passportNumber, country, retry: retry === true }),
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

/** Staff write of the raw I-94 history. Stored in S3, not in the questionnaire. */
export async function storeGrokI94Result(formId, result, fetchImpl = globalThis.fetch) {
  if (!formId || typeof fetchImpl !== 'function') return false
  try {
    const res = await fetchImpl('/api/upload?grok=i94-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        formId,
        success: result?.success === true,
        history: Array.isArray(result?.history) ? result.history : [],
        error: result?.error || '',
      }),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Staff read of the history JSON stored for this form. */
export async function fetchGrokI94Result(formId, fetchImpl = globalThis.fetch) {
  if (!formId || typeof fetchImpl !== 'function') return null
  try {
    const res = await fetchImpl(`/api/upload?grok=i94-result&formId=${encodeURIComponent(formId)}`, {
      headers: authHeaders(),
    })
    if (res.status === 404) return null
    const data = await res.json().catch(() => null)
    if (!res.ok || !data || data.found === false || !Array.isArray(data.history)) return null
    return data
  } catch {
    return null
  }
}
