import { authHeaders } from './auth.js'

/** Target bucket for DS-160 document uploads (must match server `S3_BUCKET` default) */
export const S3_DOCUMENTS_BUCKET = 'jvisa-us'

/**
 * Same-origin POST/GET `/api/upload` in production. Upload sends files to the server; the server
 * writes to S3 using AWS_* env vars (Vercel). Never put access keys in VITE_*.
 * Dev: no upload/restore unless VITE_S3_UPLOAD_API_URL points at a running API (e.g. `vercel dev`).
 */
export function getS3UploadApiBase(opts = {}) {
  if (opts.uploadUrl) return opts.uploadUrl
  const explicit = import.meta.env.VITE_S3_UPLOAD_API_URL
  if (explicit) return explicit
  if (import.meta.env.PROD) return '/api/upload'
  return ''
}

function resolveUploadApiBase(opts) {
  return getS3UploadApiBase(opts)
}

function documentHeaders(opts = {}) {
  const guestToken = String(opts.guestToken || '').trim()
  return {
    ...authHeaders(),
    ...(guestToken ? { 'X-Guest-Token': guestToken } : {}),
  }
}

/**
 * @param {FileList|File|null|undefined} value
 * @returns {File|null}
 */
export function firstFile(value) {
  if (!value) return null
  if (value instanceof File) return value
  if (typeof value === 'object' && 'length' in value && value.length > 0) return value[0]
  return null
}

/**
 * Uploads files via POST to the server; server pushes to S3 with credentials from env.
 *
 * @param {string} formId
 * @param {{ name: string, file: File|null }[]} items
 * @param {{ uploadUrl?: string }} [opts]
 * @returns {Promise<{ results: { field: string, bucket: string, key: string }[], s3Disabled: boolean }>}
 */
export async function uploadFormDocumentsToS3(formId, items, opts = {}) {
  const base = resolveUploadApiBase(opts)
  console.log('[upload] base URL:', base || '(empty — S3 disabled/dev mode)', '| PROD:', import.meta.env.PROD)
  if (!base) return { results: [], s3Disabled: true }

  const results = []
  for (const { name, file } of items) {
    if (!(file instanceof File)) continue

    const ext = (file.name?.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '') || 'bin'
    const fileName = `${name}.${ext}`.slice(0, 180)
    const contentType = file.type || 'application/octet-stream'

    const uploadRes = await fetch(base, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'X-Form-Id': formId,
        'X-File-Name': fileName,
        ...documentHeaders(opts),
      },
      body: file,
    })

    if (!uploadRes.ok) {
      const text = await uploadRes.text()
      console.error('[upload] server error', { field: name, status: uploadRes.status, body: text.slice(0, 300) })
      const builtin = base === '/api/upload' || base.endsWith('/api/upload')
      if (builtin && uploadRes.status === 503) {
        try {
          const j = JSON.parse(text)
          if (j.code === 'S3_DISABLED') return { results: [], s3Disabled: true }
        } catch {
          /* fall through */
        }
      }
      throw new Error(`Upload failed (${uploadRes.status}): ${text}`)
    }

    const { key, bucket } = await uploadRes.json()
    results.push({ field: name, bucket: bucket || S3_DOCUMENTS_BUCKET, key })
  }
  return { results, s3Disabled: false }
}

/**
 * Deletes one intake scan from S3. Later translation and fill steps read `s3Documents`,
 * so a failed delete still leaves the form unused once that list no longer names the file.
 *
 * @param {string} key
 * @param {{ uploadUrl?: string }} [opts]
 * @returns {Promise<boolean>}
 */
export async function deleteFormDocumentFromS3(key, opts = {}) {
  const base = resolveUploadApiBase(opts)
  const objectKey = String(key || '').trim()
  if (!base || !objectKey) return false

  const url = new URL(base, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
  url.searchParams.set('key', objectKey)
  const res = await fetch(url.toString(), {
    method: 'DELETE',
    headers: documentHeaders(opts),
  })
  if (res.status === 404 || res.ok) return true
  const text = await res.text()
  console.warn('[upload] delete failed', { key: objectKey, status: res.status, body: text.slice(0, 300) })
  return false
}
