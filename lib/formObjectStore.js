/**
 * Form JSON store. Pathnames stay `forms/…` and `forms-meta/…`.
 * FORM_STORE=s3 writes the Stockholm bucket. Anything else stays on Vercel Blob.
 * Staff logins (`auth/users.json`) are not part of this store.
 */
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { Readable } from 'node:stream'
import { del, get, list, put } from '@vercel/blob'
import { shadowFormDelete, shadowFormSave } from './shadowWrite.js'
import { syncListProjectionAfterDelete, syncListProjectionAfterWrite } from './listProjection.js'

const DEFAULT_BUCKET = 'jvisa-us'
const DEFAULT_REGION = 'eu-north-1'
const FORM_PREFIXES = ['forms/', 'forms-meta/']
const memoryObjects = new Map()

export function formStoreMode() {
  const mode = process.env.FORM_STORE?.trim().toLowerCase()
  if (mode === 's3') return 's3'
  if (mode === 'memory') return 'memory'
  return 'blob'
}

export function formStoreReady() {
  if (formStoreMode() === 's3') {
    return Boolean(process.env.AWS_ACCESS_KEY_ID?.trim() && process.env.AWS_SECRET_ACCESS_KEY?.trim())
  }
  if (formStoreMode() === 'memory') return true
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim())
}

/** Test helper. Production never sets FORM_STORE=memory. */
export function resetMemoryFormStore() {
  memoryObjects.clear()
}

