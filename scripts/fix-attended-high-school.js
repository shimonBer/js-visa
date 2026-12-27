/**
 * One-time production repair for old forms.
 * Sets attendedHighSchool to "yes" where hasEducation is "yes" and the legacy answer is "no".
 * Runs only on a production build. Never fails the build.
 */
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { get, list, put } from '@vercel/blob'

import { syncAttendedHighSchool } from '../lib/syncAttendedHighSchool.js'

const TATYANA = '255b603c-d9b9-4f3c-8e2c-28d043245a0f'
const HAREL = '56114a27-269c-4ce8-92d6-307d1bde5ce2'
const REPAIR_BUDGET_MS = 4 * 60 * 1000

function log(message) {
  console.log(`[edu-flag-fix] ${message}`)
}

function formStoreMode() {
  return process.env.FORM_STORE?.trim().toLowerCase() === 's3' ? 's3' : 'blob'
}

function payloadFormId(payload) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {}
  return String(data.formUUID || payload?.formId || '').trim()
}

function namedLabel(key, payload) {
  const id = payloadFormId(payload)
  if (key.includes(TATYANA) || id === TATYANA) return 'tatyana'
  if (key.includes(HAREL) || id === HAREL) return 'harel'
  return ''
}

function educationSummary(payload) {
  return JSON.stringify({
    attendedHighSchool: payload?.data?.attendedHighSchool ?? null,
    hasEducation: payload?.data?.hasEducation ?? null,
  })
}

function s3Client() {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  if (!accessKeyId || !secretAccessKey) return null
  const region =
    process.env.S3_REGION?.trim() ||
    process.env.AWS_S3_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    'eu-north-1'
  return new S3Client({
    region,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId,
      secretAccessKey,
      ...(process.env.AWS_SESSION_TOKEN?.trim() ? { sessionToken: process.env.AWS_SESSION_TOKEN.trim() } : {}),
    },
  })
}

function s3Bucket() {
  return process.env.S3_BUCKET?.trim() || process.env.S3_BUCKET_NAME?.trim() || 'jvisa-us'
}

async function listS3FormKeys(client) {
  const keys = []
  let token
  do {
    const out = await client.send(new ListObjectsV2Command({
      Bucket: s3Bucket(),
      Prefix: 'forms/',
      ContinuationToken: token,
    }))
    for (const obj of out.Contents || []) {
      if (obj.Key && obj.Key.endsWith('.json')) keys.push(obj.Key)
    }
    token = out.IsTruncated ? out.NextContinuationToken : undefined
  } while (token)
  return keys
}

async function readS3Form(client, key) {
  const got = await client.send(new GetObjectCommand({ Bucket: s3Bucket(), Key: key }))
  const raw = Buffer.from(await got.Body.transformToByteArray()).toString('utf8')
  return { raw, etag: got.ETag || '' }
}

async function writeS3Form(client, key, body, etag) {
  await client.send(new PutObjectCommand({
    Bucket: s3Bucket(),
    Key: key,
    Body: body,
    ContentType: 'application/json',
    ...(etag ? { IfMatch: etag } : {}),
  }))
}

async function listBlobFormKeys() {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (!token) return []
  const keys = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await list({
      prefix: 'forms/',
      token,
      cursor,
      limit: 1000,
    })
    for (const blob of page.blobs || []) {
      if (blob.pathname && blob.pathname.endsWith('.json')) keys.push(blob.pathname)
    }
    hasMore = Boolean(page.hasMore)
    cursor = page.cursor
  }
  return keys
}

async function readBlobForm(key) {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  const got = await get(key, { access: 'private', token })
  if (!got || got.statusCode !== 200 || !got.stream) return null
  const raw = Buffer.from(await new Response(got.stream).arrayBuffer()).toString('utf8')
  return { raw, etag: '' }
}

async function writeBlobForm(key, body) {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  await put(key, body, {
    access: 'private',
    token,
    contentType: 'application/json',
    allowOverwrite: true,
  })
}

