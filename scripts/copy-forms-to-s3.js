/**
 * Copy form JSON from Vercel Blob into the S3 bucket.
 * Keys stay the same (`forms/…`, `forms-meta/…`). Staff logins are not copied.
 *
 * An S3 object is left in place when it is newer than or the same age as the Blob.
 * Run this before setting FORM_STORE=s3, and once more immediately after, so a save
 * that landed on S3 during the flip is not replaced by the older Blob body.
 *
 *   node scripts/copy-forms-to-s3.js --dry-run
 *   node scripts/copy-forms-to-s3.js
 */
import dotenv from 'dotenv'
import fs from 'node:fs'
import { headFormObjectOnS3, putFormObjectOnS3, shouldCopyFormObject } from '../lib/formObjectStore.js'

const BLOB_API = 'https://vercel.com/api/blob'

const PREFIXES = ['forms/', 'forms-meta/']

const injectedKeys = new Set(Object.keys(process.env))

function applyEnvFile(path, overrideLoaded) {
  if (!fs.existsSync(path)) return
  const parsed = dotenv.parse(fs.readFileSync(path))
  for (const [key, value] of Object.entries(parsed)) {
    if (injectedKeys.has(key)) continue
    if (!overrideLoaded && process.env[key] !== undefined) continue
    process.env[key] = value
  }
}

applyEnvFile('.env', false)
applyEnvFile('.env.local', true)

function requireEnv() {
  const missing = []
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) missing.push('BLOB_READ_WRITE_TOKEN')
  if (!process.env.AWS_ACCESS_KEY_ID?.trim()) missing.push('AWS_ACCESS_KEY_ID')
  if (!process.env.AWS_SECRET_ACCESS_KEY?.trim()) missing.push('AWS_SECRET_ACCESS_KEY')
  if (missing.length) {
    console.error(`Missing ${missing.join(', ')}`)
    process.exit(2)
  }
}

function blobToken() {
  return process.env.BLOB_READ_WRITE_TOKEN.trim()
}

async function blobApi(pathname) {
  const res = await fetch(`${BLOB_API}${pathname}`, {
    headers: {
      authorization: `Bearer ${blobToken()}`,
      'x-api-version': '12',
    },
  })
  const text = await res.text()
  if (!res.ok) {
    let message = text.slice(0, 200)
    try {
      message = JSON.parse(text)?.error?.message || message
    } catch {
      /* keep the raw body */
    }
    throw new Error(`Blob list failed (${res.status}): ${message}`)
  }
  return JSON.parse(text)
}

async function listBlobPrefix(prefix) {
  const out = []
  let cursor
  let hasMore = true
  while (hasMore) {
    const params = new URLSearchParams({ prefix, limit: '1000' })
    if (cursor) params.set('cursor', cursor)
    const page = await blobApi(`?${params.toString()}`)
    for (const blob of page.blobs || []) out.push(blob)
    hasMore = Boolean(page.hasMore)
    cursor = page.cursor
  }
  return out
}

async function readBlobBytes(blob) {
  const url = String(blob.url || '')
  if (!url) return null
  const res = await fetch(url, { headers: { authorization: `Bearer ${blobToken()}` } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Blob read failed (${res.status}) ${blob.pathname}`)
  return Buffer.from(await res.arrayBuffer())
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  requireEnv()
  const counts = { copied: 0, skipped: 0, missing: 0, failed: 0 }

  for (const prefix of PREFIXES) {
    const blobs = await listBlobPrefix(prefix)
    for (const blob of blobs) {
      const pathname = blob.pathname
      try {
        const head = await headFormObjectOnS3(pathname)
        const copy = shouldCopyFormObject({
          blobUploadedAt: blob.uploadedAt,
          s3LastModified: head?.lastModified ?? null,
        })
        if (!copy) {
          counts.skipped += 1
          console.log(`skip  ${pathname}`)
          continue
        }
        if (dryRun) {
          counts.copied += 1
          console.log(`copy  ${pathname}`)
          continue
        }
        const body = await readBlobBytes(blob)
        if (!body) {
          counts.missing += 1
          console.log(`miss  ${pathname}`)
          continue
        }
        await putFormObjectOnS3(pathname, body)
        counts.copied += 1
        console.log(`put   ${pathname}`)
      } catch (err) {
        counts.failed += 1
        console.error(`fail  ${pathname} ${err?.name || 'Error'}: ${err?.message || err}`)
      }
    }
  }

  console.log(JSON.stringify({ dryRun, ...counts }))
  if (counts.failed) process.exit(1)
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
