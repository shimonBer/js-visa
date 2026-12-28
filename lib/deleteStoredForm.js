/**
 * Helpers for deleting one stored form file.
 * A second copy of the same formId may still use the same uploaded scans.
 */
import { ds160SubmittedPdfKeys, pathnameMatchesFormId } from './ds160SubmittedPdfs.js'
import { getFormObject, listFormObjects } from './formObjectStore.js'
import { translationPdfKey } from './translationPdf.js'

const PREFIX = 'forms/'

function sanitizeFormId(formId) {
  const s = String(formId ?? '').trim().slice(0, 120)
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return null
  return s
}

/** Same rules as api/upload.js — only delete keys that pass this gate. */
export function sanitizeS3ObjectKey(raw) {
  const s = String(raw ?? '').trim()
  if (!s || s.length > 920 || s.includes('..')) return null
  const slash = s.indexOf('/')
  if (slash < 1) return null
  const formId = sanitizeFormId(s.slice(0, slash))
  const rest = s.slice(slash + 1)
  if (!formId || !rest || rest.includes('/')) return null
  if (!/^[a-zA-Z0-9_.-]+$/.test(rest) || rest.length > 200) return null
  return `${formId}/${rest}`
}

export function isAllowedFormPathname(pathname) {
  if (typeof pathname !== 'string') return false
  if (pathname.length > 500 || pathname.includes('..')) return false
  if (!pathname.startsWith(PREFIX) || !pathname.endsWith('.json')) return false
  return true
}

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

export function formIdFromPayload(payload) {
  return (
    (typeof payload?.data?.formUUID === 'string' && payload.data.formUUID.trim()) ||
    (typeof payload?.formId === 'string' && payload.formId.trim()) ||
    ''
  )
}

function nameOptionsFromPayload(payload) {
  return {
    firstName: payload?.data?.firstNameEnglish || payload?.data?.firstName,
    lastName: payload?.data?.lastNameEnglish || payload?.data?.lastName,
  }
}

/** Document keys listed on the payload, plus the conventional formId files. */
export function collectFormDocumentKeys(payload) {
  const keys = []
  const errors = []
  const seen = new Set()
  const docs = Array.isArray(payload?.s3Documents) ? payload.s3Documents : []
  for (const doc of docs) {
    const rawKey = doc && typeof doc.key === 'string' ? doc.key : ''
    const key = sanitizeS3ObjectKey(rawKey)
    if (!key) {
      if (rawKey) errors.push({ key: rawKey, error: 'Invalid S3 key in payload' })
      continue
    }
    if (seen.has(key)) continue
    seen.add(key)
    keys.push(key)
  }
  const formId = formIdFromPayload(payload)
  for (const item of [
    ...ds160SubmittedPdfKeys(formId),
    ...ds160SubmittedPdfKeys(formId, nameOptionsFromPayload(payload)),
  ]) {
    const key = sanitizeS3ObjectKey(item.key)
    if (!key || seen.has(key)) continue
    seen.add(key)
    keys.push(key)
  }
  const translationKey = sanitizeS3ObjectKey(translationPdfKey(formId))
  if (translationKey && !seen.has(translationKey)) {
    seen.add(translationKey)
    keys.push(translationKey)
  }
  return { keys, errors, formId }
}

export function keysReferencedByPayload(payload) {
  const keys = new Set()
  for (const doc of Array.isArray(payload?.s3Documents) ? payload.s3Documents : []) {
    const key = sanitizeS3ObjectKey(doc && typeof doc.key === 'string' ? doc.key : '')
    if (key) keys.add(key)
  }
  return keys
}

function formScopedKeys(formId, payload) {
  const keys = new Set()
  if (!formId) return keys
  for (const item of [
    ...ds160SubmittedPdfKeys(formId),
    ...ds160SubmittedPdfKeys(formId, nameOptionsFromPayload(payload)),
  ]) {
    const key = sanitizeS3ObjectKey(item.key)
    if (key) keys.add(key)
  }
  const translationKey = sanitizeS3ObjectKey(translationPdfKey(formId))
  if (translationKey) keys.add(translationKey)
  return keys
}

/**
 * Keys that belong only to the copy being deleted.
 * A remaining copy of the same formId keeps shared scans and form-level PDFs.
 */
export function keysSafeToDelete(payload, remainingPayloads = []) {
  const { keys, errors, formId } = collectFormDocumentKeys(payload)
  const remaining = Array.isArray(remainingPayloads) ? remainingPayloads : []
  if (remaining.some((other) => other?.unreadable === true)) {
    return { keys: [], kept: keys, errors, formId }
  }
  const used = new Set()
  for (const other of remaining) {
    for (const key of keysReferencedByPayload(other)) used.add(key)
  }
  const scoped = remaining.length > 0 ? formScopedKeys(formId, payload) : new Set()
  return {
    keys: keys.filter((key) => !used.has(key) && !scoped.has(key)),
    kept: keys.filter((key) => used.has(key) || scoped.has(key)),
    errors,
    formId,
  }
}

export async function listRemainingFormCopies(formId, exceptPathname) {
  const id = String(formId || '').trim()
  if (!id) return []
  const remaining = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: PREFIX, cursor, limit: 1000 })
    for (const blob of page.blobs || []) {
      const pathname = blob?.pathname
      if (!pathname || pathname === exceptPathname) continue
      if (!pathnameMatchesFormId(pathname, id)) continue
      try {
        const result = await getFormObject(pathname)
        if (!result || result.statusCode !== 200 || !result.stream) continue
        remaining.push(JSON.parse(await streamToUtf8(result.stream)))
      } catch {
        // A remaining file we cannot read still counts as a copy of this form.
        remaining.push({ unreadable: true })
      }
    }
    hasMore = page.hasMore
    cursor = page.cursor
  }
  return remaining
}
