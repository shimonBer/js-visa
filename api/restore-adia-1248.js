/**
 * One-time restore of Adia Rachel Ben Saadon's 12:48 translation snapshot.
 * Removed after the restore.
 */
import crypto from 'node:crypto'
import { getFormObject, listFormObjects, putFormObject } from '../lib/formObjectStore.js'
import { pathnameMatchesFormId } from '../lib/ds160SubmittedPdfs.js'

const FORM_ID = 'fc827dc4-e065-45ec-a850-5c83c7205c54'
const JOB_ID = 'e8d64996-6f0b-4a5c-a58a-06cf76696156'
const TOKEN_SHA256 = '6d1ab0319400d5d6e9f35416f990b8140dfbcb22df401a691d5f252844a7ebde'

async function readJson(pathname) {
  const result = await getFormObject(pathname)
  if (!result || result.statusCode !== 200 || !result.stream) return null
  const text = Buffer.from(await new Response(result.stream).arrayBuffer()).toString('utf8')
  return JSON.parse(text)
}

function bearer(req) {
  const auth = String(req.headers?.authorization || req.headers?.Authorization || '')
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
}

async function listPrefix(prefix) {
  const out = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix, cursor, limit: 1000 })
    out.push(...(page.blobs || []))
    hasMore = page.hasMore
    cursor = page.cursor
  }
  return out
}

function documentsFromSnapshot(snapshot) {
  const docs = Array.isArray(snapshot?.documents) ? snapshot.documents : []
  return docs
    .filter((doc) => doc && typeof doc.field === 'string' && typeof doc.key === 'string' && doc.key)
    .map((doc) => ({
      field: doc.field,
      key: doc.key,
      bucket: 'jvisa-us',
    }))
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const given = bearer(req)
  const digest = crypto.createHash('sha256').update(given).digest('hex')
  if (!given || digest !== TOKEN_SHA256) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  const index = (await readJson('forms-meta/status.json')) || {}
  const indexPaths = Object.keys(index).filter((pathname) => pathnameMatchesFormId(pathname, FORM_ID))
  const listed = (await listPrefix('forms/')).map((b) => b.pathname).filter((pathname) => pathnameMatchesFormId(pathname, FORM_ID))

  const current = (await readJson(`forms-meta/ds160-translate/${FORM_ID}.json`)) || null
  const history = (await readJson(`forms-meta/ds160-translate-jobs/${JOB_ID}.json`)) || null
  const job = history || current
  const snapshot = job?.snapshot && typeof job.snapshot === 'object' ? job.snapshot : null

  const existing = []
  for (const pathname of [...new Set([...indexPaths, ...listed])]) {
    const payload = await readJson(pathname)
    existing.push({
      pathname,
      present: Boolean(payload),
      hasData: Boolean(payload?.data && typeof payload.data === 'object'),
      inIndex: indexPaths.includes(pathname),
    })
  }

  const target = indexPaths[0] || listed[0] || null
  const targetState = existing.find((row) => row.pathname === target)
  const url = new URL(req.url || '/', 'http://localhost')
  const inspectOnly = url.searchParams.get('inspect') === '1'

  const report = {
    indexPaths,
    listed,
    existing,
    target,
    snapshotJobId: job?.jobId || null,
    snapshotHasData: Boolean(snapshot?.data && typeof snapshot.data === 'object'),
    snapshotDocuments: documentsFromSnapshot(snapshot).map((doc) => doc.field),
    currentJobId: current?.jobId || null,
  }

  if (inspectOnly) return res.status(200).json({ ok: true, inspect: true, ...report })

  if (!target) return res.status(404).json({ ok: false, error: 'No form pathname', ...report })
  if (targetState?.hasData) return res.status(200).json({ ok: true, restored: false, reason: 'already present', ...report })
  if (!snapshot?.data || typeof snapshot.data !== 'object') {
    return res.status(404).json({ ok: false, error: '12:48 snapshot missing', ...report })
  }

  const payload = {
    formId: FORM_ID,
    data: snapshot.data,
    s3Documents: documentsFromSnapshot(snapshot),
    completeness: snapshot.completeness || null,
    updatedAt: new Date().toISOString(),
  }
  await putFormObject(target, JSON.stringify(payload), { allowOverwrite: true })
  const verify = await readJson(target)
  return res.status(200).json({
    ok: true,
    restored: Boolean(verify?.data && typeof verify.data === 'object'),
    pathname: target,
    firstName: verify?.data?.firstName || '',
    lastName: verify?.data?.lastName || '',
    idNumber: verify?.data?.idNumber || '',
    documents: Array.isArray(verify?.s3Documents) ? verify.s3Documents.map((doc) => doc.field) : [],
    ...report,
  })
}
