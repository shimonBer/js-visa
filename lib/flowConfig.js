/**
 * Ordered stage pipeline. Edge Config key `flowStages` overrides this
 * when EDGE_CONFIG is set. I-94 stays a background check; that is display
 * behavior in src/lib/flowStages.js, not part of this config.
 */

export const FLOW_STAGE_IDS = ['filling', 'i94', 'translation', 'ds-160', 'monday', 'signup', 'payment']

export const DEFAULT_FLOW_STAGES = [
  { id: 'filling', enabled: true, mode: 'manual', retryable: false },
  { id: 'i94', enabled: true, mode: 'auto', retryable: true },
  { id: 'translation', enabled: true, mode: 'manual', retryable: true },
  { id: 'ds-160', enabled: true, mode: 'manual', retryable: true },
  { id: 'monday', enabled: true, mode: 'auto', retryable: true },
  { id: 'signup', enabled: false, mode: 'manual', retryable: true },
  { id: 'payment', enabled: false, mode: 'manual', retryable: true },
]

const DEFAULT_BY_ID = Object.fromEntries(DEFAULT_FLOW_STAGES.map((stage) => [stage.id, stage]))
const KNOWN = new Set(FLOW_STAGE_IDS)
const TTL_MS = 20_000

function cloneStages(stages) {
  return stages.map((stage) => ({ ...stage }))
}

function fallbackStage(id) {
  return { ...DEFAULT_BY_ID[id] }
}

/**
 * Keep known ids, in the order they arrived, and append anything missing.
 * @param {unknown} input
 */
export function normalizeFlowStages(input) {
  const source = Array.isArray(input) ? input : []
  const seen = new Set()
  const stages = []
  for (const row of source) {
    if (!row || typeof row !== 'object') continue
    const id = String(row.id || '').trim()
    if (!KNOWN.has(id) || seen.has(id)) continue
    seen.add(id)
    const base = DEFAULT_BY_ID[id]
    const mode = id === 'payment'
      ? 'manual'
      : (row.mode === 'auto' || row.mode === 'manual' ? row.mode : base.mode)
    stages.push({
      id,
      enabled: typeof row.enabled === 'boolean' ? row.enabled : base.enabled,
      mode,
      retryable: id === 'filling' ? false : (typeof row.retryable === 'boolean' ? row.retryable : base.retryable),
    })
  }
  for (const id of FLOW_STAGE_IDS) {
    if (!seen.has(id)) stages.push(fallbackStage(id))
  }
  return stages
}

function stageOf(config, stageId) {
  const list = Array.isArray(config) ? config : DEFAULT_FLOW_STAGES
  return list.find((stage) => stage && stage.id === stageId) || null
}

export function isStageEnabled(config, stageId) {
  const stage = stageOf(config, stageId)
  return stage?.enabled === true
}

export function getStageMode(config, stageId) {
  if (stageId === 'payment') return 'manual'
  const stage = stageOf(config, stageId)
  if (stage?.mode === 'auto' || stage?.mode === 'manual') return stage.mode
  return DEFAULT_BY_ID[stageId]?.mode || 'manual'
}

export function isStageAuto(config, stageId) {
  return isStageEnabled(config, stageId) && getStageMode(config, stageId) === 'auto'
}

export function isStageRetryable(config, stageId) {
  if (stageId === 'filling') return false
  if (!isStageEnabled(config, stageId)) return false
  return stageOf(config, stageId)?.retryable === true
}

export function getOrderedStages(config) {
  return normalizeFlowStages(Array.isArray(config) ? config : DEFAULT_FLOW_STAGES)
}

let cache = { at: 0, value: null, source: 'default' }

async function readEdgeItem(key) {
  const { get } = await import('@vercel/edge-config')
  return get(key)
}

let readFlowStages = readEdgeItem

/** @param {typeof readEdgeItem | null} reader */
export function setFlowConfigReaderForTests(reader) {
  readFlowStages = typeof reader === 'function' ? reader : readEdgeItem
  cache = { at: 0, value: null, source: 'default' }
}

export function resetFlowConfigCacheForTests() {
  cache = { at: 0, value: null, source: 'default' }
}

/**
 * @returns {Promise<{ stages: typeof DEFAULT_FLOW_STAGES, source: 'edge-config' | 'default' }>}
 */
export async function getFlowConfig() {
  if (!process.env.EDGE_CONFIG) {
    return { stages: cloneStages(DEFAULT_FLOW_STAGES), source: 'default' }
  }
  const now = Date.now()
  if (cache.value && now - cache.at < TTL_MS) {
    return { stages: cloneStages(cache.value), source: cache.source }
  }
  try {
    const raw = await readFlowStages('flowStages')
    if (!Array.isArray(raw)) {
      const stages = cloneStages(DEFAULT_FLOW_STAGES)
      cache = { at: now, value: stages, source: 'default' }
      return { stages: cloneStages(stages), source: 'default' }
    }
    const stages = normalizeFlowStages(raw)
    cache = { at: now, value: stages, source: 'edge-config' }
    return { stages: cloneStages(stages), source: 'edge-config' }
  } catch (err) {
    console.warn('[flow-config] edge config unread', err?.message || err)
    const stages = cloneStages(DEFAULT_FLOW_STAGES)
    cache = { at: now, value: stages, source: 'default' }
    return { stages: cloneStages(stages), source: 'default' }
  }
}

/**
 * Manual triggers get an HTTP error. Automatic triggers are a silent skip.
 * @param {string} stageId
 * @param {{ retry?: boolean, automatic?: boolean }} [opts]
 */
export async function gateStageDispatch(stageId, opts = {}) {
  const { stages } = await getFlowConfig()
  if (!isStageEnabled(stages, stageId)) {
    if (opts.automatic) return { ok: false, silent: true, stages }
    return { ok: false, silent: false, status: 403, body: { error: 'stage_disabled', stageId }, stages }
  }
  // Generic automatic dispatch stays off. A successful signup may start
  // payment later, and only when the payment stage is enabled.
  if (stageId === 'payment' && opts.automatic) {
    return { ok: false, silent: true, stages }
  }
  if (opts.automatic && !isStageAuto(stages, stageId)) {
    return { ok: false, silent: true, stages }
  }
  if (opts.retry && !isStageRetryable(stages, stageId)) {
    return { ok: false, silent: false, status: 409, body: { error: 'stage_not_retryable', stageId }, stages }
  }
  return { ok: true, silent: false, stages }
}
