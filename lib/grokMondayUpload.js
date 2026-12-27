import { requireMondayEnv, sendPdfToMonday } from '../api/monday.js'
import { loadFormById, readStatusIndex, saveFormPayload, writeStatusIndex } from './formStatusIndex.js'
import { GROK_PAYLOAD_FILE } from './grokBotFill.js'
import { familyParentFormId, mondayPostLink } from './mondayTarget.js'

function lineValue(text, label) {
  const match = String(text || '').match(new RegExp(`^${label}:\\s*(.+)$`, 'im'))
  const value = match?.[1]?.trim() || ''
  if (!value || value === 'N/A' || /MISSING/i.test(value)) return ''
  return value
}

export function contactFromReview(reviewText) {
  const phone = lineValue(reviewText, 'Primary Phone Number').replace(/\D/g, '')
  const email = lineValue(reviewText, 'Email Address')
  const given = lineValue(reviewText, 'Given Name')
  const surname = lineValue(reviewText, 'Surname')
  return {
    phone,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
    applicantName: [given, surname].filter(Boolean).join(' '),
  }
}

export function contactFromFormData(data) {
  const record = data && typeof data === 'object' ? data : {}
  const phone = `${record.phoneCountryCode || ''}${record.phoneNumber || ''}`.replace(/\D/g, '')
  const email = String(record.email || '').trim()
  const applicantName = [record.firstNameEnglish || record.firstName, record.lastNameEnglish || record.lastName]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ')
  return {
    phone,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
    applicantName,
    mondayItemId: String(record.mondayItemId || '').trim(),
    uploadedKeys: String(record.mondayDs160PdfKeys || '').split('\n').map((key) => key.trim()).filter(Boolean),
  }
}

export function submittedPdfUpdateBody(fileName) {
  return /ds160-application\.pdf$/i.test(String(fileName || ''))
    ? '📄 DS-160 Print Application'
    : '📄 DS-160 Confirmation'
}

/**
 * Portal card that receives Monday files and comments for one form.
 * A family member uses the parent item. Does not search Monday.
 * @param {string} formId
 * @param {{ loadForm?: Function, readStatus?: Function }} [deps]
 */
export async function portalMondayLink(formId, deps = {}) {
  const loadForm = deps.loadForm || loadFormById
  const readStatus = deps.readStatus || readStatusIndex
  const form = await loadForm(formId)
  let index = null
  let statusRow = null
  if (form?.pathname) {
    index = await readStatus()
    statusRow = index && typeof index === 'object' ? index[form.pathname] : null
  }
  const formData = form?.payload?.data
  const parentFormId = familyParentFormId(formData, statusRow)
  let parentForm = null
  let parentStatusRow = null
  if (parentFormId) {
    parentForm = await loadForm(parentFormId)
    if (parentForm?.pathname) {
      if (!index) index = await readStatus()
      parentStatusRow = index && typeof index === 'object' ? index[parentForm.pathname] : null
    }
  }
  return {
    form,
    ...mondayPostLink({
      formData,
      statusRow,
      parentData: parentForm?.payload?.data,
      parentStatusRow,
    }),
  }
}

/**
 * Attach one CEAC PDF to the Monday card linked in the portal.
 * The pulse id in `mondayItemUrl` wins. A stored id is used only when that URL is absent.
 * A family member posts to the parent item. A form with no portal link is left unattached.
 * @param {{ formId: string, fileName: string, objectKey?: string, pdf: Buffer, readFormUpload: Function, loadForm?: Function, readStatus?: Function, savePayload?: Function, writeStatus?: Function, sendPdf?: Function, mondayEnv?: object }} input
 */
export async function uploadGrokPdfToMonday({
  formId,
  fileName,
  objectKey,
  pdf,
  readFormUpload,
  loadForm,
  readStatus,
  savePayload = saveFormPayload,
  writeStatus = writeStatusIndex,
  sendPdf = sendPdfToMonday,
  mondayEnv = null,
}) {
  const key = String(objectKey || `${formId}/${fileName}`)
  let storedReview = ''
  try {
    const loaded = await readFormUpload({ formId, fileName: GROK_PAYLOAD_FILE })
    if (loaded.ok) storedReview = JSON.parse(loaded.body.toString('utf8'))?.reviewText || ''
  } catch {
    storedReview = ''
  }

  const linked = await portalMondayLink(formId, { loadForm, readStatus })
  const form = linked.form
  const data = form?.payload?.data && typeof form.payload.data === 'object' ? form.payload.data : {}
  const fromForm = contactFromFormData(data)
  const applicantName = fromForm.applicantName || contactFromReview(storedReview).applicantName
  if (!linked.mondayItemId) return { uploaded: false, reason: 'not-found' }
  const replacing = fromForm.uploadedKeys.includes(key)

  let env = mondayEnv
  if (!env) {
    try {
      env = requireMondayEnv()
    } catch {
      return { uploaded: false, reason: 'monday-not-configured', itemId: linked.mondayItemId }
    }
  }

  const result = await sendPdf({
    ...env,
    applicantName: applicantName || 'DS-160',
    pdfBase64: pdf.toString('base64'),
    mondayItemId: linked.mondayItemId,
    fileName,
    updateBody: submittedPdfUpdateBody(fileName),
  })
  if (result?.success === false || result?.skipped === true) {
    return {
      uploaded: false,
      reason: result.code === 'MONDAY_ITEM_NOT_FOUND' ? 'not-found' : (result.code || 'skipped'),
      itemId: String(result.itemId || linked.mondayItemId || ''),
    }
  }

  const itemId = String(result?.itemId || linked.mondayItemId)
  const mondayItemUrl = linked.mondayItemUrl || String(result?.itemUrl || '').trim()
  const keys = new Set(fromForm.uploadedKeys)
  keys.add(key)
  const familyMember = Boolean(familyParentFormId(data, null))
  if (form?.pathname && form.payload && typeof form.payload === 'object') {
    form.payload.data = {
      ...data,
      ...(familyMember ? {} : {
        mondayItemId: itemId,
        ...(mondayItemUrl ? { mondayItemUrl } : {}),
      }),
      mondayDs160PdfKeys: [...keys].join('\n'),
    }
    try {
      await savePayload(form.pathname, form.payload)
    } catch (err) {
      console.warn('[grok monday] could not remember uploaded pdf', err?.message || err)
    }
  }
  if (form?.pathname) {
    try {
      const readIndex = readStatus || readStatusIndex
      const index = await readIndex()
      const prev = index && typeof index === 'object' ? (index[form.pathname] || {}) : {}
      const next = {
        ...(index && typeof index === 'object' ? index : {}),
        [form.pathname]: {
          ...prev,
          ...(familyMember ? {} : {
            mondayItemId: itemId,
            ...(mondayItemUrl ? { mondayItemUrl } : {}),
          }),
        },
      }
      await writeStatus(next)
    } catch (err) {
      console.warn('[grok monday] could not remember portal card', err?.message || err)
    }
  }
  return { uploaded: true, replaced: replacing, itemId }
}
