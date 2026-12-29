/**
 * One-time idempotent copy from S3/Blob into the shadow tables.
 * Safe to run again: existing hashes and keys are left in place.
 */
import { getFormObject, listFormObjects } from './formObjectStore.js'
import { applicationRecordFromSave, shadowFormSave } from './shadowWrite.js'
import { rebuildListProjectionFromStore } from './listProjection.js'
import { safeShadowMessage } from './shadowDb.js'

async function streamToUtf8(stream) {
  const buf = await new Response(stream).arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

export async function backfillShadowFromStore() {
  const startedAt = new Date().toISOString()
  let scanned = 0
  let written = 0
  let failed = 0
  let cursor
  let hasMore = true
  while (hasMore) {
    const page = await listFormObjects({ prefix: 'forms/', cursor, limit: 1000 })
    for (const blob of page.blobs || []) {
      scanned += 1
      try {
        const result = await getFormObject(blob.pathname)
        if (!result || result.statusCode !== 200 || !result.stream) {
          failed += 1
          continue
        }
        const text = await streamToUtf8(result.stream)
        if (!applicationRecordFromSave(blob.pathname, text)) continue
        await shadowFormSave(blob.pathname, text)
        written += 1
      } catch (err) {
        failed += 1
        console.warn('[jvisa-backfill] form failed', { pathname: blob.pathname, message: safeShadowMessage(err) })
      }
    }
    hasMore = Boolean(page.hasMore)
    cursor = page.cursor
  }
  const listProjection = await rebuildListProjectionFromStore()
  return {
    ok: true,
    startedAt,
    finishedAt: new Date().toISOString(),
    scanned,
    written,
    failed,
    listProjection,
  }
}
