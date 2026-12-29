import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import process from 'node:process'
import { contactFieldsForForm, contactFromMondayItem } from './mondayItemContact.js'
import { matchMondayPeople } from './mondayPeople.js'
import { assignMondayMatch } from './formAssignment.js'
import { shadowMondayInbox } from './shadowPhase2.js'

const MONDAY_URL = 'https://api.monday.com/v2'
const DEFAULT_TRIGGER = 'נמכר-פתיחת בקשה'
const ITEM_QUERY = `query GetItemWithSubitems($ids: [ID!]!, $columnIds: [String!]) {
  items(ids: $ids) {
    id
    name
    url
    state
    board { id }
    parent_item { id name url }
    column_values(ids: $columnIds) { id text value }
    subitems {
      id
      name
      url
      state
      board { id }
    }
  }
}`

export function normalizeLabel(value) {
  return String(value ?? '').normalize('NFC').trim()
}

function logEvent(event, fields = {}) {
  const safe = {}
  for (const [key, value] of Object.entries(fields)) {
    if (/secret|token|authorization|header/i.test(key)) continue
    safe[key] = value
  }
  console.log(JSON.stringify({ event, ...safe }))
}

function secretMatches(provided, expected) {
  const a = Buffer.from(String(provided ?? ''))
  const b = Buffer.from(String(expected ?? ''))
  if (a.length === 0 || a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function headerValue(req, name) {
  const headers = req?.headers || {}
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue
    return Array.isArray(value) ? String(value[0] || '') : String(value || '')
  }
  return ''
}

function decodeQueryPart(value) {
  try {
    return decodeURIComponent(String(value).replace(/\+/g, '%2B'))
  } catch {
    return ''
  }
}

/** Read `secret` from the raw query so a base64 `+` or trailing `=` is kept. */
function querySecret(req) {
  const rawUrl = String(req?.url || '')
  const query = rawUrl.slice(rawUrl.indexOf('?') + 1).split('#')[0]
  if (rawUrl.includes('?')) {
    for (const part of query.split('&')) {
      const eq = part.indexOf('=')
      if (eq === -1) continue
      if (decodeQueryPart(part.slice(0, eq)) !== 'secret') continue
      return decodeQueryPart(part.slice(eq + 1)).trim()
    }
  }
  const fromQuery = req?.query?.secret
  const fallback = typeof fromQuery === 'string'
    ? fromQuery
    : Array.isArray(fromQuery)
      ? String(fromQuery[0] || '')
      : ''
  return fallback.trim()
}

function verifyHs256(token, secret) {
  const raw = String(token || '').replace(/^Bearer\s+/i, '').trim()
  const parts = raw.split('.')
  if (parts.length !== 3) return false
  let given
  try {
    given = Buffer.from(parts[2], 'base64url')
  } catch {
    return false
  }
  const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest()
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (payload?.exp != null && Number(payload.exp) < Date.now() / 1000) return false
  } catch {
    return false
  }
  return true
}

async function readJson(req) {
  if (typeof req?.body === 'string') return req.body.trim() ? JSON.parse(req.body) : {}
  if (Buffer.isBuffer(req?.body)) {
    const raw = req.body.toString('utf8')
    return raw.trim() ? JSON.parse(raw) : {}
  }
  if (req?.body && typeof req.body === 'object') return req.body
  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    const chunks = []
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    const raw = Buffer.concat(chunks).toString('utf8')
    return raw.trim() ? JSON.parse(raw) : {}
  }
  return {}
}

function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length <= 1) return { firstName: parts[0] || '', lastName: '' }
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] }
}

function isActive(state) {
  return String(state || 'active').trim().toLowerCase() === 'active'
}

function asText(value) {
  return value == null ? '' : String(value).trim()
}

function graphqlProblem(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.errors) || json.errors.length === 0) return null
  const retry = json.errors.find((error) => error?.extensions?.retry_in_seconds != null)
  const message = json.errors.map((error) => error?.message || 'graphql').join('; ').slice(0, 300)
  return { message, retryInSeconds: retry?.extensions?.retry_in_seconds ?? null }
}

export async function fetchMondayItem({ itemId, apiToken, apiVersion, fetchImpl, columnIds }) {
  const response = await fetchImpl(MONDAY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: apiToken,
      'API-Version': apiVersion || '2026-10',
    },
    body: JSON.stringify({
      query: ITEM_QUERY,
      variables: {
        ids: [String(itemId)],
        columnIds: (Array.isArray(columnIds) ? columnIds : ['phone', 'email'])
          .map((id) => String(id || '').trim())
          .filter(Boolean),
      },
    }),
    signal: AbortSignal.timeout(8000),
  })
  const raw = await response.text()
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    const err = new Error(`Monday API returned non-JSON (${response.status})`)
    err.code = 'TRANSIENT'
    throw err
  }
  const problem = graphqlProblem(json)
  if (!response.ok || problem) {
    const err = new Error(problem?.message || `Monday HTTP ${response.status}`)
    err.code = 'TRANSIENT'
    err.retryInSeconds = problem?.retryInSeconds ?? null
    throw err
  }
  const item = Array.isArray(json?.data?.items) ? json.data.items[0] : null
  if (!item) {
    const err = new Error('item_not_found')
    err.code = 'PERMANENT'
    err.reason = 'item_not_found'
    throw err
  }
  return item
}