function isPrecondition(err) {
  const status = err?.$metadata?.httpStatusCode || err?.statusCode
  const name = String(err?.name || '')
  return status === 412 || name === 'PreconditionFailed'
}

async function repairForms({ keys, readForm, writeForm, deadline, named }) {
  let scanned = 0
  let updated = 0
  let fields = 0
  let skipped = 0

  for (const key of keys) {
    if (Date.now() > deadline) {
      log('repair budget exhausted; remaining forms stay unchanged')
      break
    }
    try {
      const got = await readForm(key)
      if (!got) continue
      let payload
      try {
        payload = JSON.parse(got.raw)
      } catch {
        continue
      }
      scanned += 1
      const before = educationSummary(payload)
      const changed = syncAttendedHighSchool(payload)
      const label = namedLabel(key, payload)
      if (changed > 0) {
        try {
          await writeForm(key, JSON.stringify(payload), got.etag)
          updated += 1
          fields += changed
        } catch (err) {
          if (isPrecondition(err)) {
            skipped += 1
            log(`skipped concurrent save for ${key}`)
          } else {
            throw err
          }
        }
      }
      if (label) {
        const after = payload?.data || {}
        named[label] = `before ${before}; after attendedHighSchool=${after.attendedHighSchool ?? null} hasEducation=${after.hasEducation ?? null}; changed=${changed}`
      }
    } catch (err) {
      skipped += 1
      log(`skipped ${key}: ${err?.name || 'Error'} ${String(err?.message || '').slice(0, 180)}`)
    }
  }

  return { scanned, updated, fields, skipped }
}

async function main() {
  if (process.env.VERCEL_ENV !== 'production') {
    log(`skipped outside production (${process.env.VERCEL_ENV || 'local'})`)
    return
  }

  const deadline = Date.now() + REPAIR_BUDGET_MS
  const named = { tatyana: 'not found', harel: 'not found' }
  const totals = { scanned: 0, updated: 0, fields: 0, skipped: 0 }
  const mode = formStoreMode()
  const client = s3Client()
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim()

  if (mode === 's3') {
    if (!client) {
      log('skipped: S3 credentials are not available in this build')
      return
    }
    const result = await repairForms({
      keys: await listS3FormKeys(client),
      readForm: (key) => readS3Form(client, key),
      writeForm: (key, body, etag) => writeS3Form(client, key, body, etag),
      deadline,
      named,
    })
    Object.assign(totals, result)
  } else {
    if (client) {
      const result = await repairForms({
        keys: await listS3FormKeys(client),
        readForm: (key) => readS3Form(client, key),
        writeForm: (key, body, etag) => writeS3Form(client, key, body, etag),
        deadline,
        named,
      })
      totals.scanned += result.scanned
      totals.updated += result.updated
      totals.fields += result.fields
      totals.skipped += result.skipped
    }
    if (!blobToken) {
      if (!client) {
        log('skipped: S3 credentials are not available in this build')
        return
      }
    } else {
      const result = await repairForms({
        keys: await listBlobFormKeys(),
        readForm: (key) => readBlobForm(key),
        writeForm: (key, body) => writeBlobForm(key, body),
        deadline,
        named,
      })
      totals.scanned += result.scanned
      totals.updated += result.updated
      totals.fields += result.fields
      totals.skipped += result.skipped
    }
  }

  log(`scanned ${totals.scanned} forms, updated ${totals.updated} forms, changed ${totals.fields} answers, skipped ${totals.skipped}`)
  log(`tatyana ${named.tatyana}`)
  log(`harel ${named.harel}`)
}

const watchdog = setTimeout(() => {
  log('timed out; continuing the production build')
  process.exit(0)
}, REPAIR_BUDGET_MS + 15_000)
watchdog.unref?.()

main().catch((err) => {
  log(`failed: ${err?.name || 'Error'} ${String(err?.message || '').slice(0, 300)}`)
}).finally(() => {
  clearTimeout(watchdog)
  process.exit(0)
})
