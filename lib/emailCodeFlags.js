/**
 * Edge Config key `emailCodeLogin`.
 * Missing, false, or unread keeps today's password login page.
 */

const TTL_MS = 15_000

let cache = { at: 0, value: null }
let reader = defaultReader

async function defaultReader() {
  if (!process.env.EDGE_CONFIG) return false
  const { get } = await import('@vercel/edge-config')
  return get('emailCodeLogin')
}

export function setEmailCodeLoginReaderForTests(next) {
  reader = typeof next === 'function' ? next : defaultReader
  cache = { at: 0, value: null }
}

export function resetEmailCodeLoginCacheForTests() {
  cache = { at: 0, value: null }
}

export function normalizeEmailCodeLoginFlag(raw) {
  return raw === true || raw === 'true'
}

export async function isEmailCodeLoginSwitchOn() {
  const now = Date.now()
  if (cache.value != null && now - cache.at < TTL_MS) return cache.value
  try {
    const on = normalizeEmailCodeLoginFlag(await reader())
    cache = { at: now, value: on }
    return on
  } catch (err) {
    console.warn('[jvisa-auth] emailCodeLogin unread', err?.message || err)
    cache = { at: now, value: false }
    return false
  }
}