async function ensureForm(store, spec, details) {
  const existing = await store.getByMondayItemId(spec.mondayItemId)
  if (existing) {
    logEvent('monday_duplicate_ignored', { mondayItemId: spec.mondayItemId, formId: existing.formId })
    return { created: false, form: existing }
  }
  try {
    const form = await store.createForm(spec)
    if (form.alreadyExisted) {
      logEvent('monday_duplicate_ignored', { mondayItemId: spec.mondayItemId, formId: form.formId })
      return { created: false, form }
    }
    logEvent('monday_form_created', {
      formId: form.formId,
      mondayItemId: spec.mondayItemId,
      mondayParentItemId: spec.mondayParentItemId || null,
      isFamily: details.isFamily,
      familyShell: spec.familyShell === true,
    })
    return { created: true, form }
  } catch (err) {
    if (err?.code !== 'ALREADY_EXISTS') throw err
    const again = await store.getByMondayItemId(spec.mondayItemId)
    if (again) {
      logEvent('monday_duplicate_ignored', { mondayItemId: spec.mondayItemId, formId: again.formId })
      return { created: false, form: again }
    }
    throw err
  }
}

function formSpec(name, link) {
  const { firstName, lastName } = splitName(name)
  return { name, firstName, lastName, ...link }
}

export async function createFormsForMondayItem(item, {
  store,
  familyDetection = 'subitems',
  phoneColumnId = 'phone',
  emailColumnId = 'email',
} = {}) {
  const name = asText(item?.name)
  if (!name) {
    const err = new Error('empty_name')
    err.code = 'PERMANENT'
    err.reason = 'empty_name'
    throw err
  }
  if (!isActive(item?.state)) {
    const err = new Error('item_not_active')
    err.code = 'PERMANENT'
    err.reason = 'item_not_active'
    throw err
  }
  if (item?.parent_item) {
    logEvent('monday_ignored', { reason: 'subitem', mondayItemId: asText(item.id) })
    return { ok: true, ignored: 'subitem' }
  }

  const subs = (Array.isArray(item.subitems) ? item.subitems : []).filter((sub) => isActive(sub?.state))
  const familyByName = familyDetection === 'name_prefix' && normalizeLabel(name).startsWith(normalizeLabel('משפחת'))
  const isFamily = familyDetection === 'name_prefix' ? familyByName : subs.length > 0
  const boardId = asText(item?.board?.id)
  const itemId = asText(item.id)
  const itemContact = contactFieldsForForm(contactFromMondayItem(item, { phoneColumnId, emailColumnId }))

  if (!isFamily) {
    const saved = await ensureForm(store, formSpec(name, {
      ...itemContact,
      mondayItemId: itemId,
      mondayItemUrl: asText(item.url),
      mondayParentItemId: '',
      mondayParentItemUrl: '',
      mondayBoardId: boardId,
      mondaySubitemBoardId: '',
      familyShell: false,
      parentFormId: '',
    }), { isFamily: false })
    return {
      ok: true,
      family: false,
      created: saved.created ? 1 : 0,
      duplicates: saved.created ? 0 : 1,
      formIds: [saved.form.formId],
    }
  }

  const leaderResult = await ensureForm(store, formSpec(name, {
    ...itemContact,
    mondayItemId: itemId,
    mondayItemUrl: asText(item.url),
    mondayParentItemId: '',
    mondayParentItemUrl: '',
    mondayBoardId: boardId,
    mondaySubitemBoardId: '',
    familyShell: true,
    parentFormId: '',
  }), { isFamily: true })
  if (leaderResult.created) {
    logEvent('monday_family_created', { formId: leaderResult.form.formId, mondayItemId: itemId, name })
  }

  const formIds = []
  let created = 0
  let duplicates = 0
  for (const sub of subs) {
    const subName = asText(sub?.name)
    const subId = asText(sub?.id)
    if (!subId || !subName) {
      logEvent('monday_error', { message: 'empty_name', mondayItemId: subId })
      continue
    }
    const saved = await ensureForm(store, formSpec(subName, {
      mondayItemId: subId,
      mondayItemUrl: asText(sub.url),
      mondayParentItemId: itemId,
      mondayParentItemUrl: asText(item.url),
      mondayBoardId: boardId,
      mondaySubitemBoardId: asText(sub?.board?.id),
      familyShell: false,
      parentFormId: leaderResult.form.formId,
    }), { isFamily: true })
    formIds.push(saved.form.formId)
    if (saved.created) created += 1
    else duplicates += 1
  }

  return { ok: true, family: true, created, duplicates, formIds, familyFormId: leaderResult.form.formId }
}

