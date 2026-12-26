/**
 * POST /api/monday
 * Uploads a PDF to an existing Monday.com card's Updates/Files tab
 * (via create_update + add_file_to_update). Never creates a board item.
 *
 * Safety — this integration does not archive items or change the board.
 * Mutations are `create_update`, `add_file_to_update`, and `delete_update`
 * only for a previous DS-160 confirmation or application file when a re-run
 * uploads a new one of the same kind. Local `fs.unlink` only removes the
 * server temp file under /tmp.
 *
 * Body (JSON):
 *   { applicantName, pdfBase64, phone?, email?, mondayItemId?, fileName?, updateBody?, status?, metadata? }
 *
 * Card resolution:
 *   1. Use `mondayItemId` when it is provided
 *   2. Otherwise, if MONDAY_PHONE_COLUMN_ID is configured and phone is provided → query by phone digits
 *   3. Otherwise, if MONDAY_EMAIL_COLUMN_ID is configured and email is provided → query by email
 *   4. If no existing card is found → skip Monday. Do not create an item.
 *
 * A found card always receives a new update and the PDF, including when the
 * same file was uploaded before.
 *
 * Response:
 *   { success: true, itemId: string, updateId: string, isNew: false, fileUpload: object }
 *   { success: false, skipped: true, code: 'MONDAY_ITEM_NOT_FOUND', error: string }
 *   { success: false, error: string, code?: string, itemId?: string }
 *
 * Env (server only, set in Vercel — never VITE_*):
 *   MONDAY_API_TOKEN, MONDAY_BOARD_ID
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { ds160SubmittedPdfKind } from '../lib/ds160SubmittedPdfs.js'
import { gateStageDispatch } from '../lib/flowConfig.js'

const MONDAY_GRAPHQL_URL = 'https://api.monday.com/v2'
const MONDAY_FILE_URL = 'https://api.monday.com/v2/file'

/** Max PDF size after base64 decode (25 MB) */
const MAX_PDF_BYTES = 25 * 1024 * 1024

/**
 * @param {import('http').IncomingMessage} req
 * @returns {Promise<Record<string, unknown>>}
 */
async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
    return /** @type {Record<string, unknown>} */ (req.body)
  }
  const chunks = []
  for await (const chunk of req) {
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('Invalid JSON body')
  }
}

/**
 * @param {import('http').ServerResponse} res
 * @param {number} status
 * @param {Record<string, unknown>} body
 */
function jsonResponse(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

/**
 * @param {unknown} json
 * @returns {string[]}
 */
function graphqlErrorMessages(json) {
  if (!json || typeof json !== 'object') return []
  const errors = /** @type {{ message?: string }[]} */ (/** @type {Record<string, unknown>} */ (json).errors)
  if (!Array.isArray(errors)) return []
  return errors.map((e) => (typeof e?.message === 'string' ? e.message : 'Unknown GraphQL error')).filter(Boolean)
}

/**
 * Run a GraphQL operation against Monday `POST /v2` (JSON body).
 *
 * @param {object} opts
 * @param {string} opts.apiToken
 * @param {string} opts.query
 * @param {Record<string, unknown>} [opts.variables]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function mondayGraphqlRequest({ apiToken, query, variables = {} }) {
  const res = await fetch(MONDAY_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: apiToken,
      'API-Version': '2024-10',
    },
    body: JSON.stringify({ query, variables }),
  })

  const raw = await res.text()
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error(`Monday API returned non-JSON (${res.status}): ${raw.slice(0, 200)}`)
  }

  if (!res.ok) {
    const msgs = graphqlErrorMessages(json)
    throw new Error(
      msgs.length ? `Monday HTTP ${res.status}: ${msgs.join('; ')}` : `Monday HTTP ${res.status}: ${raw.slice(0, 300)}`,
    )
  }

  const msgs = graphqlErrorMessages(json)
  if (msgs.length) {
    throw new Error(`Monday GraphQL: ${msgs.join('; ')}`)
  }

  if (!json || typeof json !== 'object' || !('data' in json)) {
    throw new Error('Monday API response missing data')
  }

  return /** @type {Record<string, unknown>} */ (json)
}

