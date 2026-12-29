import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { handleGrokFill, handleGrokI94, handleGrokI94Payload, handleGrokI94Result, handleGrokI94Status, handleGrokPayload, handleGrokResult, handleGrokSignup, handleGrokSignupStatus, handleGrokStatus, handleOperationStatus, handleVisaAccount, handleVisaAccountPayload, handleVisaAccountStatus, handleVisaPayment, handleVisaPaymentStatus } from '../lib/grokBotRoutes.js'
import { isDs160SubmittedPdfFileName, siblingDs160SubmittedPdfFileName } from '../lib/ds160SubmittedPdfs.js'
import { authorizeDocumentRequest, formIdFromObjectKey } from '../lib/documentAccess.js'
import { recordSubmittedPdf, stampDs160FilledAt } from '../lib/formStatusIndex.js'
import { shadowDocumentUpload } from '../lib/shadowWrite.js'
import { shadowDocumentVersion } from '../lib/shadowPhase2.js'

const DEFAULT_BUCKET = 'jvisa-us'
const DEFAULT_REGION = 'eu-north-1'

/**
 * Vercel injects AWS_REGION = the *deployment* region (see Vercel KB “AWS SDK environment variables”).
 * That is often NOT your S3 bucket region → SignatureDoesNotMatch. Prefer S3_REGION for the bucket.
 */
function resolveBucket() {
  const fromEnv =
    process.env.S3_BUCKET?.trim() || process.env.S3_BUCKET_NAME?.trim()
  return fromEnv || DEFAULT_BUCKET
}

function resolveS3Region() {
  const explicit =
    process.env.S3_REGION?.trim() ||
    process.env.AWS_S3_REGION?.trim() ||
    process.env.AWS_REGION?.trim()
  return explicit || DEFAULT_REGION
}

/** Logged once per serverless instance on first upload. No secret values (lengths only). */
let awsEnvSnapshotLogged = false

function maybeLogAwsEnvSnapshot(bucket, region, accessKeyId, secretAccessKey) {
  if (awsEnvSnapshotLogged) return
  awsEnvSnapshotLogged = true
  console.log('[upload] aws env snapshot (sanitized)', {
    regionResolved: region,
    bucketResolved: bucket,
    S3_REGION: process.env.S3_REGION ?? null,
    AWS_S3_REGION: process.env.AWS_S3_REGION ?? null,
    AWS_REGION: process.env.AWS_REGION ?? null,
    S3_BUCKET: process.env.S3_BUCKET ?? null,
    S3_BUCKET_NAME: process.env.S3_BUCKET_NAME ?? null,
    VERCEL: process.env.VERCEL ?? null,
    hasAccessKeyId: !!accessKeyId,
    hasSecretAccessKey: !!secretAccessKey,
    accessKeyIdLen: accessKeyId?.length ?? 0,
    secretAccessKeyLen: secretAccessKey?.length ?? 0,
    hasSessionToken: !!process.env.AWS_SESSION_TOKEN?.trim(),
    requestChecksumCalculation: 'WHEN_REQUIRED',
  })
}

