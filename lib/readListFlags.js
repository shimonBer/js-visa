/**
 * Edge Config key `readListFromDb`.
 * Missing, false, or unread stays on today's S3/Blob list path.
 * "compare" serves S3 and checks Postgres in the background.
 * true serves Postgres and falls back to S3 on error or timeout.
 */

const TTL_MS = 15_000

let cache = { at: 0, value: null }
let reader = defaultReader

async function defaultReader() {
  if (!process.env.EDGE_CONFIG) return false
  const { get } = await import('@vercel/edge-config')
  return get('readListFromDb')
}

export function setReadListFromDbReaderForTests(next) {
  reader = typeof next === 'function' ? next : defaultReader
  cache = { at: 0, value: null }
}

export function normalizeReadListMode(raw) {
  if (raw === true || raw === 'true') return 'db'
  if (raw === 'compare') return 'compare'
  return 'off'
}

export async function readListMode() {
  const now = Date.now()
  if (cache.value && now - cache.at < TTL_MS) return cache.value
  try {
    const mode = normalizeReadListMode(await reader())
    cache = { at: now, value: mode }
    return mode
  } catch (err) {
    console.warn('[jvisa-read-list] readListFromDb unread', err?.message || err)
    cache = { at: now, value: 'off' }
    return 'off'
  }
}