/**
 * Look up a single item in the board by an exact column value.
 * Returns { id, name } on match, or null on no match / error.
 *
 * @param {object} opts
 * @param {string} opts.apiToken
 * @param {string} opts.boardId
 * @param {string} opts.columnId
 * @param {string} opts.value — search term passed to column_values
 * @returns {Promise<{ id: string, name: string } | null>}
 */
export async function lookupItemByColumn({ apiToken, boardId, columnId, value }) {
  if (!columnId || !value) return null
  const query = `
    query LookupByColumn($boardId: ID!, $columnId: String!, $val: String!) {
      items_page_by_column_values(
        limit: 1
        board_id: $boardId
        columns: [{ column_id: $columnId, column_values: [$val] }]
      ) {
        items { id name }
      }
    }
  `
  try {
    const json = await mondayGraphqlRequest({
      apiToken,
      query,
      variables: { boardId, columnId, val: value },
    })
    const data = /** @type {Record<string, unknown>} */ (json.data)
    const page = /** @type {{ items?: unknown[] }} */ (
      data && typeof data === 'object' ? data.items_page_by_column_values : null
    )
    const items = Array.isArray(page?.items) ? /** @type {{ id?: string, name?: string }[]} */ (page.items) : []
    const first = items[0]
    if (first && typeof first.id === 'string' && first.id) {
      return { id: first.id, name: String(first.name || '') }
    }
    return null
  } catch (e) {
    console.warn('[monday] lookupItemByColumn skipped:', e?.message || e)
    return null
  }
}

/**
 * Updates whose only files are the same confirmation or application PDF.
 * The update created for the new file is kept.
 * @param {unknown} updates
 * @param {string} fileName
 * @param {string} [keepUpdateId]
 * @returns {string[]}
 */
export function submittedPdfUpdateIdsToReplace(updates, fileName, keepUpdateId = '') {
  const kind = ds160SubmittedPdfKind(fileName)
  if (!kind) return []
  const keep = String(keepUpdateId || '')
  const ids = []
  for (const update of Array.isArray(updates) ? updates : []) {
    const id = update && update.id != null ? String(update.id) : ''
    if (!id || id === keep) continue
    const assets = Array.isArray(update.assets) ? update.assets : []
    const onlyThisKind = assets.length > 0 && assets.every((asset) => (
      ds160SubmittedPdfKind(asset?.name) === kind
    ))
    if (onlyThisKind) ids.push(id)
  }
  return ids
}

async function listItemUpdates(apiToken, itemId) {
  const query = `
    query ($ids: [ID!]) {
      items(ids: $ids) {
        updates(limit: 100) {
          id
          assets { id name }
        }
      }
    }
  `
  const json = await mondayGraphqlRequest({
    apiToken,
    query,
    variables: { ids: [String(itemId)] },
  })
  const items = /** @type {{ updates?: unknown }[] | undefined} */ (json.data?.items)
  const updates = items?.[0]?.updates
  return Array.isArray(updates) ? updates : []
}

async function deleteMondayUpdate(apiToken, updateId) {
  const query = `
    mutation ($id: ID!) {
      delete_update(id: $id) { id }
    }
  `
  await mondayGraphqlRequest({
    apiToken,
    query,
    variables: { id: String(updateId) },
  })
}

/**
 * After the new file is attached, drop earlier updates that hold the previous
 * confirmation or application PDF of the same kind.
 */
async function replacePreviousSubmittedPdf(apiToken, itemId, fileName, keepUpdateId) {
  if (!ds160SubmittedPdfKind(fileName)) return
  let updates = []
  try {
    updates = await listItemUpdates(apiToken, itemId)
  } catch (err) {
    console.warn('[monday] could not list updates to replace', err?.message || err)
    return
  }
  const stale = submittedPdfUpdateIdsToReplace(updates, fileName, keepUpdateId)
  for (const updateId of stale) {
    try {
      await deleteMondayUpdate(apiToken, updateId)
    } catch (err) {
      console.warn('[monday] could not replace previous PDF update', updateId, err?.message || err)
    }
  }
}