function ignored(reason, extra = {}) {
  logEvent('monday_ignored', { reason, ...extra })
  return { status: 200, json: { ok: true, ignored: reason } }
}

/**
 * monday.com board webhook. Query-string secret, challenge echo, then
 * create portal forms for the triggering item.
 */
export async function handleMondayWebhook(req, options = {}) {
  const env = options.env || process.env
  const store = options.store
  const fetchImpl = options.fetchImpl || fetch

  if (req?.method !== 'POST') {
    return { status: 405, json: { ok: false, error: 'method_not_allowed' } }
  }

  let body
  try {
    body = await readJson(req)
  } catch {
    logEvent('monday_error', { message: 'invalid_json' })
    return { status: 400, json: { ok: false, error: 'invalid_json' } }
  }

  const webhookSecret = String(env.MONDAY_WEBHOOK_SECRET || '').trim()
  if (!webhookSecret) {
    logEvent('monday_error', { message: 'not configured' })
    return { status: 500, json: { ok: false, error: 'not_configured' } }
  }
  if (!secretMatches(querySecret(req), webhookSecret)) {
    logEvent('monday_unauthorized', {})
    return { status: 401, json: { ok: false, error: 'unauthorized' } }
  }

  const signingSecret = String(env.MONDAY_SIGNING_SECRET || '').trim()
  const authorization = headerValue(req, 'authorization')
  if (signingSecret && authorization && !verifyHs256(authorization, signingSecret)) {
    logEvent('monday_unauthorized', {})
    return { status: 401, json: { ok: false, error: 'unauthorized' } }
  }

  if (body && Object.prototype.hasOwnProperty.call(body, 'challenge')) {
    logEvent('monday_challenge', {})
    return { status: 200, json: { challenge: body.challenge } }
  }

  const event = body?.event
  if (!event || typeof event !== 'object') return ignored('no_event')

  const boardId = String(env.MONDAY_BOARD_ID || '').trim()
  if (boardId && String(event.boardId ?? '') !== boardId) {
    return ignored('board_mismatch', { boardId: String(event.boardId ?? '') })
  }

  const columnId = String(env.MONDAY_STATUS_COLUMN_ID || '').trim()
  if (columnId && String(event.columnId ?? '') !== columnId) {
    return ignored('column_mismatch', { columnId: String(event.columnId ?? '') })
  }

  const label = event.value?.label?.text
  if (event.value == null || label == null) return ignored('status_cleared')
  const trigger = normalizeLabel(env.MONDAY_TRIGGER_STATUS || DEFAULT_TRIGGER)
  if (normalizeLabel(label) !== trigger) return ignored('status_mismatch', { label: normalizeLabel(label) })

  const itemId = String(event.pulseId ?? event.itemId ?? '').trim()
  if (!/^\d+$/.test(itemId)) return ignored('no_item')

  const apiToken = String(env.MONDAY_API_TOKEN || '').trim()
  if (!apiToken || !store) {
    logEvent('monday_error', { message: 'not configured' })
    return { status: 500, json: { ok: false, error: 'not_configured' } }
  }

  try {
    const phoneColumnId = String(env.MONDAY_PHONE_COLUMN_ID || 'phone').trim() || 'phone'
    const emailColumnId = String(env.MONDAY_EMAIL_COLUMN_ID || 'email').trim() || 'email'
    const item = await fetchMondayItem({
      itemId,
      apiToken,
      apiVersion: String(env.MONDAY_API_VERSION || '2026-10').trim() || '2026-10',
      fetchImpl,
      columnIds: [phoneColumnId, emailColumnId],
    })
    const result = await createFormsForMondayItem(item, {
      store,
      familyDetection: String(env.MONDAY_FAMILY_DETECTION || 'subitems').trim() || 'subitems',
      phoneColumnId,
      emailColumnId,
    })
    if (result?.ok && Array.isArray(result.formIds) && result.formIds.length) {
      try {
        const match = await matchMondayPeople({ itemId, env, fetchImpl })
        for (const formId of result.formIds) {
          await assignMondayMatch(formId, match)
        }
      } catch (assignErr) {
        console.warn('[monday] people assignment skipped', assignErr?.message || assignErr)
      }
    }
    await shadowMondayInbox(event, result?.ok ? 'processed' : 'failed')
    return { status: 200, json: result }
  } catch (err) {
    const reason = err?.reason || ''
    if (err?.code === 'PERMANENT' && reason) {
      logEvent('monday_error', { message: reason, mondayItemId: itemId })
      return { status: 200, json: { ok: false, error: reason } }
    }
    logEvent('monday_error', {
      message: String(err?.message || 'monday_unavailable').slice(0, 300),
      mondayItemId: itemId,
      ...(err?.retryInSeconds != null ? { retryInSeconds: err.retryInSeconds } : {}),
    })
    await shadowMondayInbox(event, 'failed')
    return { status: 500, json: { ok: false, error: 'monday_unavailable' } }
  }
}
