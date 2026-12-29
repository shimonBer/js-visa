/**
 * Phase-1 kill switches. Edge Config keys `dbShadowWrite` and `queueShadow`.
 * Missing, unread, or non-true values stay off. Cached so a write does not
 * add an Edge Config round trip on every save.
 */

const TTL_MS = 15_000
const OFF = Object.freeze({ dbShadowWrite: false, queueShadow: false })

let cache = { at: 0, value: null }
let reader = defaultReader
let flagsReadCount = 0

async function defaultReader(key) {
  const { get } = await import('@vercel/edge-config')
  return get(key)
}

export function setShadowFlagsReaderForTests(next) {
  reader = typeof next === 'function' ? next : defaultReader
  cache = { at: 0, value: null }
}

export function resetShadowFlagsCacheForTests() {
  cache = { at: 0, value: null }
  flagsReadCount = 0
}

export function shadowFlagsReadCountForTests() {
  return flagsReadCount
}

function asBool(value) {
  return value === true || value === 'true'
}

/**
 * @returns {Promise<{ dbShadowWrite: boolean, queueShadow: boolean }>}
 */
export async function getShadowFlags() {
  if (!process.env.EDGE_CONFIG && reader === defaultReader) return OFF
  const now = Date.now()
  if (cache.value && now - cache.at < TTL_MS) return cache.value
  flagsReadCount += 1
  try {
    const [dbRaw, queueRaw] = await Promise.all([
      reader('dbShadowWrite'),
      reader('queueShadow'),
    ])
    const value = {
      dbShadowWrite: asBool(dbRaw),
      queueShadow: asBool(queueRaw),
    }
    cache = { at: now, value }
    return value
  } catch (err) {
    console.warn('[jvisa-shadow] flags unread', err?.message || err)
    cache = { at: now, value: OFF }
    return OFF
  }
}

export async function isDbShadowWriteOn() {
  const flags = await getShadowFlags()
  return flags.dbShadowWrite === true
}

export async function isQueueShadowOn() {
  const flags = await getShadowFlags()
  return flags.queueShadow === true
}