/**
 * Create an item update (text body) and attach a PDF file to it via `add_file_to_update`.
 * The attached file appears in the item's built-in Files tab and Updates feed.
 * A new confirmation or application file replaces the previous one of that kind.
 *
 * @param {object} opts
 * @param {string} opts.apiToken
 * @param {string} opts.itemId
 * @param {string} opts.filePath — absolute path to PDF on disk (e.g. under /tmp)
 * @param {string} [opts.fileName]
 * @param {string} [opts.updateBody] — plain-text update shown with the file
 * @param {unknown} [opts.metadata] — optional extra data serialised into the update body
 * @returns {Promise<{ updateId: string, asset: Record<string, unknown> }>}
 */
export async function createUpdateAndUploadPdf({
  apiToken,
  itemId,
  filePath,
  fileName = 'ds160-english-summary.pdf',
  updateBody,
  metadata,
}) {
  if (!itemId) throw new Error('createUpdateAndUploadPdf: itemId is required')
  if (!filePath) throw new Error('createUpdateAndUploadPdf: filePath is required')

  // Build update body — always includes "DS-160" label; append metadata if provided
  const label = typeof updateBody === 'string' && updateBody.trim()
    ? escapeHtml(updateBody.trim().slice(0, 200))
    : '📄 DS-160 English Summary'
  let bodyText = label
  if (metadata != null && !(typeof metadata === 'object' && metadata !== null && Object.keys(metadata).length === 0)) {
    const jsonText = JSON.stringify(metadata, null, 2).slice(0, 6000)
    bodyText += `\n\n<pre>${escapeHtml(jsonText)}</pre>`
  }

  // Step 1: create_update → get update id
  const updateQuery = `
    mutation ($itemId: ID!, $body: String!) {
      create_update(item_id: $itemId, body: $body) { id }
    }
  `
  const updateJson = await mondayGraphqlRequest({
    apiToken,
    query: updateQuery,
    variables: { itemId: String(itemId), body: bodyText },
  })
  const updateData = /** @type {Record<string, unknown>} */ (updateJson.data)
  const updateId = /** @type {{ id?: string } | undefined} */ (updateData?.create_update)?.id
  if (!updateId || typeof updateId !== 'string') {
    throw new Error('createUpdateAndUploadPdf: missing create_update.id in Monday response')
  }

  // Step 2: add_file_to_update → attach PDF to that update
  const buf = await fs.readFile(filePath)
  if (!buf.length) throw new Error('createUpdateAndUploadPdf: PDF file is empty')

  const gql = `mutation ($file: File!) {
    add_file_to_update(update_id: ${JSON.stringify(String(updateId))}, file: $file) {
      id name url public_url file_extension file_size
    }
  }`

  const form = new FormData()
  form.append('query', gql)
  form.append('map', JSON.stringify({ pdf: ['variables.file'] }))
  form.append('pdf', new File([buf], fileName, { type: 'application/pdf' }))

  const res = await fetch(MONDAY_FILE_URL, {
    method: 'POST',
    headers: { Authorization: apiToken, 'API-Version': '2024-10' },
    body: form,
  })

  const raw = await res.text()
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error(`Monday file API returned non-JSON (${res.status}): ${raw.slice(0, 200)}`)
  }
  if (!res.ok) {
    const msgs = graphqlErrorMessages(json)
    throw new Error(
      msgs.length
        ? `Monday file upload HTTP ${res.status}: ${msgs.join('; ')}`
        : `Monday file upload HTTP ${res.status}: ${raw.slice(0, 400)}`,
    )
  }
  const msgs = graphqlErrorMessages(json)
  if (msgs.length) throw new Error(`Monday file upload GraphQL: ${msgs.join('; ')}`)

  const data = /** @type {Record<string, unknown>} */ (json?.data)
  const asset = /** @type {Record<string, unknown> | null | undefined} */ (data?.add_file_to_update)
  if (!asset || typeof asset !== 'object' || typeof asset.id !== 'string') {
    throw new Error('createUpdateAndUploadPdf: missing add_file_to_update in response')
  }

  await replacePreviousSubmittedPdf(apiToken, itemId, fileName, updateId)
  return { updateId, asset }
}

