import { calculateCompleteness } from '../src/lib/formCompleteness.js'
import { fillStatusOnSave, i94StatusFields, paymentStatusFields, signupStatusFields } from './applicantFillStatus.js'
import { deleteFormObject, formStoreReady, putFormObject } from './formObjectStore.js'
import { mondayIndexFields } from './mondayFormLink.js'
import { readStatusIndex, writeStatusIndex } from './formStatusIndex.js'
import { nextStoredName } from './applicantListName.js'
import { blobPathnameForPayload } from './formPathname.js'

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

function storedContact(spec) {
  const fields = {}
  const phoneCountryCode = String(spec?.phoneCountryCode || '').replace(/\D/g, '')
  const phoneNumber = String(spec?.phoneNumber || '').replace(/\D/g, '')
  const email = String(spec?.email || '').trim()
  if (phoneCountryCode) fields.phoneCountryCode = phoneCountryCode
  if (phoneNumber) fields.phoneNumber = phoneNumber
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = email
  return fields
}

function isConflict(err) {
  const status = Number(err?.status || err?.statusCode || 0)
  if (status === 409 || status === 412) return true
  if (String(err?.name || '') === 'BlobPreconditionFailedError') return true
  if (String(err?.name || '') === 'PreconditionFailed') return true
  return /already exists|precondition failed/i.test(String(err?.message || ''))
}

/**
 * Form store. mondayItemId is claimed with a create-if-absent object so
 * overlapping webhook deliveries cannot create two forms for one item.
 */
export function blobFormStore() {
  return {
    async getByMondayItemId(itemId) {
      if (!formStoreReady()) return null
      const found = findMondayRow(await readStatusIndex(), itemId)
      return found ? rowToForm(found.pathname, found.row, true) : null
    },

    async createForm(spec) {
      if (!formStoreReady()) {
        const err = new Error('Form store is not configured')
        err.code = 'NOT_CONFIGURED'
        throw err
      }
      const itemId = String(spec?.mondayItemId || '').trim()
      if (!/^\d+$/.test(itemId)) {
        const err = new Error('Invalid monday item id')
        err.code = 'PERMANENT'
        throw err
      }

      const existing = findMondayRow(await readStatusIndex(), itemId)
      if (existing) return rowToForm(existing.pathname, existing.row, true)

      const claimPath = `forms-meta/monday-items/${itemId}.json`
      try {
        await putFormObject(claimPath, JSON.stringify({ mondayItemId: itemId }), { allowOverwrite: false })
      } catch (err) {
        if (!isConflict(err)) throw err
        const winner = findMondayRow(await readStatusIndex(), itemId)
        if (winner) return rowToForm(winner.pathname, winner.row, true)
        const busy = new Error('monday item claim is in progress')
        busy.code = 'ALREADY_EXISTS'
        throw busy
      }

      const formId = crypto.randomUUID()
      const pathname = blobPathnameForPayload({
        formId,
        data: {
          formUUID: formId,
          firstName: spec.firstName,
          lastName: spec.lastName || (spec.firstName ? '' : spec.name),
        },
      })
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
        ...storedContact(spec),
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
        await putFormObject(pathname, JSON.stringify(payload), { allowOverwrite: true })
        const latest = await readStatusIndex()
        const winner = findMondayRow(latest, itemId)
        if (winner && winner.pathname !== pathname) {
          await deleteFormObject(pathname).catch(() => {})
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
          ...i94StatusFields({}),
          ...paymentStatusFields({}),
          parentId: data.parentId,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdSource: 'monday',
          createdByUserId: null,
          performingAgentUserId: null,
          performingAgentSource: null,
          performingAgentAssignedAt: null,
          assignmentFailureReason: null,
          ...nextStoredName({}, data, spec.name),
        }
        await writeStatusIndex(latest)
      } catch (err) {
        await deleteFormObject(pathname).catch(() => {})
        await deleteFormObject(claimPath).catch(() => {})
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
