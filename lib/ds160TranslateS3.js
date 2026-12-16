/**
 * Presign intake scans for the translation routine, and store the returned PDF.
 * Presigned URLs are returned to the caller and must not be logged.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import { safeFormId, safeJobId } from './ds160TranslateJob.js'

const DEFAULT_BUCKET = 'jvisa-us'
const DEFAULT_REGION = 'eu-north-1'
const PDF_PREFIX = 'ds160/translations/'

function bucketName() {
  return process.env.S3_BUCKET?.trim() || process.env.S3_BUCKET_NAME?.trim() || DEFAULT_BUCKET
}

function regionName() {
  return (
    process.env.S3_REGION?.trim() ||
    process.env.AWS_S3_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    DEFAULT_REGION
  )
}

function credentials() {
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

let client
function s3() {
  const creds = credentials()
  if (!creds) {
    const err = new Error('S3 credentials are not configured')
    err.code = 'S3_DISABLED'
    throw err
  }
  if (!client) {
    client = new S3Client({
      region: regionName(),
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: creds,
    })
  }
  return client
}

function intakeKey(raw) {
  const key = String(raw || '').trim()
  if (!key || key.length > 920 || key.includes('..') || key.includes('\\')) return ''
  const slash = key.indexOf('/')
  if (slash < 1 || key.indexOf('/', slash + 1) !== -1) return ''
  const formId = safeFormId(key.slice(0, slash))
  const rest = key.slice(slash + 1)
  if (!formId || !rest || !/^[a-zA-Z0-9_.-]{1,200}$/.test(rest)) return ''
  return `${formId}/${rest}`
}

export function translationPdfObjectKey(formId, jobId) {
  const id = safeFormId(formId)
  const job = safeJobId(jobId)
  if (!id || !job) return ''
  return `${PDF_PREFIX}${id}/${job}.pdf`
}

function translationKey(raw) {
  const key = String(raw || '').trim()
  const match = key.match(/^ds160\/translations\/([a-zA-Z0-9_-]{1,120})\/([a-zA-Z0-9_-]{1,80})\.pdf$/)
  if (!match) return ''
  return translationPdfObjectKey(match[1], match[2])
}

export async function presignIntakeDocument(key, { expiresIn = 3600 } = {}) {
  const safe = intakeKey(key)
  if (!safe) throw new Error('Invalid document key')
  const seconds = Math.max(3600, Number(expiresIn) || 3600)
  return getSignedUrl(
    s3(),
    new GetObjectCommand({ Bucket: bucketName(), Key: safe }),
    { expiresIn: seconds },
  )
}

export async function presignTranslationPdf(pdfKey, { expiresIn = 3600 } = {}) {
  const safe = translationKey(pdfKey)
  if (!safe) throw new Error('Invalid translation pdf key')
  const seconds = Math.min(Math.max(60, Number(expiresIn) || 3600), 3600)
  return getSignedUrl(
    s3(),
    new GetObjectCommand({ Bucket: bucketName(), Key: safe }),
    { expiresIn: seconds },
  )
}

export async function putTranslationPdf(formId, jobId, bytes) {
  const key = translationPdfObjectKey(formId, jobId)
  if (!key) throw new Error('Invalid translation pdf key')
  await s3().send(new PutObjectCommand({
    Bucket: bucketName(),
    Key: key,
    Body: bytes,
    ContentType: 'application/pdf',
  }))
  return key
}

export async function getTranslationPdf(pdfKey) {
  const safe = translationKey(pdfKey)
  if (!safe) return null
  const out = await s3().send(new GetObjectCommand({ Bucket: bucketName(), Key: safe }))
  if (!out.Body) return null
  const chunks = []
  for await (const chunk of out.Body) chunks.push(chunk)
  return Buffer.concat(chunks)
}