/**
 * @param {string} s
 */
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * End-to-end: resolve an existing item → write PDF to /tmp → create update + attach PDF → delete temp file.
 * Missing cards are skipped. A found card always gets a new update, even on a repeat upload.
 * The PDF appears in the item's built-in Files tab and Updates feed.
 *
 * @param {object} opts
 * @param {string} opts.apiToken
 * @param {string} opts.boardId
 * @param {string} [opts.applicantName] — accepted from callers; unused because cards are never created
 * @param {string} opts.pdfBase64 — raw base64 (no data: prefix required)
 * @param {string} [opts.phone] — applicant phone (used for lookup if no mondayItemId)
 * @param {string} [opts.email] — applicant email (used for lookup if no mondayItemId and phone lookup fails)
 * @param {string} [opts.mondayItemId] — existing item id (skips lookup)
 * @param {string} [opts.phoneColumnId] — Monday column id for the phone field
 * @param {string} [opts.emailColumnId] — Monday column id for the email field
 * @param {string} [opts.itemUrlPrefix] — optional URL prefix to build item link
 * @param {string} [opts.fileName] — PDF name stored on the Monday update
 * @param {string} [opts.updateBody] — plain-text update shown with the file
 * @param {unknown} [opts.metadata]
 * @returns {Promise<
 *   | { success: true, itemId: string, updateId: string, isNew: false, itemUrl: string, fileUpload: Record<string, unknown> }
 *   | { success: false, skipped: true, code: 'MONDAY_ITEM_NOT_FOUND', error: string }
 * >}
 */
