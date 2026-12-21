import { authHeaders } from './auth.js'
import { getS3UploadApiBase } from './uploadFormDocuments.js'
import { ds160SubmittedPdfKeys } from '../../lib/ds160SubmittedPdfs.js'

export {
  DS160_APPLICATION_FIELD,
  DS160_APPLICATION_FILE,
  DS160_CONFIRMATION_FIELD,
  DS160_CONFIRMATION_FILE,
  DS160_SUBMITTED_PDF_FIELDS,
  ds160SubmittedPdfFileName,
  ds160SubmittedPdfKeys,
  isDs160SubmittedPdfField,
  submittedPdfsFromDocuments,
} from '../../lib/ds160SubmittedPdfs.js'

function uploadUrl(key, extra = {}) {
  const base = getS3UploadApiBase()
  if (!base || !key) return null
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
  const u = new URL(base, origin)
  u.searchParams.set('key', key)
  for (const [name, value] of Object.entries(extra)) {
    if (value != null && value !== '') u.searchParams.set(name, String(value))
  }
  return u.toString()
}

/**
 * @param {string} formId
 * @returns {Promise<{ field: string, key: string, fileName: string, lastModified?: string }[]>}
 */
export async function probeDs160SubmittedPdfs(formId, nameOptions) {
  const prefixed = ds160SubmittedPdfKeys(formId, nameOptions)
  const plain = ds160SubmittedPdfKeys(formId)
  const seen = new Set()
  const items = [...plain, ...prefixed].filter((item) => {
    if (seen.has(item.key)) return false
    seen.add(item.key)
    return true
  })
  if (!getS3UploadApiBase() || items.length === 0) return []

  const found = []
  await Promise.all(
    items.map(async (item) => {
      const url = uploadUrl(item.key, { exists: '1' })
      if (!url) return
      try {
        const res = await fetch(url, { method: 'GET', headers: authHeaders() })
        if (!res.ok) return
        const body = await res.json().catch(() => ({}))
        if (body?.exists === false) return
        const lastModified = typeof body?.lastModified === 'string' ? body.lastModified : ''
        found.push({
          field: item.field,
          key: item.key,
          fileName: item.fileName,
          ...(lastModified ? { lastModified } : {}),
        })
      } catch {
        /* missing or unreachable */
      }
    }),
  )
  const byField = new Map()
  for (const item of found) {
    const current = byField.get(item.field)
    if (!current || item.fileName.length > current.fileName.length) byField.set(item.field, item)
  }
  return [...byField.values()]
}

/**
 * @param {string} key
 * @param {string} fileName
 */
export async function downloadS3FormDocument(key, fileName) {
  const url = uploadUrl(key, { download: '1' })
  if (!url) throw new Error('S3 download is not configured')
  const res = await fetch(url, { method: 'GET', headers: authHeaders() })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text.slice(0, 200) || `Download failed (${res.status})`)
  }
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = fileName || 'document.pdf'
  a.click()
  URL.revokeObjectURL(href)
}

/** @param {string} key @returns {Promise<string>} raw base64, no data: prefix */
export async function fetchS3FormDocumentBase64(key) {
  const url = uploadUrl(key, { download: '1' })
  if (!url) throw new Error('S3 download is not configured')
  const res = await fetch(url, { method: 'GET', headers: authHeaders() })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text.slice(0, 200) || `Download failed (${res.status})`)
  }
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (!bytes.length) throw new Error('Downloaded PDF is empty')
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}