/** @param {import('http').IncomingMessage} req */
async function readBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  for await (const chunk of req) {
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function sanitizeFormId(formId) {
  const s = String(formId ?? '').trim().slice(0, 120)
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return null
  return s
}

function sanitizeFileName(fileName) {
  const base = String(fileName ?? '')
    .trim()
    .replace(/[/\\]/g, '')
    .slice(0, 180)
  if (!base || base.includes('..')) return null
  return base
}

function sanitizeContentType(ct) {
  const s = String(ct || 'application/octet-stream').trim().slice(0, 120)
  if (!/^[\w./+-]+$/.test(s)) return 'application/octet-stream'
  return s
}

/** S3 object key from ?key=formId/fileName (must match upload layout). */
function sanitizeS3ObjectKeyFromQuery(raw) {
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

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024

function attachmentFileName(key) {
  const name = key.includes('/') ? key.slice(key.lastIndexOf('/') + 1) : key
  const safe = String(name || 'document.bin').replace(/["\\]/g, '')
  return safe.slice(0, 180) || 'document.bin'
}

function applyUploadCors(req, res) {
  const origin = String(req.headers.origin || '')
  const allowed =
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    /^https:\/\/([a-z0-9-]+\.)?vercel\.app$/.test(origin) ||
    origin === 'https://js-visa.vercel.app'
  if (!allowed) return
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Form-Id, X-File-Name, Authorization, X-Guest-Token')
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS')
  res.setHeader('Vary', 'Origin')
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
 * POST raw file body. Headers: X-Form-Id, X-File-Name; Content-Type = file MIME type.
 * GET ?key=formId/fileName — download same object (for restoring drafts).
 * GET ?key=&exists=1 — HeadObject only, JSON { exists }.
 * GET ?key=&download=1 — same download with Content-Disposition: attachment.
 * Uploads with AWS credentials from env (never exposed to the browser).
 * Region: S3_REGION → AWS_S3_REGION → AWS_REGION → default. On Vercel, set S3_REGION to the bucket region.
 */
export default async function handler(req, res) {
  applyUploadCors(req, res)
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const grokAction = requestUrl.searchParams.get('grok')
  if (grokAction === 'fill') return handleGrokFill(req, res, storeFormUpload)
  if (grokAction === 'payload') return handleGrokPayload(req, res, readFormUpload)
  if (grokAction === 'result') return handleGrokResult(req, res, storeFormUpload, readFormUpload)
  if (grokAction === 'status') return handleGrokStatus(req, res)
  if (grokAction === 'signup') return handleGrokSignup(req, res, storeFormUpload)
  if (grokAction === 'signup-status') return handleGrokSignupStatus(req, res)
  if (grokAction === 'i94') return handleGrokI94(req, res, storeFormUpload)
  if (grokAction === 'i94-payload') return handleGrokI94Payload(req, res, readFormUpload)
  if (grokAction === 'i94-status') return handleGrokI94Status(req, res)
  if (grokAction === 'i94-result') return handleGrokI94Result(req, res, storeFormUpload, readFormUpload)
  if (grokAction === 'visa-account') return handleVisaAccount(req, res)
  if (grokAction === 'visa-account-payload') return handleVisaAccountPayload(req, res)
  if (grokAction === 'visa-account-status') return handleVisaAccountStatus(req, res)
  if (grokAction === 'payment') return handleVisaPayment(req, res)
  if (grokAction === 'payment-status') return handleVisaPaymentStatus(req, res)
  if (grokAction === 'operation-status') return handleOperationStatus(req, res)

  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  const sessionToken = process.env.AWS_SESSION_TOKEN?.trim()

  if (req.method === 'GET' || req.method === 'HEAD') {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const rawKeyParam = url.searchParams.get('key')
    const wantsDownload = rawKeyParam != null && String(rawKeyParam).trim() !== ''
    const existsOnly = url.searchParams.get('exists') === '1' || req.method === 'HEAD'
    const asAttachment = url.searchParams.get('download') === '1'

    if (wantsDownload) {
      const keyForAuth = sanitizeS3ObjectKeyFromQuery(rawKeyParam)
      const downloadAuth = await authorizeDocumentRequest(
        req,
        'documentsDownload',
        formIdFromObjectKey(keyForAuth),
      )
      if (!downloadAuth.ok) {
        res.status(downloadAuth.status).json({ error: downloadAuth.error })
        return
      }
      if (!accessKeyId || !secretAccessKey) {
        res.status(503).json({
          error: 'S3 upload not configured',
          code: 'S3_DISABLED',
        })
        return
      }
      let rawKey = rawKeyParam
      try {
        rawKey = decodeURIComponent(String(rawKeyParam))
      } catch {
        rawKey = rawKeyParam
      }
      const key = sanitizeS3ObjectKeyFromQuery(rawKey)
      if (!key) {
        res.status(400).json({ error: 'Invalid key' })
        return
      }

      const bucket = resolveBucket()
      maybeLogAwsEnvSnapshot(bucket, resolveS3Region(), accessKeyId, secretAccessKey)
      const client = makeS3Client(accessKeyId, secretAccessKey, sessionToken)

      if (existsOnly) {
        try {
          const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
          const lastModified = head.LastModified ? new Date(head.LastModified).toISOString() : null
          res.status(200).json({
            exists: true,
            key,
            bucket,
            ...(lastModified ? { lastModified } : {}),
          })
        } catch (e) {
          const status = e?.$metadata?.httpStatusCode
          const code = e?.name || e?.Code
          if (status === 404 || code === 'NotFound' || code === 'NoSuchKey') {
            // exists=1 is a probe. 200 keeps a missing file out of the browser error console.
            const missingStatus = url.searchParams.get('exists') === '1' ? 200 : 404
            res.status(missingStatus).json({ exists: false, key })
            return
          }
          console.error('[upload] HeadObject', e)
          res.status(500).json({ error: 'S3 lookup failed', code: 'HEAD_FAILED' })
        }
        return
      }

      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
        const stream = out.Body
        if (!stream) {
          res.status(404).json({ error: 'Not found' })
          return
        }
        const chunks = []
        let total = 0
        for await (const chunk of stream) {
          total += chunk.length
          if (total > MAX_DOWNLOAD_BYTES) {
            res.status(413).json({ error: 'File too large' })
            return
          }
          chunks.push(chunk)
        }
        const buf = Buffer.concat(chunks)
        const ctRaw = out.ContentType ? String(out.ContentType).trim() : ''
        const ct = sanitizeContentType(ctRaw)
        res.setHeader('Content-Type', ct)
        res.setHeader('Cache-Control', 'private, no-store')
        if (asAttachment) {
          res.setHeader('Content-Disposition', `attachment; filename="${attachmentFileName(key)}"`)
        }
        res.status(200).send(buf)
      } catch (e) {
        const status = e?.$metadata?.httpStatusCode
        const code = e?.name || e?.Code
        if (status === 404 || code === 'NoSuchKey') {
          res.status(404).json({ error: 'Not found' })
          return
        }
        console.error('[upload] GetObject', e)
        res.status(500).json({
          error: 'S3 download failed',
          code: 'DOWNLOAD_FAILED',
        })
      }
      return
    }

    const debugAuth = await authorizeDocumentRequest(req, 'documentsDownload', '')
    if (!debugAuth.ok) {
      res.status(debugAuth.status).json({ error: debugAuth.error })
      return
    }

    if (process.env.DEBUG_UPLOAD === '1') {
      const bucket = resolveBucket()
      const region = resolveS3Region()
      res.status(200).json({
        vercel: process.env.VERCEL === '1',
        regionUsed: region,
        bucket,
        envAwsRegion: process.env.AWS_REGION ?? null,
        hasAccessKeyId: !!process.env.AWS_ACCESS_KEY_ID?.trim(),
        hasSecretAccessKey: !!process.env.AWS_SECRET_ACCESS_KEY?.trim(),
        requestChecksumCalculation: 'WHEN_REQUIRED',
        hint:
          'Set S3_REGION to your bucket region. On Vercel, AWS_REGION defaults to the deployment region unless you override it for Production.',
      })
      return
    }

    res.setHeader('Allow', 'GET, HEAD, POST, OPTIONS')
    res.status(400).json({
      error: 'Missing or invalid key query parameter (use ?key=formId/fileName, or DEBUG_UPLOAD=1 for diagnostics)',
    })
    return
  }

  if (req.method === 'DELETE') {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    let rawKey = url.searchParams.get('key')
    try {
      rawKey = rawKey == null ? '' : decodeURIComponent(String(rawKey))
    } catch {
      rawKey = url.searchParams.get('key')
    }
    const key = sanitizeS3ObjectKeyFromQuery(rawKey)
    const deleteAuth = await authorizeDocumentRequest(req, 'documentsUpload', formIdFromObjectKey(key))
    if (!deleteAuth.ok) {
      res.status(deleteAuth.status).json({ error: deleteAuth.error })
      return
    }
    if (!key) {
      res.status(400).json({ error: 'Invalid key' })
      return
    }
    const { isIntakeDocumentKey } = await import('../src/lib/uploadedDocuments.js')
    if (!isIntakeDocumentKey(key)) {
      res.status(400).json({ error: 'Only questionnaire scans can be removed' })
      return
    }
    if (!accessKeyId || !secretAccessKey) {
      res.status(503).json({
        error: 'S3 upload not configured',
        code: 'S3_DISABLED',
      })
      return
    }
    const bucket = resolveBucket()
    maybeLogAwsEnvSnapshot(bucket, resolveS3Region(), accessKeyId, secretAccessKey)
    const client = makeS3Client(accessKeyId, secretAccessKey, sessionToken)
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      res.status(200).json({ ok: true, key })
    } catch (e) {
      console.error('[upload] DeleteObject', e)
      res.status(500).json({ error: 'S3 delete failed', code: 'DELETE_FAILED' })
    }
    return
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, HEAD, POST, DELETE, OPTIONS')
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const formId = sanitizeFormId(req.headers['x-form-id'])
  const fileName = sanitizeFileName(req.headers['x-file-name'])
  const uploadAuth = await authorizeDocumentRequest(req, 'documentsUpload', formId)
  if (!uploadAuth.ok) {
    res.status(uploadAuth.status).json({ error: uploadAuth.error })
    return
  }

  const contentType = sanitizeContentType(req.headers['content-type'])

  if (!formId || !fileName) {
    res.status(400).json({ error: 'Missing or invalid X-Form-Id / X-File-Name' })
    return
  }

  let body
  try {
    body = await readBodyBuffer(req)
  } catch (e) {
    console.error('[upload] body read', e)
    res.status(400).json({ error: 'Could not read body' })
    return
  }

  const stored = await storeFormUpload({ formId, fileName, contentType, body })
  if (!stored.ok) {
    res.status(stored.status).json({ error: stored.error, ...(stored.code ? { code: stored.code } : {}) })
    return
  }
  res.status(200).json({ key: stored.key, bucket: stored.bucket })
}

/**
 * Put one form file in S3. When both DS-160 result PDFs exist, stamp the form filled.
 * @param {{ formId: string, fileName: string, contentType?: string, body: Buffer }} input
 */
export async function storeFormUpload({ formId, fileName, contentType, body }) {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  const sessionToken = process.env.AWS_SESSION_TOKEN?.trim()
  const safeFormId = sanitizeFormId(formId)
  const safeName = sanitizeFileName(fileName)
  const safeType = sanitizeContentType(contentType)

  if (!accessKeyId || !secretAccessKey) {
    console.error('[upload] S3_DISABLED — AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY not set')
    return { ok: false, status: 503, error: 'S3 upload not configured', code: 'S3_DISABLED' }
  }
  if (!safeFormId || !safeName) {
    return { ok: false, status: 400, error: 'Missing or invalid form id / file name' }
  }
  if (!body?.length) {
    console.warn('[upload] empty body', { formId: safeFormId, fileName: safeName, contentType: safeType })
    return { ok: false, status: 400, error: 'Empty body' }
  }

  const bucket = resolveBucket()
  maybeLogAwsEnvSnapshot(bucket, resolveS3Region(), accessKeyId, secretAccessKey)
  const key = `${safeFormId}/${safeName}`
  if (key.length > 900) {
    return { ok: false, status: 400, error: 'Key too long' }
  }

  const client = makeS3Client(accessKeyId, secretAccessKey, sessionToken)
  console.log('[upload] starting PutObject', {
    key,
    bucket,
    contentType: safeType,
    sizeBytes: body.length,
  })

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: safeType,
      }),
    )
    console.log('[upload] PutObject success', { key, bucket, sizeBytes: body.length })
    await shadowDocumentUpload({
      formId: safeFormId,
      fileName: safeName,
      contentType: safeType,
      sizeBytes: body.length,
      bucket,
      key,
    })
    await shadowDocumentVersion({
      formId: safeFormId,
      fileName: safeName,
      contentType: safeType,
      sizeBytes: body.length,
      key,
      bytes: body,
    })
    if (isDs160SubmittedPdfFileName(safeName)) {
      try {
        const removed = await recordSubmittedPdf(safeFormId, { key, fileName: safeName, bucket })
        for (const oldKey of removed) {
          if (!oldKey || oldKey === key) continue
          await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: oldKey }))
          console.log('[upload] replaced previous DS-160 PDF', { key: oldKey })
        }
      } catch (err) {
        console.warn('[upload] could not replace previous DS-160 PDF', err?.message || err)
      }
      try {
        const sibling = siblingDs160SubmittedPdfFileName(safeName)
        if (sibling) {
          await client.send(new HeadObjectCommand({ Bucket: bucket, Key: `${safeFormId}/${sibling}` }))
          await stampDs160FilledAt(safeFormId)
        }
      } catch (err) {
        const status = err?.$metadata?.httpStatusCode
        const code = err?.name || err?.Code
        if (status !== 404 && code !== 'NotFound' && code !== 'NoSuchKey') {
          console.warn('[upload] ds160FilledAt stamp failed', err?.message || err)
        }
      }
    }
    return { ok: true, status: 200, key, bucket }
  } catch (e) {
    console.error('[upload] PutObject failed', {
      key,
      bucket,
      errorName: e?.name,
      errorMessage: e?.message,
      httpStatus: e?.$metadata?.httpStatusCode,
      requestId: e?.$metadata?.requestId,
    })
    return { ok: false, status: 500, error: 'S3 upload failed', code: 'UPLOAD_FAILED' }
  }
}