export async function sendPdfToMonday({
  apiToken,
  boardId,
  pdfBase64,
  phone,
  email,
  mondayItemId,
  phoneColumnId,
  emailColumnId,
  itemUrlPrefix,
  fileName,
  updateBody,
  metadata,
}) {
  const b64 = String(pdfBase64 || '').replace(/\s/g, '').replace(/^data:application\/pdf;base64,/, '')
  if (!b64) {
    throw new Error('sendPdfToMonday: pdfBase64 is required')
  }

  let buf
  try {
    buf = Buffer.from(b64, 'base64')
  } catch {
    throw new Error('sendPdfToMonday: invalid base64 PDF')
  }

  if (!buf.length) throw new Error('sendPdfToMonday: decoded PDF is empty')
  if (buf.length > MAX_PDF_BYTES) {
    throw new Error(`sendPdfToMonday: PDF exceeds max size (${MAX_PDF_BYTES} bytes)`)
  }
  if (buf.slice(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('sendPdfToMonday: decoded bytes are not a PDF (missing %PDF- header)')
  }

  // ── Resolve an existing item id. Never create a card. ───────────────────
  // Priority: 1) mondayItemId  2) lookup by phone  3) lookup by email
  const storedId = typeof mondayItemId === 'string' ? mondayItemId.trim() : ''
  const phoneStr = typeof phone === 'string' ? phone.trim() : ''
  const emailStr = typeof email === 'string' ? email.trim() : ''

  let resolvedItemId = storedId

  if (!resolvedItemId) {
    if (phoneColumnId && phoneStr) {
      const digitsOnly = phoneStr.replace(/\D/g, '')
      if (digitsOnly.length >= 7) {
        const hit = await lookupItemByColumn({ apiToken, boardId, columnId: phoneColumnId, value: digitsOnly })
        if (hit) resolvedItemId = hit.id
      }
    }
    if (!resolvedItemId && emailColumnId && emailStr) {
      const hit = await lookupItemByColumn({ apiToken, boardId, columnId: emailColumnId, value: emailStr })
      if (hit) resolvedItemId = hit.id
    }
  }
  if (!resolvedItemId) {
    return {
      success: false,
      skipped: true,
      code: 'MONDAY_ITEM_NOT_FOUND',
      error: 'No existing Monday card found',
    }
  }
  const itemId = resolvedItemId

  const tmpPath = path.join('/tmp', `ds160-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`)
  try {
    await fs.writeFile(tmpPath, buf)

    const { updateId, asset: fileUpload } = await createUpdateAndUploadPdf({
      apiToken,
      itemId,
      filePath: tmpPath,
      fileName: sanitizeMondayFileName(fileName) || 'ds160-english-summary.pdf',
      updateBody,
      metadata,
    })

    const itemUrl =
      typeof itemUrlPrefix === 'string' && itemUrlPrefix.trim()
        ? `${itemUrlPrefix.trim().replace(/\/$/, '')}/${itemId}`
        : ''

    return /** @type {const} */ ({ success: true, itemId, updateId, isNew: false, itemUrl, fileUpload })
  } finally {
    try {
      await fs.unlink(tmpPath)
    } catch {
      /* ignore missing file or failed write */
    }
  }
}

function sanitizeMondayFileName(fileName) {
  const base = String(fileName || '').trim().replace(/[\\/]/g, '')
  return /^[A-Za-z0-9._-]{1,180}\.pdf$/i.test(base) ? base : ''
}

export function requireMondayEnv() {
  const apiToken = process.env.MONDAY_API_TOKEN?.trim()
  const boardId = process.env.MONDAY_BOARD_ID?.trim()
  if (!apiToken || !boardId) {
    throw Object.assign(
      new Error('Monday.com is not configured. Set MONDAY_API_TOKEN and MONDAY_BOARD_ID in Vercel env.'),
      { code: 'MONDAY_DISABLED' },
    )
  }
  // Build item URL from MONDAY_BOARD_ID: https://jvisa-team.monday.com/boards/<boardId>/pulses/<itemId>
  const mondayBaseUrl = process.env.MONDAY_BASE_URL?.trim() || 'https://jvisa-team.monday.com'
  const itemUrlPrefix = `${mondayBaseUrl}/boards/${boardId}/pulses`
  return {
    apiToken,
    boardId,
    phoneColumnId: process.env.MONDAY_PHONE_COLUMN_ID?.trim() || '',
    emailColumnId: process.env.MONDAY_EMAIL_COLUMN_ID?.trim() || '',
    groupId: process.env.MONDAY_GROUP_ID?.trim() || '',
    itemUrlPrefix,
  }
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return jsonResponse(res, 405, { success: false, error: 'Method not allowed' })
  }

  const { authorizeStaff } = await import('../lib/staffAuthorize.js')
  const auth = await authorizeStaff(req, 'mondaySync')
  if (!auth.ok) return jsonResponse(res, auth.status, { success: false, error: auth.error })

  let mondayEnv
  try {
    mondayEnv = requireMondayEnv()
  } catch (e) {
    const code =
      typeof e === 'object' && e !== null && 'code' in e ? String(/** @type {{ code?: unknown }} */ (e).code) : ''
    return jsonResponse(res, 503, {
      success: false,
      error: e?.message || 'Monday not configured',
      ...(code ? { code } : {}),
    })
  }

  try {
    const body = await readBodyJson(req)
    const applicantName = typeof body.applicantName === 'string' ? body.applicantName : ''
    const pdfBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64 : ''
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim() : ''
    // accept both mondayItemId (new) and existingItemId (legacy) for compatibility
    const mondayItemId =
      typeof body.mondayItemId === 'string' && body.mondayItemId.trim()
        ? body.mondayItemId.trim()
        : typeof body.existingItemId === 'string' && body.existingItemId.trim()
          ? body.existingItemId.trim()
          : ''
    const status = typeof body.status === 'string' ? body.status : undefined
    const metadata = body.metadata
    const fileName = typeof body.fileName === 'string' ? body.fileName : ''
    const updateBody = typeof body.updateBody === 'string' ? body.updateBody : ''

    const stageGate = await gateStageDispatch('monday', {
      retry: body.retry === true,
      automatic: body.automatic === true && body.retry !== true,
    })
    if (!stageGate.ok) {
      if (stageGate.silent) return jsonResponse(res, 200, { success: false, skipped: true })
      return jsonResponse(res, stageGate.status, { success: false, ...stageGate.body })
    }

    const result = await sendPdfToMonday({
      apiToken: mondayEnv.apiToken,
      boardId: mondayEnv.boardId,
      phoneColumnId: mondayEnv.phoneColumnId,
      emailColumnId: mondayEnv.emailColumnId,
      groupId: mondayEnv.groupId,
      itemUrlPrefix: mondayEnv.itemUrlPrefix,
      applicantName,
      pdfBase64,
      phone,
      email,
      mondayItemId,
      fileName,
      updateBody,
      status,
      metadata,
    })

    return jsonResponse(res, 200, result)
  } catch (e) {
    const message = e?.message || 'Monday send failed'
    console.error('[api/monday]', e)
    const code = e && typeof e === 'object' && 'code' in e ? String(/** @type {{ code?: unknown }} */ (e).code) : ''
    return jsonResponse(res, 400, {
      success: false,
      error: message,
      ...(code ? { code } : {}),
    })
  }
}
