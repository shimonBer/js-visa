import process from 'node:process'
import { del, put } from '@vercel/blob'
import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { fillStatusOnSave, signupStatusFields } from './applicantFillStatus.js'
import { mondayIndexFields } from './mondayFormLink.js'
import { readStatusIndex, writeStatusIndex } from './formStatusIndex.js'

const FORM_PREFIX = 'forms/'

function slugSegment(str) {
  let s = String(str ?? '').trim()
  if (!s) return 'unnamed'
  s = s.replace(/\s+/g, '_')
  s = s.replace(/[/\\?*:|"<>]/g, '')
  s = s.replace(/[^\w\u0590-\u05FF.-]/g, '_')
  return s.replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 80) || 'unnamed'
}

function findMondayRow(index, itemId) {
  const id = String(itemId || '').trim()
  if (!id) return null
  for (const [pathname, row] of Object.entries(index || {})) {
    if (String(row?.mondayItemId || '').trim() === id) return { pathname, row }
  }
  return null
}

function rowToForm(pathname, row, alreadyExisted) {
  return {
    formId: String(row?.formId || '').trim(),
    pathname,
    familyShell: row?.familyShell === true,
    mondayItemId: String(row?.mondayItemId || '').trim(),
    parentFormId: String(row?.parentId || '').trim(),
    alreadyExisted: Boolean(alreadyExisted),
  }
}

function isConflict(err) {
  const status = Number(err?.status || err?.statusCode || 0)
  if (status === 409 || status === 412) return true
  if (String(err?.name || '') === 'BlobPreconditionFailedError') return true
  return /already exists|precondition failed/i.test(String(err?.message || ''))
}

/**
 * Blob-backed form store. mondayItemId is claimed with a private blob so
 * overlapping webhook deliveries cannot create two forms for one item.
 */
export function blobFormStore() {
  const token = () => process.env.BLOB_READ_WRITE_TOKEN

  return {
    async getByMondayItemId(itemId) {
      const accessToken = token()
      if (!accessToken) return null
      const found = findMondayRow(await readStatusIndex(accessToken), itemId)
      return found ? rowToForm(found.pathname, found.row, true) : null
    },

    async createForm(spec) {
      const accessToken = token()
      if (!accessToken) {
        const err = new Error('Blob not configured')
        err.code = 'NOT_CONFIGURED'
        throw err
      }
      const itemId = String(spec?.mondayItemId || '').trim()
      if (!/^\d+$/.test(itemId)) {
        const err = new Error('Invalid monday item id')
        err.code = 'PERMANENT'
        throw err
      }

      const existing = findMondayRow(await readStatusIndex(accessToken), itemId)
      if (existing) return rowToForm(existing.pathname, existing.row, true)

      const claimPath = `forms-meta/monday-items/${itemId}.json`
      try {
        await put(claimPath, JSON.stringify({ mondayItemId: itemId }), {
          access: 'private',
          token: accessToken,
          contentType: 'application/json',
          allowOverwrite: false,
        })
      } catch (err) {
        if (!isConflict(err)) throw err
        const winner = findMondayRow(await readStatusIndex(accessToken), itemId)
        if (winner) return rowToForm(winner.pathname, winner.row, true)
        const busy = new Error('monday item claim is in progress')
        busy.code = 'ALREADY_EXISTS'
        throw busy
      }

      const formId = crypto.randomUUID()
      const pathname = `${FORM_PREFIX}${slugSegment(spec.name)}_${formId}.json`
      const nowIso = new Date().toISOString()
      const data = {
        parentId: String(spec.parentFormId || '').trim().slice(0, 80),
        firstName: String(spec.firstName || ''),
        lastName: String(spec.lastName || ''),
        formUUID: formId,
        formStartedDate: nowIso.slice(0, 10),
        familyShell: spec.familyShell === true,
        mondayItemId: itemId,
        mondayItemUrl: String(spec.mondayItemUrl || ''),
        mondayParentItemId: String(spec.mondayParentItemId || ''),
        mondayParentItemUrl: String(spec.mondayParentItemUrl || ''),
        mondayBoardId: String(spec.mondayBoardId || ''),
        mondaySubitemBoardId: String(spec.mondaySubitemBoardId || ''),
      }
      const completeness = calculateCompleteness(data)
      const payload = {
        event: 'draft',
        formId,
        clientTimestamp: nowIso,
        schema: 'ds160_israel_form_v1',
        data,
        fileMeta: {},
        s3Documents: [],
        completeness,
        createdAt: nowIso,
        updatedAt: nowIso,
      }

      try {
        await put(pathname, JSON.stringify(payload), {
          access: 'private',
          token: accessToken,
          contentType: 'application/json',
          allowOverwrite: true,
        })
        const latest = await readStatusIndex(accessToken)
        const winner = findMondayRow(latest, itemId)
        if (winner && winner.pathname !== pathname) {
          await del(pathname, { token: accessToken }).catch(() => {})
          return rowToForm(winner.pathname, winner.row, true)
        }
        const kept = fillStatusOnSave({})
        latest[pathname] = {
          formId,
          isComplete: completeness.isComplete,
          missingCount: completeness.missingFields.length,
          guestToken: null,
          completedAt: null,
          mondayItemId: itemId,
          mondaySentAt: nowIso,
          ...mondayIndexFields(data),
          ds160FilledAt: null,
          fillStatus: kept.fillStatus,
          fillStatusAt: nowIso,
          fillDetail: kept.fillDetail,
          ...signupStatusFields({}),
          parentId: data.parentId,
          createdAt: nowIso,
          updatedAt: nowIso,
        }
        await writeStatusIndex(accessToken, latest)
      } catch (err) {
        await del(pathname, { token: accessToken }).catch(() => {})
        await del(claimPath, { token: accessToken }).catch(() => {})
        throw err
      }

      return {
        formId,
        pathname,
        familyShell: data.familyShell,
        mondayItemId: itemId,
        parentFormId: data.parentId,
        alreadyExisted: false,
      }
    },
  }
}
