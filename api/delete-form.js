/**
 * POST /api/delete-form
 * Body: JSON { pathname: string } — must be a `forms/*.json` path.
 * Loads the form JSON, deletes referenced document objects that no remaining
 * copy of the same form still uses, deletes the form JSON, and drops that
 * path from the status index.
 */

import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { authorizeStaff } from '../lib/staffAuthorize.js'
import {
  collectFormDocumentKeys,
  formIdFromPayload,
  isAllowedFormPathname,
  keysSafeToDelete,
  listRemainingFormCopies,
} from '../lib/deleteStoredForm.js'
import { deleteFormObject, formStoreMode, formStoreReady, getFormObject } from '../lib/formObjectStore.js'
import { removeStatusIndexPath } from '../lib/formStatusIndex.js'

const DEFAULT_BUCKET = 'jvisa-us'
const DEFAULT_REGION = 'eu-north-1'

function resolveBucket() {
  const fromEnv = process.env.S3_BUCKET?.trim() || process.env.S3_BUCKET_NAME?.trim()
  return fromEnv || DEFAULT_BUCKET
}

function resolveS3Region() {
  const explicit =
    process.env.S3_REGION?.trim() ||
    process.env.AWS_S3_REGION?.trim() ||
    process.env.AWS_REGION?.trim()
  return explicit || DEFAULT_REGION
}

/** @param {import('http').IncomingMessage} req */
async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  const chunks = []
  for await (const chunk of req) {
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  return JSON.parse(raw)
}

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

function makeS3Client(accessKeyId, secretAccessKey, sessionToken) {
  const region = resolveS3Region()
  return new S3Client({
    region,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId,
      secretAccessKey,
      ...(sessionToken && { sessionToken }),
    },
  })
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const authResult = await authorizeStaff(req, 'documentsDelete')
  if (!authResult.ok) {
    return res.status(authResult.status).json({ error: authResult.error })
  }

  if (!formStoreReady()) {
    const onS3 = formStoreMode() === 's3'
    return res.status(503).json({
      error: onS3 ? 'Form store is not configured' : 'Blob not configured',
      code: onS3 ? 'FORM_STORE_DISABLED' : 'BLOB_DISABLED',
    })
  }

  let body
  try {
    body = await readBodyJson(req)
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' })
  }

  const pathname = typeof body.pathname === 'string' ? body.pathname.trim() : ''
  if (!isAllowedFormPathname(pathname)) {
    return res.status(400).json({ error: 'Invalid pathname (expected forms/… .json)' })
  }

  try {
    const result = await getFormObject(pathname)
    if (!result || result.statusCode !== 200 || !result.stream) {
      return res.status(404).json({ error: 'Blob not found', pathname })
    }

    const text = await streamToUtf8(result.stream)
    let payload
    try {
      payload = JSON.parse(text)
    } catch {
      return res.status(500).json({ error: 'Invalid JSON in blob' })
    }

    const s3Deleted = []
    const s3Errors = []

    const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
    const sessionToken = process.env.AWS_SESSION_TOKEN?.trim()
    const collected = collectFormDocumentKeys(payload)
    s3Errors.push(...collected.errors)

    if (accessKeyId && secretAccessKey) {
      const bucket = resolveBucket()
      const client = makeS3Client(accessKeyId, secretAccessKey, sessionToken)
      let remainingPayloads = []
      let remainingScanFailed = false
      const formId = formIdFromPayload(payload)
      if (formId) {
        try {
          remainingPayloads = await listRemainingFormCopies(formId, pathname)
        } catch (err) {
          remainingScanFailed = true
          console.warn('[delete-form] remaining copy scan failed:', err?.message || err)
        }
      }
      const planned = remainingScanFailed
        ? { keys: [] }
        : keysSafeToDelete(payload, remainingPayloads)

      for (const key of planned.keys) {
        try {
          await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
          s3Deleted.push(key)
        } catch (e) {
          const code = e?.name || e?.Code || 'DeleteFailed'
          s3Errors.push({ key, error: String(e?.message || code) })
          console.error('[delete-form] DeleteObject', key, e)
        }
      }
    } else if (Array.isArray(payload?.s3Documents) && payload.s3Documents.length > 0) {
      return res.status(503).json({
        error: 'S3 not configured; cannot delete uploaded files. Form JSON was not removed.',
        code: 'S3_DISABLED',
      })
    }

    await deleteFormObject(pathname)
    try {
      await removeStatusIndexPath(pathname)
    } catch (err) {
      console.warn('[delete-form] status index cleanup failed:', err?.message || err)
    }

    return res.status(200).json({
      ok: true,
      pathname,
      s3Deleted,
      s3Errors,
    })
  } catch (e) {
    console.error('[delete-form]', e)
    return res.status(500).json({ error: e?.message || 'Delete failed' })
  }
}
