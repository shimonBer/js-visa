import { resolveShownFillStatus } from '../../lib/applicantFillStatus.js'
import { fetchFormBlobPayload, saveFormBlobPayload, setApplicantStatus } from './formBlob.js'
import { startGrokBotFill } from './grokBotFill.js'
import { startDs160Translation } from './ds160TranslateClient.js'
import { translateFormToEnglish } from './translateForm.js'
import { buildTranslationFingerprint, normalizeStoredTranslation, saveTranslationCache, translationMatchesForm } from './translationCache.js'
import { uploadTranslationPdf } from './translationPdf.js'

const ALREADY_HANDLED = new Set([
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
  'finished_success',
  'sent_to_monday',
  'finished_failure',
])

/**
 * Members that are filled and have not been sent to autofill yet.
 * @param {object[]} members
 */
export function groupAutofillTargets(members) {
  return (members || []).filter((member) => {
    if (member?.familyShell) return false
    if (member?.isComplete !== true || !member?.pathname) return false
    const status = resolveShownFillStatus(member)
    return !ALREADY_HANDLED.has(status)
  })
}

function mergeS3Documents(prev, next) {
  const map = new Map()
  for (const doc of [...(Array.isArray(prev) ? prev : []), ...(Array.isArray(next) ? next : [])]) {
    const field = doc && typeof doc.field === 'string' ? doc.field : ''
    const key = doc && typeof doc.key === 'string' ? doc.key : ''
    if (field && key) map.set(field, { field, key, ...(doc.bucket ? { bucket: doc.bucket } : {}) })
  }
  return [...map.values()]
}

/**
 * Translate one saved form (or reuse a matching cached translation).
 * Returns the translated text and saves it to the blob — does NOT start DS-160 autofill.
 * Use `submitFormToAutofill` as the separate second step.
 *
 * @param {{ pathname: string, formId?: string }} form
 * @param {object} [overrides]
 * @returns {{ queued?: true, jobId?: string, formId: string }
 *         | { translated: string, pathname: string, formKey: string }}
 */
export async function translateFormOnly(form, overrides = {}) {
  const deps = {
    fetchFormBlobPayload,
    saveFormBlobPayload,
    startDs160Translation,
    translateFormToEnglish,
    uploadTranslationPdf,
    saveTranslationCache,
    ...overrides,
  }
  const pathname = String(form?.pathname || '').trim()
  if (!pathname) throw new Error('חסר מזהה טופס')

  const loaded = await deps.fetchFormBlobPayload(pathname)
  const payload = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : {}
  let data = payload.data && typeof payload.data === 'object' ? payload.data : null
  if (!data) throw new Error('לא נמצאו נתוני הטופס')

  const s3Documents = Array.isArray(payload.s3Documents) ? payload.s3Documents : []
  const formKey = String(data.formUUID || form.formId || '').trim()
  if (!formKey) throw new Error('חסר מזהה טופס')

  const fingerprint = buildTranslationFingerprint(data, s3Documents, {})
  const stored = normalizeStoredTranslation(payload.translation)
  const matched = translationMatchesForm(payload.translation, data, s3Documents, {})
  let translated = matched?.translated || ''
  let attachmentLabels = matched?.attachmentLabels || []
  let nextDocs = s3Documents

  if (!translated) {
    const started = await deps.startDs160Translation({
      formId: formKey,
      pathname,
      force: Boolean(stored),
    })
    if (started?.mode !== 'openai') {
      return { queued: true, jobId: started?.jobId || '', formId: formKey }
    }
    const result = await deps.translateFormToEnglish(data, { s3Documents })
    translated = String(result?.translated || '').trim()
    if (!translated) throw new Error('התרגום חזר ריק')
    attachmentLabels = Array.isArray(result.attachmentLabels) ? result.attachmentLabels : []
    if (result?.resolvedPostalCodes?.addressZip || result?.resolvedPostalCodes?.mailingZip) {
      data = {
        ...data,
        ...(result.resolvedPostalCodes.addressZip ? { addressZip: result.resolvedPostalCodes.addressZip } : {}),
        ...(result.resolvedPostalCodes.mailingZip ? { mailingZip: result.resolvedPostalCodes.mailingZip } : {}),
      }
    }
    const pdfBase64 = String(result?.pdfBase64 || '').trim()
    if (pdfBase64) {
      try {
        const pdfDoc = await deps.uploadTranslationPdf(formKey, pdfBase64)
        if (pdfDoc) nextDocs = mergeS3Documents(s3Documents, [pdfDoc])
      } catch (e) {
        console.warn('[group autofill] translation pdf upload failed', e)
      }
    }
    const record = { fingerprint, translated, attachmentLabels, savedAt: new Date().toISOString() }
    try {
      await deps.saveFormBlobPayload({ ...payload, data, s3Documents: nextDocs, translation: record }, pathname)
    } catch (e) {
      console.warn('[group autofill] translation save failed', e)
    }
    try {
      await deps.saveTranslationCache(formKey, { fingerprint, translated, attachmentLabels, pdfBase64 })
    } catch (e) {
      console.warn('[group autofill] translation cache failed', e)
    }
  }

  return { translated, pathname, formKey }
}