/**
 * Read one form file from S3.
 * @param {{ formId: string, fileName: string }} input
 */
export async function readFormUpload({ formId, fileName }) {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  const sessionToken = process.env.AWS_SESSION_TOKEN?.trim()
  const safeFormId = sanitizeFormId(formId)
  const safeName = sanitizeFileName(fileName)
  if (!accessKeyId || !secretAccessKey) {
    return { ok: false, status: 503, error: 'S3 upload not configured' }
  }
  if (!safeFormId || !safeName) {
    return { ok: false, status: 400, error: 'Missing or invalid form id / file name' }
  }
  const key = `${safeFormId}/${safeName}`
  const client = makeS3Client(accessKeyId, secretAccessKey, sessionToken)
  try {
    const out = await client.send(new GetObjectCommand({ Bucket: resolveBucket(), Key: key }))
    if (!out.Body) return { ok: false, status: 404, error: 'Not found' }
    const chunks = []
    let total = 0
    for await (const chunk of out.Body) {
      total += chunk.length
      if (total > MAX_DOWNLOAD_BYTES) return { ok: false, status: 413, error: 'File too large' }
      chunks.push(chunk)
    }
    return { ok: true, status: 200, body: Buffer.concat(chunks) }
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode
    const code = err?.name || err?.Code
    if (status === 404 || code === 'NoSuchKey' || code === 'NotFound') {
      return { ok: false, status: 404, error: 'Not found' }
    }
    console.error('[upload] GetObject failed', err?.message || err)
    return { ok: false, status: 500, error: 'S3 download failed' }
  }
}
