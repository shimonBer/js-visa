/**
 * Attach the translation PDF to the applicant's Monday item.
 * Translator notes go out as a separate update and are never part of the PDF request.
 */

const MONDAY_FILE_URL = 'https://api.monday.com/v2/file'
const MONDAY_GRAPHQL_URL = 'https://api.monday.com/v2'

export function mondayItemId(value) {
  const id = String(value || '').trim()
  return /^\d{5,20}$/.test(id) ? id : ''
}

export function mondayColumnId(value) {
  const id = String(value || '').trim()
  return /^[A-Za-z0-9_]{1,40}$/.test(id) ? id : ''
}

export function safePdfFileName(fileName) {
  const base = String(fileName || 'DS160_Translation.pdf').replace(/[/\\]/g, '').slice(0, 180)
  if (!base) return 'DS160_Translation.pdf'
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`
}

export function fileColumnQuery(itemId, columnId) {
  return `mutation ($file: File!) { add_file_to_column (item_id: ${itemId}, column_id: "${columnId}", file: $file) { id } }`
}

export function createTranslationUpdateQuery(itemId) {
  return `mutation { create_update (item_id: ${itemId}, body: "DS-160 translation") { id } }`
}

export function fileUpdateQuery(updateId) {
  return `mutation ($file: File!) { add_file_to_update (update_id: ${updateId}, file: $file) { id } }`
}

function graphqlErrors(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.errors)) return []
  return json.errors.map((item) => (typeof item?.message === 'string' ? item.message : '')).filter(Boolean)
}

async function readJson(res) {
  const raw = await res.text()
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    const err = new Error(`Monday returned non-JSON (${res.status})`)
    err.status = res.status
    throw err
  }
}

async function mondayGraphql({ fetchImpl, token, query, variables }) {
  const res = await fetchImpl(MONDAY_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(variables ? { query, variables } : { query }),
  })
  const json = await readJson(res)
  const messages = graphqlErrors(json)
  if (!res.ok || messages.length) {
    throw new Error(messages.join('; ') || `Monday HTTP ${res.status}`)
  }
  return json
}

async function postMondayFile({ fetchImpl, token, query, bytes, fileName }) {
  const form = new FormData()
  form.append('query', query)
  form.append('variables[file]', new Blob([bytes], { type: 'application/pdf' }), fileName)
  const res = await fetchImpl(MONDAY_FILE_URL, {
    method: 'POST',
    headers: { Authorization: token },
    body: form,
  })
  const json = await readJson(res)
  const messages = graphqlErrors(json)
  if (!res.ok || messages.length) {
    throw new Error(messages.join('; ') || `Monday file upload HTTP ${res.status}`)
  }
  return json
}

/** Text-only Monday update, the same create_update call used before a file is attached. */
export async function postMondayTextUpdate({
  itemId,
  body,
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  const id = mondayItemId(itemId)
  const text = String(body || '').trim()
  if (!id || !text) return { posted: false, reason: 'missing' }
  const token = String(env.MONDAY_API_TOKEN || '').trim()
  if (!token) return { posted: false, reason: 'not_configured' }
  const json = await mondayGraphql({
    fetchImpl,
    token,
    query: 'mutation ($itemId: ID!, $body: String!) { create_update (item_id: $itemId, body: $body) { id } }',
    variables: { itemId: id, body: text.slice(0, 8000) },
  })
  return { posted: true, updateId: String(json?.data?.create_update?.id || '') }
}

async function postTranslatorNotes({ fetchImpl, token, itemId, notes }) {
  const lines = Array.isArray(notes) ? notes.map((line) => String(line || '').trim()).filter(Boolean) : []
  if (!lines.length) return
  await mondayGraphql({
    fetchImpl,
    token,
    query: 'mutation ($itemId: ID!, $body: String!) { create_update (item_id: $itemId, body: $body) { id } }',
    variables: {
      itemId,
      body: `DS-160 translator notes (internal)\n${lines.join('\n')}`.slice(0, 8000),
    },
  })
}

/**
 * @param {object} job
 * @param {{ fetchImpl?: typeof fetch, getPdf: (key: string) => Promise<Buffer | Uint8Array | null>, env?: NodeJS.ProcessEnv }} ctx
 */
export async function uploadTranslationToMonday(job, { fetchImpl = fetch, getPdf, env = process.env } = {}) {
  const itemId = mondayItemId(job?.mondayItemId)
  if (!itemId) return { mondayUpload: 'skipped', error: 'no Monday item linked' }
  const token = String(env.MONDAY_API_TOKEN || '').trim()
  if (!token) return { mondayUpload: 'failed', error: 'Monday is not configured' }
  const bytes = await getPdf(job.pdfKey)
  if (!bytes?.length) return { mondayUpload: 'failed', error: 'PDF is missing from storage' }

  const columnId = mondayColumnId(env.MONDAY_TRANSLATION_FILE_COLUMN_ID)
  const fileName = safePdfFileName(job.fileName)
  try {
    if (columnId) {
      await postMondayFile({
        fetchImpl,
        token,
        query: fileColumnQuery(itemId, columnId),
        bytes,
        fileName,
      })
    } else {
      const created = await mondayGraphql({
        fetchImpl,
        token,
        query: createTranslationUpdateQuery(itemId),
      })
      const updateId = mondayItemId(created?.data?.create_update?.id) || String(created?.data?.create_update?.id || '')
      if (!/^\d{1,20}$/.test(String(updateId))) throw new Error('Monday did not return an update id')
      await postMondayFile({
        fetchImpl,
        token,
        query: fileUpdateQuery(updateId),
        bytes,
        fileName,
      })
    }
  } catch (err) {
    return { mondayUpload: 'failed', error: String(err?.message || err).slice(0, 300) }
  }

  try {
    await postTranslatorNotes({ fetchImpl, token, itemId, notes: job.translatorNotes })
  } catch (err) {
    console.warn('[ds160-translate] translator notes update failed', err?.message || err)
  }
  return { mondayUpload: 'done', error: '' }
}
