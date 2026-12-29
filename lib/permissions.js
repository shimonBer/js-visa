/**
 * Role permissions live only in Edge Config key `jvisaPermissions`.
 * The portal reads them on the server. A missing or invalid value fails closed.
 */

export const PERMISSION_KEYS = [
  'casesRead',
  'casesCreate',
  'casesEdit',
  'groupsManage',
  'groupUpdate',
  'casesCopy',
  'documentsRead',
  'documentsUpload',
  'documentsDownload',
  'linksManage',
  'i94Check',
  'translate',
  'translateGroup',
  'editTranslation',
  'approveTranslation',
  'fillDS160',
  'submitDS160',
  'embassyRegister',
  'mondaySync',
  'archive',
  'restore',
  'renew',
  'caseHistory',
  'usersManage',
  'documentsDelete',
  'settingsManage',
  'integrationsManage',
  'bulkExport',
  'securityLogRead',
  'endMigration',
]

export const PERMISSIONS_UNAVAILABLE = 'לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע'
export const PERMISSION_DENIED = 'אין הרשאה לפעולה זו'

const TTL_MS = 5_000
const ROLES = new Set(['ADMIN', 'AGENT'])

let cache = { at: 0, value: null }

async function readEdgeItem(key) {
  const { get } = await import('@vercel/edge-config')
  return get(key)
}

let readPermissions = readEdgeItem

/** @param {typeof readEdgeItem | null} reader */
export function setPermissionsReaderForTests(reader) {
  readPermissions = typeof reader === 'function' ? reader : readEdgeItem
  cache = { at: 0, value: null }
}

export function resetPermissionsCacheForTests() {
  cache = { at: 0, value: null }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @param {unknown} raw
 * @returns {{ ok: true, policy: { schemaVersion: number, revision: number, ADMIN: Record<string, boolean>, AGENT: Record<string, boolean> } } | { ok: false, reason: string }}
 */
export function normalizePermissions(raw) {
  if (!isPlainObject(raw)) return { ok: false, reason: 'invalid_shape' }
  if (raw.schemaVersion !== 1) return { ok: false, reason: 'invalid_schema' }
  if (!Number.isInteger(raw.revision) || raw.revision < 1) return { ok: false, reason: 'invalid_revision' }
  const policy = { schemaVersion: 1, revision: raw.revision, ADMIN: {}, AGENT: {} }
  for (const role of ROLES) {
    const block = raw[role]
    if (!isPlainObject(block)) return { ok: false, reason: `invalid_${role}` }
    for (const key of PERMISSION_KEYS) {
      if (typeof block[key] !== 'boolean') return { ok: false, reason: `invalid_${role}_${key}` }
      policy[role][key] = block[key]
    }
  }
  return { ok: true, policy }
}

export async function loadPermissions() {
  const now = Date.now()
  if (cache.value && now - cache.at < TTL_MS) return cache.value
  try {
    const { isAuthFromDbOn, readDbPermissions } = await import('./authDb.js')
    if (await isAuthFromDbOn()) {
      const parsed = await readDbPermissions()
      if (!parsed.ok) {
        console.warn('[permissions] db permissions invalid', parsed.reason)
        const failed = { ok: false, status: 503, error: PERMISSIONS_UNAVAILABLE }
        cache = { at: now, value: failed }
        return failed
      }
      const loaded = { ok: true, policy: parsed.policy }
      cache = { at: now, value: loaded }
      return loaded
    }
    const raw = await readPermissions('jvisaPermissions')
    const parsed = normalizePermissions(raw)
    if (!parsed.ok) {
      console.warn('[permissions] invalid jvisaPermissions', parsed.reason)
      const failed = { ok: false, status: 503, error: PERMISSIONS_UNAVAILABLE }
      cache = { at: now, value: failed }
      return failed
    }
    const loaded = { ok: true, policy: parsed.policy }
    cache = { at: now, value: loaded }
    return loaded
  } catch (err) {
    console.warn('[permissions] permission source unread', err?.message || err)
    const failed = { ok: false, status: 503, error: PERMISSIONS_UNAVAILABLE }
    cache = { at: now, value: failed }
    return failed
  }
}

export function capabilitiesFor(policy, role) {
  if (!policy || !ROLES.has(role)) return {}
  const source = policy[role] || {}
  const out = {}
  for (const key of PERMISSION_KEYS) out[key] = source[key] === true
  return out
}

export function roleAllows(policy, role, permission) {
  if (!PERMISSION_KEYS.includes(permission)) return false
  return policy?.[role]?.[permission] === true
}
