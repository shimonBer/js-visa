import { lookupItemByColumn, requireMondayEnv, sendPdfToMonday } from '../api/monday.js'
import { loadFormById, saveFormPayload } from './formStatusIndex.js'
import { GROK_PAYLOAD_FILE } from './grokBotFill.js'
import { mondayContactForMember } from './mondayTarget.js'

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
 * Attach one CEAC PDF to the existing Monday card, the same way the translation PDF is attached.
 * Does not create a card when phone and email miss.
 * @param {{ formId: string, fileName: string, objectKey?: string, pdf: Buffer, readFormUpload: Function }} input
 */
export async function uploadGrokPdfToMonday({ formId, fileName, objectKey, pdf, readFormUpload }) {
  const key = String(objectKey || `${formId}/${fileName}`)
  let storedReview = ''
  try {
    const loaded = await readFormUpload({ formId, fileName: GROK_PAYLOAD_FILE })
    if (loaded.ok) storedReview = JSON.parse(loaded.body.toString('utf8'))?.reviewText || ''
  } catch {
    storedReview = ''
  }

  const form = await loadFormById(formId)
  const parentId = String(form?.payload?.data?.parentId || '').trim()
  const parent = parentId ? await loadFormById(parentId) : null
  const routed = mondayContactForMember(form?.payload?.data, parent?.payload?.data)
  const fromReview = parentId ? { phone: '', email: '', applicantName: '' } : contactFromReview(storedReview)
  const fromForm = contactFromFormData(form?.payload?.data)
  const phone = routed.phone || fromReview.phone
  const email = routed.email || fromReview.email
  const applicantName = fromForm.applicantName || fromReview.applicantName
  if (routed.uploadedKeys.includes(key)) return { uploaded: false, reason: 'already-uploaded' }
  if (routed.leaderMissing) return { uploaded: false, reason: 'not-found' }

  let mondayEnv
  try {
    mondayEnv = requireMondayEnv()
  } catch {
    return { uploaded: false, reason: 'monday-not-configured' }
  }

  let itemId = routed.mondayItemId
  if (!itemId && mondayEnv.phoneColumnId && phone.length >= 7) {
    const hit = await lookupItemByColumn({
      apiToken: mondayEnv.apiToken,
      boardId: mondayEnv.boardId,
      columnId: mondayEnv.phoneColumnId,
      value: phone,
    })
    if (hit) itemId = hit.id
  }
  if (!itemId && mondayEnv.emailColumnId && email) {
    const hit = await lookupItemByColumn({
      apiToken: mondayEnv.apiToken,
      boardId: mondayEnv.boardId,
      columnId: mondayEnv.emailColumnId,
      value: email,
    })
    if (hit) itemId = hit.id
  }
  if (!itemId) return { uploaded: false, reason: 'not-found' }

  const result = await sendPdfToMonday({
    ...mondayEnv,
    applicantName: applicantName || 'DS-160',
    pdfBase64: pdf.toString('base64'),
    mondayItemId: itemId,
    fileName,
    updateBody: submittedPdfUpdateBody(fileName),
  })

  if (form?.pathname && form.payload && typeof form.payload === 'object') {
    const data = form.payload.data && typeof form.payload.data === 'object' ? form.payload.data : {}
    const keys = new Set(routed.uploadedKeys)
    keys.add(key)
    form.payload.data = {
      ...data,
      mondayItemId: result.itemId,
      mondayDs160PdfKeys: [...keys].join('\n'),
    }
    try {
      await saveFormPayload(form.pathname, form.payload)
    } catch (err) {
      console.warn('[grok monday] could not remember uploaded pdf', err?.message || err)
    }
  }
  if (routed.routedToLeader && parent?.pathname && parent.payload && typeof parent.payload === 'object') {
    const data = parent.payload.data && typeof parent.payload.data === 'object' ? parent.payload.data : {}
    parent.payload.data = { ...data, mondayItemId: result.itemId }
    try {
      await saveFormPayload(parent.pathname, parent.payload)
    } catch (err) {
      console.warn('[grok monday] could not remember leader card', err?.message || err)
    }
  }
  return { uploaded: true, itemId: result.itemId }
}