/**
 * Submit a previously-translated form to DS-160 autofill.
 * Must be called after `translateFormOnly` completes and translation has been reviewed.
 *
 * @param {{ pathname: string, formId?: string }} form
 * @param {object} [overrides]
 */
export async function submitFormToAutofill(form, overrides = {}) {
  const deps = {
    fetchFormBlobPayload,
    setApplicantStatus,
    startGrokBotFill,
    ...overrides,
  }
  const pathname = String(form?.pathname || '').trim()
  if (!pathname) throw new Error('חסר מזהה טופס')

  const loaded = await deps.fetchFormBlobPayload(pathname)
  const payload = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : {}
  const data = payload.data && typeof payload.data === 'object' ? payload.data : null
  if (!data) throw new Error('לא נמצאו נתוני הטופס')

  const formKey = String(data.formUUID || form.formId || '').trim()
  if (!formKey) throw new Error('חסר מזהה טופס')

  const s3Documents = Array.isArray(payload.s3Documents) ? payload.s3Documents : []
  const matched = translationMatchesForm(payload.translation, data, s3Documents, {})
  const translated = String(matched?.translated || '').trim()
  if (!translated) throw new Error('הטופס השתנה מאז התרגום. יש לתרגם מחדש לפני המילוי.')

  const started = await deps.startGrokBotFill({
    formId: formKey,
    reviewText: translated,
    firstName: data.firstNameEnglish || data.firstName,
    lastName: data.lastNameEnglish || data.lastName,
  })
  if (!started?.started) throw new Error(started?.error || 'המילוי לא התחיל')

  const saved = await deps.setApplicantStatus(formKey, 'submitted_for_autofill', { restart: true })
  return {
    pathname,
    formKey,
    fillStatus: saved?.fillStatus || 'submitted_for_autofill',
    fillStatusAt: saved?.fillStatusAt || new Date().toISOString(),
  }
}

/**
 * @deprecated Use translateFormOnly() followed by submitFormToAutofill() after reviewing the
 * translation. Kept for backward compatibility — translates and immediately submits in-memory
 * without a portal review step.
 */
export async function translateAndSubmitForm(form, overrides = {}) {
  const deps = {
    fetchFormBlobPayload,
    saveFormBlobPayload,
    setApplicantStatus,
    startGrokBotFill,
    startDs160Translation,
    translateFormToEnglish,
    uploadTranslationPdf,
    saveTranslationCache,
    ...overrides,
  }
  // Run translation step (uses shared deps so mocks propagate correctly in tests).
  const translationResult = await translateFormOnly(form, deps)
  if (translationResult?.queued) return translationResult

  // Submit using the in-memory translated text, without re-reading from blob.
  const { translated, formKey, pathname } = translationResult

  // Re-read data for firstName/lastName only.
  const loaded = await deps.fetchFormBlobPayload(pathname)
  const payload = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : {}
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {}

  const started = await deps.startGrokBotFill({
    formId: formKey,
    reviewText: translated,
    firstName: data.firstNameEnglish || data.firstName,
    lastName: data.lastNameEnglish || data.lastName,
  })
  if (!started?.started) throw new Error(started?.error || 'המילוי לא התחיל')

  const saved = await deps.setApplicantStatus(formKey, 'submitted_for_autofill', { restart: true })
  return {
    pathname,
    formKey,
    fillStatus: saved?.fillStatus || 'submitted_for_autofill',
    fillStatusAt: saved?.fillStatusAt || new Date().toISOString(),
  }
}