export function isFormObjectKey(pathname) {
  if (typeof pathname !== 'string') return false
  const key = pathname.trim()
  if (!key || key.length > 500 || key.includes('..') || key.startsWith('/') || key.includes('\\')) return false
  return FORM_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/**
 * A second copy must not put an older Blob body over a form already saved to S3.
 * Missing blob time with an existing S3 object skips. Missing S3 object copies.
 */
export function shouldCopyFormObject({ blobUploadedAt, s3LastModified }) {
  if (!s3LastModified) return true
  const blobTime = blobUploadedAt ? new Date(blobUploadedAt).getTime() : NaN
  const s3Time = new Date(s3LastModified).getTime()
  if (Number.isNaN(blobTime) || Number.isNaN(s3Time)) return false
  return blobTime > s3Time
}

function assertFormObjectKey(pathname) {
  if (!isFormObjectKey(pathname)) {
    const err = new Error('Invalid form object key')
    err.code = 'INVALID_KEY'
    throw err
  }
  return pathname.trim()
}

function blobToken() {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (!token) {
    const err = new Error('Blob not configured')
    err.code = 'BLOB_DISABLED'
    throw err
  }
  return token
}

function resolveBucket() {
  return process.env.S3_BUCKET?.trim() || process.env.S3_BUCKET_NAME?.trim() || DEFAULT_BUCKET
}

function resolveS3Region() {
  return (
    process.env.S3_REGION?.trim() ||
    process.env.AWS_S3_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    DEFAULT_REGION
  )
}

function awsCredentials() {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  if (!accessKeyId || !secretAccessKey) return null
  const sessionToken = process.env.AWS_SESSION_TOKEN?.trim()
  return {
    accessKeyId,
    secretAccessKey,
    ...(sessionToken ? { sessionToken } : {}),
  }
}

let s3
function s3Client() {
  const credentials = awsCredentials()
  if (!credentials) {
    const err = new Error('S3 credentials are not configured')
    err.code = 'S3_DISABLED'
    throw err
  }
  if (!s3) {
    s3 = new S3Client({
      region: resolveS3Region(),
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials,
    })
  }
  return s3
}

function isMissing(err) {
  const status = err?.$metadata?.httpStatusCode
  const name = String(err?.name || err?.Code || '')
  return status === 404 || name === 'NotFound' || name === 'NoSuchKey'
}

function isPrecondition(err) {
  const status = err?.$metadata?.httpStatusCode || err?.statusCode
  const name = String(err?.name || '')
  return status === 412 || name === 'PreconditionFailed'
}

function preconditionError(err) {
  const wrapped = new Error('precondition failed')
  wrapped.name = 'PreconditionFailed'
  wrapped.statusCode = 412
  wrapped.cause = err
  return wrapped
}

function toWebStream(body) {
  if (!body) return null
  if (typeof body.getReader === 'function') return body
  if (typeof body.transformToWebStream === 'function') return body.transformToWebStream()
  return Readable.toWeb(body)
}

async function getFromS3(pathname) {
  const key = assertFormObjectKey(pathname)
  try {
    const out = await s3Client().send(new GetObjectCommand({ Bucket: resolveBucket(), Key: key }))
    const stream = toWebStream(out.Body)
    if (!stream) return null
    return {
      statusCode: 200,
      stream,
      blob: {
        pathname: key,
        uploadedAt: out.LastModified ?? null,
        size: out.ContentLength ?? null,
        contentType: out.ContentType || 'application/json',
      },
    }
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}

async function putToS3(pathname, body, { allowOverwrite }) {
  const key = assertFormObjectKey(pathname)
  try {
    await s3Client().send(new PutObjectCommand({
      Bucket: resolveBucket(),
      Key: key,
      Body: body,
      ContentType: 'application/json',
      ...(allowOverwrite ? {} : { IfNoneMatch: '*' }),
    }))
  } catch (err) {
    if (isPrecondition(err)) throw preconditionError(err)
    throw err
  }
}

/** LastModified and size as the staff list reads them from the store listing. */
export async function statFormObject(pathname) {
  const key = assertFormObjectKey(pathname)
  if (formStoreMode() === 'memory') {
    if (!memoryObjects.has(key)) return null
    const body = memoryObjects.get(key)
    return { uploadedAt: new Date(), size: Buffer.byteLength(body) }
  }
  if (formStoreMode() === 's3') {
    const head = await headFormObjectOnS3(key)
    if (!head) return null
    return { uploadedAt: head.lastModified, size: head.size }
  }
  const result = await get(key, { access: 'private', token: blobToken() })
  if (!result || result.statusCode !== 200) return null
  return {
    uploadedAt: result.blob?.uploadedAt ?? null,
    size: result.blob?.size ?? null,
  }
}

export async function headFormObjectOnS3(pathname) {
  const key = assertFormObjectKey(pathname)
  try {
    const out = await s3Client().send(new HeadObjectCommand({ Bucket: resolveBucket(), Key: key }))
    return { lastModified: out.LastModified ?? null, size: out.ContentLength ?? 0 }
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}

/** Copy script writes straight to S3, including while FORM_STORE is still blob. */
export async function putFormObjectOnS3(pathname, body) {
  await putToS3(pathname, body, { allowOverwrite: true })
}

function memoryBody(body) {
  if (typeof body === 'string') return body
  if (Buffer.isBuffer(body)) return body.toString('utf8')
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8')
  return String(body ?? '')
}

function memoryResult(pathname, body) {
  return {
    statusCode: 200,
    stream: new Response(body).body,
    blob: {
      pathname,
      uploadedAt: new Date(),
      size: Buffer.byteLength(body),
      contentType: 'application/json',
    },
  }
}

export async function getFormObject(pathname) {
  const key = assertFormObjectKey(pathname)
  if (formStoreMode() === 'memory') {
    if (!memoryObjects.has(key)) return null
    return memoryResult(key, memoryObjects.get(key))
  }
  if (formStoreMode() === 's3') return getFromS3(key)
  return get(key, { access: 'private', token: blobToken() })
}

export async function putFormObject(pathname, body, { allowOverwrite = true } = {}) {
  const key = assertFormObjectKey(pathname)
  if (formStoreMode() === 'memory') {
    if (!allowOverwrite && memoryObjects.has(key)) {
      throw preconditionError()
    }
    memoryObjects.set(key, memoryBody(body))
    await shadowFormSave(key, body)
    await syncListProjectionAfterWrite(key, body)
    return
  }
  if (formStoreMode() === 's3') {
    await putToS3(key, body, { allowOverwrite })
    await shadowFormSave(key, body)
    await syncListProjectionAfterWrite(key, body)
    return
  }
  await put(key, body, {
    access: 'private',
    token: blobToken(),
    contentType: 'application/json',
    allowOverwrite,
  })
  await shadowFormSave(key, body)
  await syncListProjectionAfterWrite(key, body)
}

export async function deleteFormObject(pathname) {
  const key = assertFormObjectKey(pathname)
  if (formStoreMode() === 'memory') {
    memoryObjects.delete(key)
    await shadowFormDelete(key)
    await syncListProjectionAfterDelete(key)
    return
  }
  if (formStoreMode() === 's3') {
    await s3Client().send(new DeleteObjectCommand({ Bucket: resolveBucket(), Key: key }))
    await shadowFormDelete(key)
    await syncListProjectionAfterDelete(key)
    return
  }
  await del(key, { token: blobToken() })
  await shadowFormDelete(key)
  await syncListProjectionAfterDelete(key)
}

export async function listFormObjects({ prefix, cursor, limit = 1000 } = {}) {
  const safePrefix = String(prefix || '')
  if (!FORM_PREFIXES.includes(safePrefix)) {
    const err = new Error('Invalid form object prefix')
    err.code = 'INVALID_KEY'
    throw err
  }
  if (formStoreMode() === 'memory') {
    const blobs = [...memoryObjects.entries()]
      .filter(([key]) => key.startsWith(safePrefix) && isFormObjectKey(key) && !key.endsWith('/'))
      .map(([pathname, body]) => ({
        pathname,
        size: Buffer.byteLength(body),
        uploadedAt: new Date(),
      }))
    return { blobs, hasMore: false, cursor: undefined }
  }
  if (formStoreMode() === 's3') {
    const out = await s3Client().send(new ListObjectsV2Command({
      Bucket: resolveBucket(),
      Prefix: safePrefix,
      ContinuationToken: cursor || undefined,
      MaxKeys: limit,
    }))
    const blobs = (out.Contents || [])
      .filter((obj) => obj.Key && isFormObjectKey(obj.Key) && !obj.Key.endsWith('/'))
      .map((obj) => ({
        pathname: obj.Key,
        size: obj.Size ?? 0,
        uploadedAt: obj.LastModified ?? null,
      }))
    return {
      blobs,
      hasMore: Boolean(out.IsTruncated),
      cursor: out.NextContinuationToken,
    }
  }
  return list({
    prefix: safePrefix,
    token: blobToken(),
    cursor,
    limit,
  })
}
