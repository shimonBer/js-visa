import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ErrorNotice from './ErrorNotice.jsx'
import PerformingAgentTag from './PerformingAgentTag.jsx'
import { useForm, useFieldArray, useWatch } from 'react-hook-form'
import { saveFormDraftToBrowser, loadFormDraftFromBrowser } from './lib/formStorage.js'
import { serializeFormValuesForJson } from './lib/serializeFormPayload.js'
import { deleteFormDocumentFromS3, firstFile, uploadFormDocumentsToS3 } from './lib/uploadFormDocuments.js'
import { buildFormId } from './lib/formId.js'
import { fetchFillStatus, fetchFormBlobPayload, listFormBlobsFromApi, resetApplicantSteps, saveFormBlobPayload, setApplicantStatus } from './lib/formBlob.js'
import { effectiveDs160FilledAt } from '../lib/applicantFillStatus.js'
import { calculateCompleteness, dateSanityFields, institutionStreetMissing, isCompanyTripPayer } from './lib/formCompleteness.js'
import { detectLogicalWarnings, logicalWarningsConfirmed } from '../lib/ds160LogicalWarnings.js'
import { missingFieldsInReviewText } from '../lib/ds160ReviewGate.js'
import { isMissingPostalCode } from '../lib/postalCode.js'
import {
  hasUnsubmittedExecution,
  questionnaireEditAction,
  saveStatusLabel,
  snapshotChangeKind,
} from '../lib/saveSubmitStatus.js'
import {
  cityTooLongMessage,
  collectOverlongFieldPaths,
  fieldAtPathTooLong,
  fieldTooLongMessage,
  isCityFieldName,
} from '../lib/ds160CityLength.js'
import { formatMoneyDisplay, moneyCaretIndex, stripMoneySeparators } from '../lib/moneyDisplay.js'
import { extractPassportFieldsFromFile } from './lib/passportOcr.js'
import { extractForeignPassportNumber } from './lib/foreignPassportOcr.js'
import { extractSocialSecurityNumberFromFile } from './lib/socialSecurityOcr.js'
import { extractUsLicenseFieldsFromFile } from './lib/usLicenseOcr.js'
import { extractUsVisaDatesFromFile } from './lib/usVisaOcr.js'
import { fetchI94TravelHistory } from './lib/i94Lookup.js'
import AddressLookupHint from './AddressLookupHint.jsx'
import { usePortalAddressLookups } from './lib/usePortalAddressLookups.jsx'
import { translateFormToEnglish } from './lib/translateForm.js'
import {
  fetchDs160TranslateMode,
  fetchDs160TranslationStatus,
  retryDs160MondayUpload,
  startDs160Translation,
  translationJobIsRunning,
  reviewDialogVisible,
  translationJobNeedsPoll,
  translationReviewShouldOpen,
  translatorRewritesIntake,
} from './lib/ds160TranslateClient.js'
import TranslateJobPanel from './TranslateJobPanel.jsx'
import {
  buildTranslationFingerprint,
  cleanSignaturesForFiles,
  clearTranslationCache,
  loadTranslationCache,
  normalizeStoredTranslation,
  saveTranslationCache,
  translationMatchesForm,
} from './lib/translationCache.js'
import { restoreS3DocumentsIntoForm } from './lib/restoreFormDocumentsFromS3.js'
import {
  extractedFieldClears,
  ocrKeyForDocumentField,
  s3KeyForDocumentField,
  withoutS3DocumentField,
} from './lib/uploadedDocuments.js'
import {
  DS160_APPLICATION_FIELD,
  DS160_APPLICATION_FILE,
  DS160_CONFIRMATION_FIELD,
  DS160_CONFIRMATION_FILE,
  downloadS3FormDocument,
  ds160SubmittedPdfFileName,
  fetchS3FormDocumentBase64,
  probeDs160SubmittedPdfs,
  submittedPdfsFromDocuments,
} from './lib/ds160SubmittedPdfs.js'
import { sendPdfToMonday, searchMondayItem } from './lib/monday.js'
import { mondayContactForMember } from '../lib/mondayTarget.js'
import CopyFromFormButton, { GuestModeContext, SectionCopyHeader } from './CopyFromFormButton.jsx'
import DocumentVerificationPanel from './DocumentVerificationPanel.jsx'
import ReturningClientCard from './ReturningClientCard.jsx'
import SubmitActionBar from './SubmitActionBar.jsx'
import ClientJourney from './ClientJourney.jsx'
import { MissingFieldsList } from './MissingFieldsPanel.jsx'
import { compareOcrPasses, runTwoPassOcr } from './lib/ocrReview.js'
import {
  applyMissingFieldJump,
  applyMissingFieldsPlan,
  clearMissingFieldMarks,
  planMissingFieldJump,
  missingFieldsButtonLabel,
  planMissingFieldsToggle,
  readinessClickPlan,
  scrollElementIntoView,
} from './lib/missingFieldJump.js'
import {
  changedFieldPaths,
  comparableSnapshot,
  deriveSubmissions,
  officialSubmissions,
  markLatestOfficialDs160,
  officialDs160Complete,
  primarySubmitLabel,
  readinessCopy,
  recordSubmission,
} from './lib/submissionRounds.js'
import {
  firstPendingDocumentKey,
  mismatchNotice,
  pendingDocumentCount,
  presentReviewRows,
} from './lib/documentVerification.js'
import { applicantFilePrefix } from './lib/translatedFileName.js'
import { fetchGrokI94Result, startGrokBotFill, startGrokI94Fill, startVisaAccount, startVisaPayment, storeGrokI94Result } from './lib/grokBotFill.js'
import FlowPipeline from './FlowPipeline.jsx'
import { stageProgressLabel } from './lib/flowStages.js'
import { useFlowConfig } from './lib/useFlowConfig.js'
import { isStageAuto, isStageEnabled, isStageRetryable } from '../lib/flowConfig.js'
import { MondayText } from './MondayLogo.jsx'
import { splitUsStayAddress } from '../lib/usStayAddress.js'
import {
  fetchTranslationPdfBase64,
  uploadTranslationPdf,
} from './lib/translationPdf.js'

const PASSPORT_OCR_FIELDS = [
  { key: 'firstName', label: 'Given names', he: 'שם פרטי', required: true },
  { key: 'lastName', label: 'Surname', he: 'שם משפחה', required: true },
  { key: 'birthDate', label: 'Date of birth', he: 'תאריך לידה', required: true, format: 'date' },
  { key: 'birthCountry', label: 'Country of birth', he: 'מדינת לידה', required: true },
  { key: 'passportNumber', label: 'Passport number', he: 'מספר דרכון', required: true, format: 'passport' },
  { key: 'issuingCountry', label: 'Nationality', he: 'אזרחות', required: true },
  { key: 'sex', label: 'Sex', he: 'מין', required: true, format: 'sex' },
  { key: 'nationalId', label: 'Israeli ID', he: 'מספר זהות', format: 'nationalId' },
  { key: 'passportIssueDate', label: 'Passport issue date', he: 'תאריך הנפקה', required: true, format: 'date' },
  { key: 'passportExpirationDate', label: 'Passport expiration date', he: 'תאריך תפוגה', required: true, format: 'date', after: 'passportIssueDate' },
  { key: 'issuanceCity', label: 'Issuance city', he: 'עיר הנפקה' },
  { key: 'issuanceCountry', label: 'Issuance country', he: 'מדינת הנפקה' },
]

const FOREIGN_PASSPORT_OCR_FIELDS = [
  { key: 'passportNumber', label: 'Passport number', required: true, format: 'passport' },
  { key: 'matched', label: 'Visual field and MRZ agreement', required: true, format: 'confirmed' },
]

const SOCIAL_SECURITY_OCR_FIELDS = [
  { key: 'socialSecurityNumber', label: 'Social Security Number', required: true, format: 'ssn' },
]

const US_LICENSE_OCR_FIELDS = [
  { key: 'licenseNumber', label: 'Driver license number', required: true, format: 'license' },
  { key: 'issuingState', label: 'Issuing state', required: true },
]

const US_VISA_OCR_FIELDS = [
  { key: 'issueDate', label: 'Visa issue date', he: 'תאריך הנפקה', required: true, format: 'date' },
  { key: 'visaNumber', label: 'Visa number', he: 'מספר ויזה', required: true },
]

const ChangedFieldsContext = createContext(() => false)

function useFieldChanged(name, ...more) {
  const lookup = useContext(ChangedFieldsContext)
  return [name, ...more].some((field) => field && lookup(field))
}

function ChangedBadge({ name, extra = [] }) {
  const changed = useFieldChanged(name, ...extra)
  if (!changed) return null
  return <span className="mr-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">עודכן</span>
}

/**
 * Keeps latest S3 object per document field (passport / visa / SSN card / license) for translate + PDF when the browser has no File.
 * @param {unknown[]} prev
 * @param {unknown[]} next
 */
function mergeS3DocumentsByField(prev, next) {
  const map = new Map()
  for (const d of Array.isArray(prev) ? prev : []) {
    const f = d && typeof d.field === 'string' ? d.field : ''
    const k = d && typeof d.key === 'string' ? d.key : ''
    if (f && k) map.set(f, { field: f, key: k, ...(d.bucket ? { bucket: d.bucket } : {}) })
  }
  for (const d of Array.isArray(next) ? next : []) {
    const f = d && typeof d.field === 'string' ? d.field : ''
    const k = d && typeof d.key === 'string' ? d.key : ''
    if (f && k) map.set(f, { field: f, key: k, ...(d.bucket ? { bucket: d.bucket } : {}) })
  }
  return [...map.values()]
}

const SUBMITTED_PDF_COPY = {
  [DS160_CONFIRMATION_FIELD]: {
    title: 'דף אישור CEAC',
    hint: 'Confirmation',
  },
  [DS160_APPLICATION_FIELD]: {
    title: 'טופס DS-160 המלא',
    hint: 'Print Application',
  },
}

/**
 * Larger dashed drop zone; optional callback when a file is set (e.g. passport OCR).
 * Shows chosen filename (RHF + local fallback — native file input cannot show programmatic picks reliably).
 */
function DocumentFileSlot({
  label,
  name,
  register,
  setValue,
  getFieldError,
  accept = 'image/*',
  onFilePicked,
  onFileRemoved,
  /** @type {FileList|File|null|undefined} */
  watchedValue,
  variant = 'default',
}) {
  const [dragOver, setDragOver] = useState(false)
  const [pickedFileName, setPickedFileName] = useState('')
  const inputRef = useRef(null)
  const fieldError = getFieldError(name)
  const reg = register(name)
  const nameFromForm = firstFile(watchedValue)?.name?.trim() || ''
  const displayName = nameFromForm || pickedFileName

  const assignFile = (file) => {
    if (!file) return
    const dt = new DataTransfer()
    dt.items.add(file)
    setValue(name, dt.files, { shouldValidate: true, shouldDirty: true })
    setPickedFileName(file.name)
    onFilePicked?.(file)
  }

  const clearFile = (event) => {
    event.preventDefault()
    event.stopPropagation()
    const dt = new DataTransfer()
    setValue(name, dt.files, { shouldValidate: true, shouldDirty: true })
    setPickedFileName('')
    if (inputRef.current) inputRef.current.value = ''
    onFileRemoved?.()
  }

  const removeButton = displayName ? (
    <button
      type="button"
      onClick={clearFile}
      className="text-sm font-medium text-red-500 hover:text-red-700"
      aria-label="הסרת הקובץ שהועלה"
    >
      הסרה
    </button>
  ) : null

  const dragProps = {
    onDragEnter: (e) => {
      e.preventDefault()
      e.stopPropagation()
    },
    onDragOver: (e) => {
      e.preventDefault()
      e.stopPropagation()
      setDragOver(true)
    },
    onDragLeave: (e) => {
      e.preventDefault()
      e.stopPropagation()
      setDragOver(false)
    },
    onDrop: (e) => {
      e.preventDefault()
      e.stopPropagation()
      setDragOver(false)
      assignFile(e.dataTransfer.files?.[0])
    },
  }

  const fileInput = (
    <input
      type="file"
      {...reg}
      ref={(el) => {
        inputRef.current = el
        reg.ref(el)
      }}
      accept={accept}
      onChange={(e) => {
        reg.onChange(e)
        const f = e.target.files?.[0]
        setPickedFileName(f?.name || '')
        if (f) onFilePicked?.(f)
      }}
      className={variant === 'passport'
        ? 'sr-only'
        : 'w-full text-sm file:me-4 file:rounded-full file:border-0 file:bg-brand-soft file:px-4 file:py-2 file:font-semibold file:text-brand-dark hover:file:bg-brand/15'}
    />
  )

  if (variant === 'passport') {
    const uploadLabel = displayName ? 'החלפת צילום דרכון' : 'העלאת צילום דרכון'
    return (
      <div className="mb-1">
        <div
          {...dragProps}
          role="button"
          tabIndex={0}
          aria-label={uploadLabel}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            inputRef.current?.click()
          }}
          className={`flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
            dragOver
              ? 'border-brand bg-brand-soft'
              : displayName
                ? 'border-green-300 bg-green-50 hover:border-brand hover:bg-brand-soft'
                : 'border-slate-300 bg-slate-50 hover:border-brand hover:bg-brand-soft'
          }`}
        >
          {fileInput}
          <span className={`flex h-11 w-11 items-center justify-center rounded-full border border-dashed ${
            displayName && !dragOver ? 'border-green-300 bg-white text-green-700' : 'border-brand/40 bg-white text-brand'
          }`}>
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" aria-hidden="true">
              <path d="M10 13V4m0 0L7 7m3-3 3 3M4 14.5V16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          {displayName ? (
            <>
              <p className="max-w-full truncate text-sm font-semibold text-green-800" title={displayName}>{displayName}</p>
              <p className="text-xs text-slate-600">גררו קובץ אחר לכאן כדי להחליף, או לחצו לבחירה</p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-ink">גררו את צילום הדרכון לכאן</p>
              <p className="text-xs text-slate-500">או לחצו כדי לבחור קובץ מהמכשיר</p>
            </>
          )}
        </div>
        {removeButton ? <div className="mt-2 flex justify-center">{removeButton}</div> : null}
        {fieldError && <span className="text-red-500 text-sm mt-1">{fieldError?.message || 'שגיאה בשדה'}</span>}
      </div>
    )
  }

  return (
    <div className="flex flex-col mb-4">
      <label className="font-semibold mb-1 text-slate-700">{label}</label>
      <div
        {...dragProps}
        className={`flex min-h-[10rem] flex-col justify-center rounded-2xl border-2 border-dashed bg-paper p-6 transition-colors ${
          dragOver ? 'border-brand bg-brand-soft' : 'border-slate-300'
        }`}
      >
        {fileInput}
        <p className="text-xs text-slate-500 mt-3 text-center">גרור קובץ לכאן או בחרו מהמכשיר</p>
        {displayName ? (
          <div className="mt-2 flex items-center justify-center gap-3">
            <p className="min-w-0 truncate text-xs font-medium text-green-700" title={displayName}>
              נבחר: {displayName}
            </p>
            {removeButton}
          </div>
        ) : null}
      </div>
      {fieldError && <span className="text-red-500 text-sm mt-1">{fieldError?.message || 'שגיאה בשדה'}</span>}
    </div>
  )
}

/** Module scope so React does not remount inputs on every parent render (fixes focus loss while typing). */
function OptionalBadge() {
  return <span className="mr-1.5 inline-block rounded-full bg-slate-100 px-2 py-0.5 align-middle text-xs font-normal text-slate-600">אופציונלי</span>
}

const FIELD_CONTROL = 'min-h-11 w-full rounded-xl border px-3 py-2 text-base md:min-h-0 md:text-sm'

/** Browser autofill hints. Does not change stored keys or validation. */
function nativeFieldHints(name, type) {
  const key = String(name || '')
  const leaf = key.split('.').pop() || key
  if (type === 'email' || leaf === 'email' || (leaf === 'address' && /email/i.test(key))) {
    return { autoComplete: 'email', inputMode: 'email' }
  }
  if (/phone/i.test(leaf) || (leaf === 'number' && /phone/i.test(key))) {
    return { autoComplete: 'tel', inputMode: 'tel' }
  }
  if (leaf === 'firstName' || leaf === 'firstNameEnglish') return { autoComplete: 'given-name' }
  if (leaf === 'lastName' || leaf === 'lastNameEnglish') return { autoComplete: 'family-name' }
  if (/zip|postal/i.test(leaf)) return { autoComplete: 'postal-code', inputMode: 'numeric' }
  return {}
}

/**
 * Wraps `register(name)` so non-digit characters are stripped as the user types/pastes.
 * Used for every phone number field so only digits can ever be entered.
 */
function digitsOnlyRegister(register, name, { stripTrunkZero = false } = {}) {
  const field = register(name)
  return {
    ...field,
    onChange: (e) => {
      let digits = e.target.value.replace(/\D/g, '')
      if (stripTrunkZero) digits = digits.replace(/^0/, '')
      e.target.value = digits
      return field.onChange(e)
    },
  }
}

/**
 * Shows thousands separators while typing. react-hook-form stores the value with commas removed.
 */
function CommaMoneyInput({ name, register, control, setValue: setVal, disabled, className, dir = 'ltr' }) {
  const registered = register(name)
  const watched = useWatch({ control, name })
  const raw = stripMoneySeparators(watched ?? '')
  const caretRawIndex = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (watched == null || watched === '') return
    const stripped = stripMoneySeparators(watched)
    if (String(watched) !== stripped) setVal(name, stripped, { shouldDirty: false })
  }, [name, setVal, watched])

  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el || caretRawIndex.current == null) return
    const pos = moneyCaretIndex(el.value, caretRawIndex.current)
    el.setSelectionRange(pos, pos)
    caretRawIndex.current = null
  })

  return (
    <input
      type="text"
      inputMode="decimal"
      dir={dir}
      name={registered.name}
      disabled={disabled}
      className={className}
      value={formatMoneyDisplay(raw)}
      ref={(el) => {
        inputRef.current = el
        registered.ref(el)
      }}
      onBlur={registered.onBlur}
      onChange={(e) => {
        const caret = e.target.selectionStart ?? e.target.value.length
        const rawIndex = e.target.value.slice(0, caret).replace(/,/g, '').length
        const next = stripMoneySeparators(e.target.value)
        if (next === raw) {
          const formatted = formatMoneyDisplay(next)
          e.target.value = formatted
          const pos = moneyCaretIndex(formatted, rawIndex)
          e.target.setSelectionRange(pos, pos)
          return
        }
        caretRawIndex.current = rawIndex
        setVal(name, next, { shouldDirty: true, shouldValidate: true })
      }}
    />
  )
}

function FormInput({ label, name, type = 'text', note, hint, placeholder, dir, register, control, getFieldError, optional, naGate, watch: watchFn, setValue: setVal, digitsOnly, money, maxLength, onBlur }) {
  const fieldError = getFieldError(name)
  const changed = useFieldChanged(name)
  const naName = `${name}NA`
  const isDisabled = naGate && !!watchFn?.(naName)
  const registered = digitsOnly ? digitsOnlyRegister(register, name) : register(name)
  const hints = nativeFieldHints(name, type)
  const controlClass = `${FIELD_CONTROL} disabled:bg-slate-100 disabled:text-slate-500 ${fieldError ? 'border-red-400 bg-red-50' : changed ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`
  const inputProps = onBlur
    ? {
        ...registered,
        onBlur: (event) => {
          registered.onBlur(event)
          onBlur(event)
        },
      }
    : registered
  return (
    <div id={`field-${name}`} className="flex flex-col mb-4">
      <div className="flex items-center justify-between mb-1">
        <label className="font-semibold text-slate-700"><ChangedBadge name={name} />{label}{optional && <OptionalBadge />}</label>
        {naGate && (
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" {...register(naName)} className="h-5 w-5 rounded border-slate-300"
              onChange={e => { register(naName).onChange(e); if (e.target.checked) setVal?.(name, '') }} />
            לא רלוונטי
          </label>
        )}
      </div>
      {note && <span className="text-sm text-slate-500 mb-1">{note}</span>}
      {type === 'textarea' ? (
        <textarea
          {...register(name)}
          disabled={isDisabled}
          autoComplete={hints.autoComplete}
          className={controlClass}
          placeholder={placeholder}
          rows={3}
          dir={dir}
        />
      ) : (
        money ? (
        <CommaMoneyInput
          name={name}
          register={register}
          control={control}
          setValue={setVal}
          disabled={isDisabled}
          dir={dir}
          className={controlClass}
        />
      ) : (
        <input
          type={type}
          {...inputProps}
          autoComplete={hints.autoComplete}
          inputMode={digitsOnly ? 'numeric' : hints.inputMode}
          maxLength={maxLength}
          disabled={isDisabled}
          className={controlClass}
          placeholder={placeholder}
          dir={dir}
        />
      )
      )}
      {hint && <span className="text-xs text-slate-500 mt-1">{hint}</span>}
      {fieldError && <span className="text-red-500 text-sm mt-1">{fieldError?.message || 'שגיאה בשדה'}</span>}
    </div>
  )
}


function FormRadioGroup({ label, name, options, note, register, getFieldError, optional }) {
  const fieldError = getFieldError(name)
  const changed = useFieldChanged(name)
  return (
    <div id={`field-${name}`} className={`mb-4 flex flex-col ${fieldError ? '-mx-2 rounded-xl bg-red-50 p-2' : changed ? '-mx-2 rounded-xl bg-amber-50 p-2 ring-2 ring-amber-200' : ''}`}>
      <label className="mb-2 font-medium text-slate-700"><ChangedBadge name={name} />{label}{optional && <OptionalBadge />}</label>
      {note && <span className="mb-2 text-sm text-slate-500">{note}</span>}
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => (
          <label key={opt.value} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
            <input type="radio" value={opt.value} {...register(name)} className="h-5 w-5 accent-brand" />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>
      {fieldError && <span className="text-red-500 text-sm mt-1">{fieldError?.message || 'שדה חובה'}</span>}
    </div>
  )
}

function FormSelect({ label, name, options, register, getFieldError, optional }) {
  const fieldError = getFieldError(name)
  const changed = useFieldChanged(name)
  return (
    <div id={`field-${name}`} className="flex flex-col mb-4">
      <label className="font-semibold mb-1 text-slate-700"><ChangedBadge name={name} />{label}{optional && <OptionalBadge />}</label>
      <select
        {...register(name)}
        className={`${FIELD_CONTROL} bg-white ${fieldError ? 'border-red-400 bg-red-50' : changed ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}
      >
        <option value="">בחר...</option>
        {options.map((opt) => {
          const val = typeof opt === 'object' ? opt.value : opt
          const lbl = typeof opt === 'object' ? opt.label : opt
          return <option key={val} value={val}>{lbl}</option>
        })}
      </select>
      {fieldError && <span className="text-red-500 text-sm mt-1">{fieldError?.message || 'שדה חובה'}</span>}
    </div>
  )
}

const _DAYS = Array.from({ length: 31 }, (_, i) => i + 1)
const _MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

const COUNTRIES_BILINGUAL = [
  { he: 'אפגניסטן', en: 'Afghanistan' },
  { he: 'אלבניה', en: 'Albania' },
  { he: 'אלג\'יריה', en: 'Algeria' },
  { he: 'אנדורה', en: 'Andorra' },
  { he: 'אנגולה', en: 'Angola' },
  { he: 'אנטיגואה וברבודה', en: 'Antigua and Barbuda' },
  { he: 'ארגנטינה', en: 'Argentina' },
  { he: 'ארמניה', en: 'Armenia' },
  { he: 'אוסטרליה', en: 'Australia' },
  { he: 'אוסטריה', en: 'Austria' },
  { he: 'אזרבייג\'ן', en: 'Azerbaijan' },
  { he: 'איי בהאמה', en: 'Bahamas' },
  { he: 'בחריין', en: 'Bahrain' },
  { he: 'בנגלדש', en: 'Bangladesh' },
  { he: 'ברבדוס', en: 'Barbados' },
  { he: 'בלארוס', en: 'Belarus' },
  { he: 'בלגיה', en: 'Belgium' },
  { he: 'בליז', en: 'Belize' },
  { he: 'בנין', en: 'Benin' },
  { he: 'בהוטן', en: 'Bhutan' },
  { he: 'בוליביה', en: 'Bolivia' },
  { he: 'בוסניה והרצגובינה', en: 'Bosnia and Herzegovina' },
  { he: 'בוטסואנה', en: 'Botswana' },
  { he: 'ברזיל', en: 'Brazil' },
  { he: 'ברוניי', en: 'Brunei' },
  { he: 'בולגריה', en: 'Bulgaria' },
  { he: 'בורקינה פאסו', en: 'Burkina Faso' },
  { he: 'בורונדי', en: 'Burundi' },
  { he: 'קאבו ורדה', en: 'Cabo Verde' },
  { he: 'קמבודיה', en: 'Cambodia' },
  { he: 'קמרון', en: 'Cameroon' },
  { he: 'קנדה', en: 'Canada' },
  { he: 'הרפובליקה המרכז-אפריקאית', en: 'Central African Republic' },
  { he: 'צ\'אד', en: 'Chad' },
  { he: 'צ\'ילה', en: 'Chile' },
  { he: 'סין', en: 'China' },
  { he: 'קולומביה', en: 'Colombia' },
  { he: 'קומורוס', en: 'Comoros' },
  { he: 'קונגו', en: 'Congo' },
  { he: 'קוסטה ריקה', en: 'Costa Rica' },
  { he: 'קרואטיה', en: 'Croatia' },
  { he: 'קובה', en: 'Cuba' },
  { he: 'קפריסין', en: 'Cyprus' },
  { he: 'צ\'כיה', en: 'Czech Republic' },
  { he: 'דנמרק', en: 'Denmark' },
  { he: 'ג\'יבוטי', en: 'Djibouti' },
  { he: 'דומיניקה', en: 'Dominica' },
  { he: 'הרפובליקה הדומיניקנית', en: 'Dominican Republic' },
  { he: 'אקוודור', en: 'Ecuador' },
  { he: 'מצרים', en: 'Egypt' },
  { he: 'אל סלבדור', en: 'El Salvador' },
  { he: 'גינאה המשוונית', en: 'Equatorial Guinea' },
  { he: 'אריתריאה', en: 'Eritrea' },
  { he: 'אסטוניה', en: 'Estonia' },
  { he: 'אסוואטיני', en: 'Eswatini' },
  { he: 'אתיופיה', en: 'Ethiopia' },
  { he: 'פיג\'י', en: 'Fiji' },
  { he: 'פינלנד', en: 'Finland' },
  { he: 'צרפת', en: 'France' },
  { he: 'גאבון', en: 'Gabon' },
  { he: 'גמביה', en: 'Gambia' },
  { he: 'גאורגיה', en: 'Georgia' },
  { he: 'גרמניה', en: 'Germany' },
  { he: 'גאנה', en: 'Ghana' },
  { he: 'יוון', en: 'Greece' },
  { he: 'גרנדה', en: 'Grenada' },
  { he: 'גואטמלה', en: 'Guatemala' },
  { he: 'גינאה', en: 'Guinea' },
  { he: 'גינאה-ביסאו', en: 'Guinea-Bissau' },
  { he: 'גיאנה', en: 'Guyana' },
  { he: 'האיטי', en: 'Haiti' },
  { he: 'הונדורס', en: 'Honduras' },
  { he: 'הונגריה', en: 'Hungary' },
  { he: 'איסלנד', en: 'Iceland' },
  { he: 'הודו', en: 'India' },
  { he: 'אינדונזיה', en: 'Indonesia' },
  { he: 'איראן', en: 'Iran' },
  { he: 'עיראק', en: 'Iraq' },
  { he: 'אירלנד', en: 'Ireland' },
  { he: 'ישראל', en: 'Israel' },
  { he: 'איטליה', en: 'Italy' },
  { he: 'חוף השנהב', en: 'Ivory Coast' },
  { he: 'ג\'מייקה', en: 'Jamaica' },
  { he: 'יפן', en: 'Japan' },
  { he: 'ירדן', en: 'Jordan' },
  { he: 'קזחסטן', en: 'Kazakhstan' },
  { he: 'קניה', en: 'Kenya' },
  { he: 'קיריבאטי', en: 'Kiribati' },
  { he: 'כווית', en: 'Kuwait' },
  { he: 'קירגיזסטן', en: 'Kyrgyzstan' },
  { he: 'לאוס', en: 'Laos' },
  { he: 'לטביה', en: 'Latvia' },
  { he: 'לבנון', en: 'Lebanon' },
  { he: 'לסוטו', en: 'Lesotho' },
  { he: 'ליבריה', en: 'Liberia' },
  { he: 'לוב', en: 'Libya' },
  { he: 'ליכטנשטיין', en: 'Liechtenstein' },
  { he: 'ליטא', en: 'Lithuania' },
  { he: 'לוקסמבורג', en: 'Luxembourg' },
  { he: 'מדגסקר', en: 'Madagascar' },
  { he: 'מלאווי', en: 'Malawi' },
  { he: 'מלזיה', en: 'Malaysia' },
  { he: 'מלדיביים', en: 'Maldives' },
  { he: 'מאלי', en: 'Mali' },
  { he: 'מלטה', en: 'Malta' },
  { he: 'איי מרשל', en: 'Marshall Islands' },
  { he: 'מאוריטניה', en: 'Mauritania' },
  { he: 'מאוריציוס', en: 'Mauritius' },
  { he: 'מקסיקו', en: 'Mexico' },
  { he: 'מיקרונזיה', en: 'Micronesia' },
  { he: 'מולדובה', en: 'Moldova' },
  { he: 'מונקו', en: 'Monaco' },
  { he: 'מונגוליה', en: 'Mongolia' },
  { he: 'מונטנגרו', en: 'Montenegro' },
  { he: 'מרוקו', en: 'Morocco' },
  { he: 'מוזמביק', en: 'Mozambique' },
  { he: 'מיאנמר', en: 'Myanmar' },
  { he: 'נמיביה', en: 'Namibia' },
  { he: 'נאורו', en: 'Nauru' },
  { he: 'נפאל', en: 'Nepal' },
  { he: 'הולנד', en: 'Netherlands' },
  { he: 'ניו זילנד', en: 'New Zealand' },
  { he: 'ניקרגואה', en: 'Nicaragua' },
  { he: 'ניז\'ר', en: 'Niger' },
  { he: 'ניגריה', en: 'Nigeria' },
  { he: 'קוריאה הצפונית', en: 'North Korea' },
  { he: 'מקדוניה הצפונית', en: 'North Macedonia' },
  { he: 'נורווגיה', en: 'Norway' },
  { he: 'עומאן', en: 'Oman' },
  { he: 'פקיסטן', en: 'Pakistan' },
  { he: 'פלאו', en: 'Palau' },
  { he: 'פנמה', en: 'Panama' },
  { he: 'פפואה גינאה החדשה', en: 'Papua New Guinea' },
  { he: 'פרגוואי', en: 'Paraguay' },
  { he: 'פרו', en: 'Peru' },
  { he: 'פיליפינים', en: 'Philippines' },
  { he: 'פולין', en: 'Poland' },
  { he: 'פורטוגל', en: 'Portugal' },
  { he: 'קטר', en: 'Qatar' },
  { he: 'רומניה', en: 'Romania' },
  { he: 'רוסיה', en: 'Russia' },
  { he: 'רואנדה', en: 'Rwanda' },
  { he: 'סנט קיטס ונוויס', en: 'Saint Kitts and Nevis' },
  { he: 'סנט לוסיה', en: 'Saint Lucia' },
  { he: 'סנט וינסנט והגרנדינים', en: 'Saint Vincent and the Grenadines' },
  { he: 'סמואה', en: 'Samoa' },
  { he: 'סן מרינו', en: 'San Marino' },
  { he: 'סאו טומה ופרינסיפה', en: 'Sao Tome and Principe' },
  { he: 'ערב הסעודית', en: 'Saudi Arabia' },
  { he: 'סנגל', en: 'Senegal' },
  { he: 'סרביה', en: 'Serbia' },
  { he: 'סיישל', en: 'Seychelles' },
  { he: 'סיירה לאון', en: 'Sierra Leone' },
  { he: 'סינגפור', en: 'Singapore' },
  { he: 'סלובקיה', en: 'Slovakia' },
  { he: 'סלובניה', en: 'Slovenia' },
  { he: 'איי שלמה', en: 'Solomon Islands' },
  { he: 'סומליה', en: 'Somalia' },
  { he: 'דרום אפריקה', en: 'South Africa' },
  { he: 'קוריאה הדרומית', en: 'South Korea' },
  { he: 'דרום סודן', en: 'South Sudan' },
  { he: 'ספרד', en: 'Spain' },
  { he: 'סרי לנקה', en: 'Sri Lanka' },
  { he: 'סודן', en: 'Sudan' },
  { he: 'סורינם', en: 'Suriname' },
  { he: 'שוודיה', en: 'Sweden' },
  { he: 'שוויץ', en: 'Switzerland' },
  { he: 'סוריה', en: 'Syria' },
  { he: 'טייוואן', en: 'Taiwan' },
  { he: 'טג\'יקיסטן', en: 'Tajikistan' },
  { he: 'טנזניה', en: 'Tanzania' },
  { he: 'תאילנד', en: 'Thailand' },
  { he: 'טימור לסטה', en: 'Timor-Leste' },
  { he: 'טוגו', en: 'Togo' },
  { he: 'טונגה', en: 'Tonga' },
  { he: 'טרינידד וטובגו', en: 'Trinidad and Tobago' },
  { he: 'תוניסיה', en: 'Tunisia' },
  { he: 'טורקיה', en: 'Turkey' },
  { he: 'טורקמניסטן', en: 'Turkmenistan' },
  { he: 'טובאלו', en: 'Tuvalu' },
  { he: 'אוגנדה', en: 'Uganda' },
  { he: 'אוקראינה', en: 'Ukraine' },
  { he: 'איחוד האמירויות', en: 'United Arab Emirates' },
  { he: 'בריטניה', en: 'United Kingdom' },
  { he: 'ארצות הברית', en: 'United States' },
  { he: 'אורוגוואי', en: 'Uruguay' },
  { he: 'אוזבקיסטן', en: 'Uzbekistan' },
  { he: 'ונואטו', en: 'Vanuatu' },
  { he: 'הוותיקן', en: 'Vatican City' },
  { he: 'ונצואלה', en: 'Venezuela' },
  { he: 'וייטנאם', en: 'Vietnam' },
  { he: 'תימן', en: 'Yemen' },
  { he: 'זמביה', en: 'Zambia' },
  { he: 'זימבבואה', en: 'Zimbabwe' },
]

const LANGUAGES_BILINGUAL = [
  { he: 'עברית', en: 'HEBREW' },
  { he: 'אנגלית', en: 'ENGLISH' },
  { he: 'ערבית', en: 'ARABIC' },
  { he: 'רוסית', en: 'RUSSIAN' },
  { he: 'צרפתית', en: 'FRENCH' },
  { he: 'ספרדית', en: 'SPANISH' },
  { he: 'גרמנית', en: 'GERMAN' },
  { he: 'יידיש', en: 'YIDDISH' },
  { he: 'אמהרית', en: 'AMHARIC' },
  { he: 'פורטוגזית', en: 'PORTUGUESE' },
  { he: 'איטלקית', en: 'ITALIAN' },
  { he: 'טורקית', en: 'TURKISH' },
  { he: 'פרסית', en: 'PERSIAN' },
  { he: 'רומנית', en: 'ROMANIAN' },
  { he: 'הונגרית', en: 'HUNGARIAN' },
  { he: 'אחר', en: 'OTHER' },
]

function SearchableSelect({ label, name, options, register, setValue, watch: watchFn, getFieldError, optional, hint, placeholder }) {
  const currentValue = watchFn(name)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)

  const selectedOption = options.find(o => o.en === currentValue)
  const displayValue = open ? query : (selectedOption?.he || currentValue || '')

  const filtered = useMemo(() => {
    if (!query) return options
    const q = query.toLowerCase()
    return options.filter(o => o.he.includes(query) || o.en.toLowerCase().includes(q))
  }, [query, options])

  function handleSelect(opt) {
    setValue(name, opt.en, { shouldDirty: true })
    setQuery('')
    setOpen(false)
  }

  const fieldError = getFieldError(name)
  const changed = useFieldChanged(name)

  return (
    <div id={`field-${name}`} className="flex flex-col mb-4 relative">
      <label className="font-semibold mb-1 text-slate-700"><ChangedBadge name={name} />{label}{optional && <OptionalBadge />}</label>
      {hint && <span className="text-xs text-slate-500 mb-1">{hint}</span>}
      <input type="hidden" {...register(name)} />
      <input
        type="text"
        value={displayValue}
        dir="rtl"
        placeholder={placeholder || 'חפש...'}
        autoComplete="off"
        onChange={e => { setQuery(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => { setOpen(false); setQuery('') }, 150)}
        className={`${FIELD_CONTROL} bg-white ${fieldError ? 'border-red-400 bg-red-50' : changed ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}
      />
      {open && (
        <ul className="absolute z-50 left-0 right-0 max-h-52 overflow-y-auto bg-white border border-slate-200 rounded-b shadow-lg" style={{ top: '100%' }}>
          {filtered.length === 0
            ? <li className="px-3 py-2 text-slate-500 text-sm text-right">לא נמצאו תוצאות</li>
            : filtered.map(o => (
              <li
                key={o.en}
                onMouseDown={e => { e.preventDefault(); handleSelect(o) }}
                className={`px-3 py-2 cursor-pointer text-right text-sm hover:bg-brand-soft ${o.en === currentValue ? 'bg-brand-soft font-semibold' : ''}`}
              >
                {o.he}
              </li>
            ))
          }
        </ul>
      )}
      {fieldError && <span className="text-red-500 text-sm mt-1">{fieldError?.message || 'שדה חובה'}</span>}
    </div>
  )
}

function CountrySelect({ label, name, register, setValue, watch: watchFn, getFieldError, optional, hint }) {
  return (
    <SearchableSelect
      label={label} name={name} options={COUNTRIES_BILINGUAL}
      register={register} setValue={setValue} watch={watchFn}
      getFieldError={getFieldError} optional={optional} hint={hint}
      placeholder="חפש מדינה בעברית..."
    />
  )
}

const IDF_RANKS = [
  { he: 'טוראי', en: 'PRIVATE' },
  { he: 'רב טוראי', en: 'PRIVATE FIRST CLASS' },
  { he: 'סמל', en: 'SERGEANT' },
  { he: 'סמל ראשון', en: 'STAFF SERGEANT' },
  { he: 'רב סמל', en: 'SERGEANT FIRST CLASS' },
  { he: 'רב סמל ראשון', en: 'MASTER SERGEANT' },
  { he: 'רב סמל בכיר', en: 'CHIEF WARRANT OFFICER' },
  { he: 'רב סמל מתקדם', en: 'MASTER WARRANT OFFICER' },
  { he: 'סגן משנה', en: 'SECOND LIEUTENANT' },
  { he: 'סגן', en: 'FIRST LIEUTENANT' },
  { he: 'סרן', en: 'CAPTAIN' },
  { he: 'רב סרן', en: 'MAJOR' },
  { he: 'סגן אלוף', en: 'LIEUTENANT COLONEL' },
  { he: 'אלוף משנה', en: 'COLONEL' },
  { he: 'תת אלוף', en: 'BRIGADIER GENERAL' },
  { he: 'אלוף', en: 'MAJOR GENERAL' },
  { he: 'רב אלוף', en: 'LIEUTENANT GENERAL' },
]

const CITY_PRESETS = [
  { label: 'מיאמי', city: 'Miami', state: 'FL' },
  { label: 'ניו יורק', city: 'New York', state: 'NY' },
  { label: 'לאס וגאס', city: 'Las Vegas', state: 'NV' },
  { label: 'לוס אנג\'לס', city: 'Los Angeles', state: 'CA' },
]

function AccommodationBlock({
  register,
  watch,
  setValue,
  getFieldError,
  translationErrors,
  hasExact,
  cityPreset,
  excludePathname,
  excludeFormId,
  onStreetBlur,
  fillHotelsStreet,
}) {
  function handleCityPreset(e) {
    const val = e.target.value
    setValue('accommodationCityPreset', val, { shouldDirty: true })
    if (val === '__MANUAL__') {
      setValue('accommodationCity', '', { shouldDirty: true })
      setValue('accommodationState', '', { shouldDirty: true })
      if (fillHotelsStreet) setValue('accommodationStreet1', 'Hotels', { shouldDirty: true })
    } else if (val) {
      const preset = CITY_PRESETS.find((p) => p.city === val)
      if (preset) {
        setValue('accommodationCity', preset.city, { shouldDirty: true })
        setValue('accommodationState', preset.state, { shouldDirty: true })
        if (fillHotelsStreet) setValue('accommodationStreet1', 'Hotels', { shouldDirty: true })
      }
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-slate-700 pt-1.5">כתובת לינה בארה״ב</p>
        <CopyFromFormButton
          sectionId="accommodation"
          setValue={setValue}
          excludePathname={excludePathname}
          excludeFormId={excludeFormId}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="font-semibold text-sm text-slate-700">האם יש לכם כתובת מדויקת?</label>
        <div className="flex gap-4">
          {[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }].map((opt) => (
            <label key={opt.value} className="flex items-center gap-2 cursor-pointer text-sm">
              <input type="radio" value={opt.value} {...register('hasExactAccommodationAddress')} className="w-4 h-4 text-brand" />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      {hasExact === 'yes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב (שורה 1)" name="accommodationStreet1" hint="לדוגמה: 9080 Sunrise Blvd" onBlur={onStreetBlur} />
          <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב (שורה 2)" name="accommodationStreet2" hint="לדוגמה: Apt 4B" optional />
          <FormInput register={register} getFieldError={getFieldError} label="עיר" name="accommodationCity" />
          <FormInput register={register} getFieldError={getFieldError} label="מדינה" name="accommodationState" hint="לדוגמה: FL" />
          <FormInput register={register} getFieldError={getFieldError} label="מיקוד, אם ידוע" name="accommodationZip" optional naGate watch={watch} setValue={setValue} />
        </div>
      )}

      {hasExact === 'no' && (
        <div className="space-y-3">
          <div className="flex flex-col gap-1">
            <label className="font-semibold text-sm text-slate-700">בחרו עיר</label>
            <select
              value={cityPreset || ''}
              onChange={handleCityPreset}
              className="rounded-xl p-2 border border-slate-200 bg-white"
            >
              <option value="">בחרו עיר...</option>
              {CITY_PRESETS.map((p) => (
                <option key={p.city} value={p.city}>{p.label}</option>
              ))}
              <option value="__MANUAL__">הזינו ידנית</option>
            </select>
          </div>
          {(cityPreset === '__MANUAL__' || CITY_PRESETS.some((p) => p.city === cityPreset)) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {cityPreset === '__MANUAL__' && (
                <>
                  <div>
                    <FormInput register={register} getFieldError={getFieldError} label="עיר" name="accommodationCity" />
                    {cityTooLongMessage(watch('accommodationCity')) && (
                      <span className="text-red-500 text-sm -mt-3 block">{cityTooLongMessage(watch('accommodationCity'))}</span>
                    )}
                  </div>
                  <div>
                    <FormInput register={register} getFieldError={getFieldError} label="מדינה" name="accommodationState" hint="לדוגמה: FL" />
                    {fieldTooLongMessage('accommodationState', watch('accommodationState')) && (
                      <span className="text-red-500 text-sm -mt-3 block">{fieldTooLongMessage('accommodationState', watch('accommodationState'))}</span>
                    )}
                  </div>
                </>
              )}
              {cityPreset !== '__MANUAL__' && (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="font-semibold text-sm text-slate-700">עיר</label>
                    <input type="text" {...register('accommodationCity')} readOnly className="rounded-xl p-2 border border-slate-200 bg-slate-100" dir="ltr" />
                    {cityTooLongMessage(watch('accommodationCity')) && (
                      <span className="text-red-500 text-sm">{cityTooLongMessage(watch('accommodationCity'))}</span>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="font-semibold text-sm text-slate-700">מדינה</label>
                    <input type="text" {...register('accommodationState')} readOnly className="rounded-xl p-2 border border-slate-200 bg-slate-100" dir="ltr" />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Strip formal prefixes like "State of", "Republic of", "Kingdom of" from country names. */
function normalizeCountryName(name) {
  if (!name) return name
  return name.trim().replace(/^(state|republic|kingdom|sultanate|principality|democratic republic|people's republic)\s+of\s+/i, '')
}

/** Return the canonical UI country name, or blank when OCR did not identify a known country. */
function recognizedCountryName(name) {
  const normalized = normalizeCountryName(name)
  if (!normalized) return ''
  return COUNTRIES_BILINGUAL.find(({ en, he }) =>
    en.toLowerCase() === normalized.toLowerCase() || he === normalized
  )?.en || ''
}

function normalizeWebsiteRows(rows) {
  const list = Array.isArray(rows) && rows.length ? rows : [{ platform: '', identifier: '' }]
  return list.map((row) => ({
    platform: String(row?.platform || ''),
    identifier: String(row?.identifier || row?.url || ''),
    url: String(row?.url || ''),
  }))
}

function capVisitRows(rows) {
  const list = Array.isArray(rows) ? rows : []
  return [...list]
    .sort((a, b) => String(b?.arrivalDate || '').localeCompare(String(a?.arrivalDate || '')))
    .slice(0, 5)
    .sort((a, b) => String(a?.arrivalDate || '').localeCompare(String(b?.arrivalDate || '')))
}

const CEAC_SOCIAL_PLATFORMS = [
  'Ask.fm',
  'Douban',
  'Facebook',
  'Flickr',
  'Google+',
  'Instagram',
  'LinkedIn',
  'Myspace',
  'Pinterest',
  'Qzone (QQ)',
  'Reddit',
  'Sina Weibo',
  'Tencent Weibo',
  'Tumblr',
  'Twitter',
  'Twoo',
  'Vine',
  'VKontakte (VK)',
  'Youku',
  'YouTube',
]

const MARITAL_STATUS_OPTIONS = [
  { label: 'רווק', value: 'רווק' },
  { label: 'נשוי', value: 'נשוי' },
  { label: 'נשוי אזרחית', value: 'נשוי אזרחית' },
  { label: 'גרוש', value: 'גרוש' },
  { label: 'אלמן', value: 'אלמן' },
  { label: 'פרוד', value: 'פרוד' },
  { label: 'איחוד אזרחי / שותפות ביתית', value: 'איחוד אזרחי' },
  { label: 'חיים משותפים', value: 'חיים משותפים' },
  { label: 'אחר', value: 'אחר' },
]

function showsCurrentSpouse(status) {
  return Boolean(status) && !['רווק', 'גרוש', 'פרוד', 'אלמן', 'אחר'].includes(status)
}

function _parseIso(str) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(str ?? '').trim())
  return m
    ? { year: m[1], month: String(parseInt(m[2], 10)), day: String(parseInt(m[3], 10)) }
    : { year: '', month: '', day: '' }
}

/**
 * Date picker: select(day) + select(month) + text(year).
 *
 * Three-field mode: pass nameDay / nameMonth / nameYear (separate RHF fields, use register).
 * Single-field mode: pass name + setValue + watch; stores ISO YYYY-MM-DD in one field.
 */
function DateSelectInput({
  label, optional, hint, className,
  nameDay, nameMonth, nameYear,
  name, setValue: setVal, watch: watchFn,
  register, getFieldError, translationErrors,
}) {
  const isThreeField = !!nameDay
  const isoValue = !isThreeField ? String(watchFn?.(name) ?? '') : ''
  const init = !isThreeField ? _parseIso(isoValue) : { year: '', month: '', day: '' }

  const [lDay, setLDay] = useState(init.day)
  const [lMonth, setLMonth] = useState(init.month)
  const [lYear, setLYear] = useState(init.year)

  useEffect(() => {
    if (isThreeField) return
    if (!isoValue) {
      setLYear('')
      setLMonth('')
      setLDay('')
      return
    }
    const p = _parseIso(isoValue)
    setLYear(p.year); setLMonth(p.month); setLDay(p.day)
  }, [isoValue, isThreeField])

  function write(d, mo, yr) {
    if (!name || !setVal) return
    setVal(
      name,
      d && mo && yr && yr.length >= 4
        ? `${yr}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
        : '',
      { shouldDirty: true },
    )
  }

  const hasErr = isThreeField
    ? (translationErrors?.has(nameDay) || translationErrors?.has(nameMonth) || translationErrors?.has(nameYear))
    : translationErrors?.has(name)
  const err = isThreeField
    ? (getFieldError?.(nameDay) || getFieldError?.(nameMonth) || getFieldError?.(nameYear))
    : getFieldError?.(name)
  const changed = useFieldChanged(name, nameDay, nameMonth, nameYear)
  const bad = hasErr || !!err
  const datePart = 'min-h-11 shrink-0 rounded-xl border px-2 py-2 text-base md:min-h-0 md:text-sm'
  const tone = bad ? 'border-red-400 bg-red-50' : changed ? 'border-amber-300 bg-amber-50' : 'border-slate-200'
  const selCls = `${datePart} w-[4.75rem] bg-white ${tone}`
  const yrCls = `${datePart} w-[5.5rem] ${tone} ${bad || changed ? '' : 'bg-white'}`
  const id = isThreeField ? `field-${nameDay}` : `field-${name}`

  return (
    <div id={id} data-field={isThreeField ? nameDay : name} className={className ?? 'flex flex-col mb-4'}>
      <label className="font-semibold mb-1 text-slate-700"><ChangedBadge name={name} extra={[nameDay, nameMonth, nameYear]} />{label}{optional && <OptionalBadge />}</label>
      {hint && <span className="text-xs text-slate-500 mb-1">{hint}</span>}
      <div className="flex flex-nowrap items-center gap-1.5" dir="ltr">
        {isThreeField ? (
          <select {...register(nameDay)} data-field={nameDay} className={selCls}>
            <option value="">יום</option>
            {_DAYS.map(d => <option key={d} value={String(d)}>{String(d).padStart(2, '0')}</option>)}
          </select>
        ) : (
          <select value={lDay} onChange={e => { const v = e.target.value; setLDay(v); write(v, lMonth, lYear) }} className={selCls}>
            <option value="">יום</option>
            {_DAYS.map(d => <option key={d} value={String(d)}>{String(d).padStart(2, '0')}</option>)}
          </select>
        )}
        {isThreeField ? (
          <select {...register(nameMonth)} data-field={nameMonth} className={selCls}>
            <option value="">חודש</option>
            {_MONTHS.map(m => <option key={m} value={String(m)}>{String(m).padStart(2, '0')}</option>)}
          </select>
        ) : (
          <select value={lMonth} onChange={e => { const v = e.target.value; setLMonth(v); write(lDay, v, lYear) }} className={selCls}>
            <option value="">חודש</option>
            {_MONTHS.map(m => <option key={m} value={String(m)}>{String(m).padStart(2, '0')}</option>)}
          </select>
        )}
        {isThreeField ? (
          <input type="text" {...register(nameYear)} data-field={nameYear} placeholder="שנה" maxLength={4} dir="ltr" className={yrCls} />
        ) : (
          <input
            type="text"
            value={lYear}
            onChange={e => { const v = e.target.value; setLYear(v); write(lDay, lMonth, v) }}
            placeholder="שנה"
            maxLength={4}
            dir="ltr"
            className={yrCls}
          />
        )}
      </div>
      {bad && <span className="text-red-500 text-sm mt-1">{err?.message || 'שדה חובה — יש למלא יום, חודש ושנה'}</span>}
    </div>
  )
}

const SECTION_ROOTS = {
  'section-personal': ['passportId', 'passportIssuingCountry', 'passportIssuingCity', 'passportType', 'passportIssueDate', 'passportExpirationDate', 'firstName', 'lastName', 'firstNameEnglish', 'lastNameEnglish', 'hadPreviousName', 'hasTelecode', 'sex', 'maritalStatus', 'birthDateDay', 'birthDateMonth', 'birthDateYear', 'birthCity', 'birthCountry', 'nationality', 'idNumber', 'hasForeignCitizenship', 'isPermanentResidentElsewhere', 'formerSpouses', 'deceasedSpouseName', 'deceasedSpouseBirthDate', 'deceasedSpouseCitizenship', 'deceasedSpouseBirthCityCountry', 'spouseSurnames', 'spouseGivenNames', 'spouseNationality', 'spouseBirthDateDay', 'spouseBirthDateMonth', 'spouseBirthDateYear', 'spouseBirthCity', 'spouseBirthCountry', 'spouseAddressType', 'previousNames', 'foreignNationalities', 'permanentResidencies', 'hasSocialSecurityNumber', 'socialSecurityNumber', 'hasTaxpayerID', 'taxpayerIDNumber', 'lostPassports', 'numberOfFormerSpouses'],
  'section-address': ['addressStreet', 'addressCity', 'addressZip', 'addressCountry', 'addressStreet2', 'mailingStreet', 'mailingCity', 'mailingZip', 'mailingCountry', 'mailingAddressSame'],
  'section-contact': ['phoneCountryCode', 'phoneNumber', 'email', 'otherPhonesLastFiveYears', 'otherEmailsLastFiveYears'],
  'section-travel': ['specificTravelPlans', 'plannedArrivalDate', 'plannedStayValue', 'plannedStayUnit', 'departureDateUS', 'arrivalCity', 'departureCity', 'accommodationStreet1', 'accommodationCity', 'tripPayerType', 'tripPayerSurname', 'tripPayerGivenName', 'tripPayerPhone', 'tripPayerRelationship', 'tripPayerOrgName', 'tripPayerOrgRelationship', 'tripPayerAddressStreet1', 'tripPayerAddressCity', 'tripPayerAddressCountry', 'locationsToVisit', 'travelingAsGroup', 'visaClass'],
  'section-prior-visits': ['visitedUSBefore', 'previousUSVisits', 'hasUSDriversLicense', 'usDriversLicenses', 'hadUSVisa', 'visaNumber', 'lastVisaIssueDate', 'sameVisaType', 'tenPrinted'],
  'section-us-contact': ['contactSurnames', 'contactGivenNames', 'contactOrganization', 'contactRelationship', 'contactStreet', 'contactCity', 'contactState', 'contactZip', 'contactPhone', 'contactEmail', 'hasUSContact'],
  'section-family': ['fatherSurnames', 'fatherGivenNames', 'motherSurnames', 'motherGivenNames', 'fatherUSStatus', 'motherUSStatus', 'fatherInUS', 'motherInUS', 'hasCloseRelativesInUS', 'usRelatives', 'hasOtherRelativesInUS'],
  'section-employment': ['currentOccupation', 'jobTitle', 'employerName', 'employerStreet', 'employerCity', 'employerPhone', 'employmentStartDate', 'previousEmployments', 'workedAnotherJobLast5Years', 'studentLevel', 'studentInstitutionName', 'studentDegree', 'studentStartDate', 'studentInstitutionPhone', 'studentInstitutionStreet', 'studentInstitutionCity'],
  'section-education': ['hasEducation', 'educationRecords', 'languagesList', 'countriesVisited', 'organizations', 'visitedAbroadLast5Years', 'hasOrganizations', 'hasClanOrTribe', 'hasSpecializedSkills'],
  'section-military': ['servedInMilitary', 'militaryService', 'militaryCountry', 'militaryBranch', 'militaryRole', 'hasParamilitary'],
  'section-security': ['arrestedOrConvicted', 'illegalStayInUS', 'communicableDisease', 'mentalDisorder', 'drugAbuser', 'violatedControlledSubstances', 'engagedInProstitution', 'moneyLaundering', 'humanTrafficking', 'aidedHumanTrafficking', 'spouseOfTrafficker', 'espionage', 'terroristActivities', 'supportedTerrorists', 'terroristMember', 'spouseOfTerrorist', 'genocide', 'torture', 'extrajudicialKillings', 'childSoldiers', 'religiousFreedomViolations', 'populationControls', 'organTransplantation', 'immigrationFraud', 'deportedFromCountry', 'withheldCustody', 'votedIllegally', 'renouncedCitizenship'],
  'section-social': ['hasSocialMedia', 'socialMediaAccounts'],
  'section-interview': ['interviewLocation'],
}

const FIELD_SECTION = Object.fromEntries(
  Object.entries(SECTION_ROOTS).flatMap(([sectionId, roots]) => roots.map((root) => [root, sectionId])),
)

const PREFILLED_VALUES = {
  passportType: 'REGULAR',
  passportIssuingCountry: 'Israel',
  phoneCountryCode: '972',
  tripPayerType: 'SELF',
  visaClass: 'B1/B2 — תיירות ועסקים',
  interviewLocation: 'tel_aviv',
  hasUSContact: 'yes',
  mailingAddressSame: 'yes',
  employerCountry: 'Israel',
  spouseAddressCountry: 'Israel',
  visaIssuedInIsrael: 'yes',
  sameVisaType: 'yes',
}

function valueIsUserInput(value, root) {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || trimmed === 'no') return false
    if (PREFILLED_VALUES[root] === trimmed) return false
    return true
  }
  if (Array.isArray(value)) return value.some((item) => valueIsUserInput(item, root))
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([key, item]) => valueIsUserInput(item, key))
  }
  return false
}

function sectionHasUserInput(sectionId, values) {
  const roots = SECTION_ROOTS[sectionId]
  if (!roots || !values) return false
  return roots.some((root) => valueIsUserInput(values[root], root))
}

function sectionHasAnswer(sectionId, values) {
  const roots = SECTION_ROOTS[sectionId]
  if (!roots || !values) return false
  return roots.some((root) => {
    const value = values[root]
    if (typeof value === 'string') return Boolean(value.trim()) && value.trim() !== 'no'
    return valueIsUserInput(value, root)
  })
}

/** complete | progress | empty — from the same required fields as MissingFieldsPanel. */
function sectionCompletion(sectionId, missingFields, values) {
  if (sectionId === 'section-ds160-pdfs') return 'complete'
  if (!SECTION_ROOTS[sectionId]) return 'empty'
  const missing = missingFields.some((item) => FIELD_SECTION[String(item.field || '').split('.')[0]] === sectionId)
  if (missing) return sectionHasUserInput(sectionId, values) ? 'progress' : 'empty'
  return sectionHasAnswer(sectionId, values) ? 'complete' : 'empty'
}

const SECTION_STATUS_TEXT = {
  complete: 'הושלם',
  progress: 'בתהליך',
  empty: 'לא התחיל',
}

function SectionStatusMark({ status }) {
  if (status === 'complete') {
    return <span aria-hidden="true" className="text-sm font-bold leading-none text-brand">✓</span>
  }
  return (
    <span
      aria-hidden="true"
      className={`h-1.5 w-1.5 shrink-0 rounded-full ${status === 'progress' ? 'bg-amber-500' : 'bg-slate-300'}`}
    />
  )
}

function formatFileUpdated(iso) {
  const date = new Date(String(iso || ''))
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

/** Scroll inside the form pane only. Does not move the request list or the window. */
function scrollWithinForm(el, block) {
  scrollElementIntoView(el, { block: block === 'center' ? 'center' : 'start' })
}

function scrollToFormSection(id) {
  scrollWithinForm(document.getElementById(id), 'start')
}

/** Full-screen loading overlay with spinner and optional message. */
function LoadingOverlay({ message }) {
  if (!message) return null
  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-ink/40 backdrop-blur-sm" dir="rtl">
      <div className="mx-4 flex w-full max-w-xs flex-col items-center gap-4 rounded-2xl bg-white px-10 py-8 shadow-2xl">
        <svg className="h-10 w-10 animate-spin text-brand" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
        </svg>
        <p className="text-center text-sm font-semibold leading-relaxed text-ink">
          {typeof message === 'string' ? <MondayText>{message}</MondayText> : message}
        </p>
      </div>
    </div>
  )
}

const COUNTRY_CODES = [
  { code: '972', flag: '🇮🇱', name: 'Israel' },
  { code: '1', flag: '🇺🇸', name: 'USA / Canada' },
  { code: '44', flag: '🇬🇧', name: 'UK' },
  { code: '49', flag: '🇩🇪', name: 'Germany' },
  { code: '33', flag: '🇫🇷', name: 'France' },
  { code: '39', flag: '🇮🇹', name: 'Italy' },
  { code: '34', flag: '🇪🇸', name: 'Spain' },
  { code: '31', flag: '🇳🇱', name: 'Netherlands' },
  { code: '32', flag: '🇧🇪', name: 'Belgium' },
  { code: '41', flag: '🇨🇭', name: 'Switzerland' },
  { code: '43', flag: '🇦🇹', name: 'Austria' },
  { code: '46', flag: '🇸🇪', name: 'Sweden' },
  { code: '47', flag: '🇳🇴', name: 'Norway' },
  { code: '45', flag: '🇩🇰', name: 'Denmark' },
  { code: '358', flag: '🇫🇮', name: 'Finland' },
  { code: '48', flag: '🇵🇱', name: 'Poland' },
  { code: '420', flag: '🇨🇿', name: 'Czech Republic' },
  { code: '36', flag: '🇭🇺', name: 'Hungary' },
  { code: '40', flag: '🇷🇴', name: 'Romania' },
  { code: '30', flag: '🇬🇷', name: 'Greece' },
  { code: '351', flag: '🇵🇹', name: 'Portugal' },
  { code: '7', flag: '🇷🇺', name: 'Russia' },
  { code: '380', flag: '🇺🇦', name: 'Ukraine' },
  { code: '375', flag: '🇧🇾', name: 'Belarus' },
  { code: '90', flag: '🇹🇷', name: 'Turkey' },
  { code: '20', flag: '🇪🇬', name: 'Egypt' },
  { code: '27', flag: '🇿🇦', name: 'South Africa' },
  { code: '234', flag: '🇳🇬', name: 'Nigeria' },
  { code: '254', flag: '🇰🇪', name: 'Kenya' },
  { code: '212', flag: '🇲🇦', name: 'Morocco' },
  { code: '216', flag: '🇹🇳', name: 'Tunisia' },
  { code: '213', flag: '🇩🇿', name: 'Algeria' },
  { code: '218', flag: '🇱🇾', name: 'Libya' },
  { code: '249', flag: '🇸🇩', name: 'Sudan' },
  { code: '251', flag: '🇪🇹', name: 'Ethiopia' },
  { code: '233', flag: '🇬🇭', name: 'Ghana' },
  { code: '255', flag: '🇹🇿', name: 'Tanzania' },
  { code: '256', flag: '🇺🇬', name: 'Uganda' },
  { code: '260', flag: '🇿🇲', name: 'Zambia' },
  { code: '263', flag: '🇿🇼', name: 'Zimbabwe' },
  { code: '91', flag: '🇮🇳', name: 'India' },
  { code: '86', flag: '🇨🇳', name: 'China' },
  { code: '81', flag: '🇯🇵', name: 'Japan' },
  { code: '82', flag: '🇰🇷', name: 'South Korea' },
  { code: '65', flag: '🇸🇬', name: 'Singapore' },
  { code: '60', flag: '🇲🇾', name: 'Malaysia' },
  { code: '62', flag: '🇮🇩', name: 'Indonesia' },
  { code: '63', flag: '🇵🇭', name: 'Philippines' },
  { code: '66', flag: '🇹🇭', name: 'Thailand' },
  { code: '84', flag: '🇻🇳', name: 'Vietnam' },
  { code: '880', flag: '🇧🇩', name: 'Bangladesh' },
  { code: '92', flag: '🇵🇰', name: 'Pakistan' },
  { code: '94', flag: '🇱🇰', name: 'Sri Lanka' },
  { code: '977', flag: '🇳🇵', name: 'Nepal' },
  { code: '95', flag: '🇲🇲', name: 'Myanmar' },
  { code: '855', flag: '🇰🇭', name: 'Cambodia' },
  { code: '856', flag: '🇱🇦', name: 'Laos' },
  { code: '673', flag: '🇧🇳', name: 'Brunei' },
  { code: '975', flag: '🇧🇹', name: 'Bhutan' },
  { code: '960', flag: '🇲🇻', name: 'Maldives' },
  { code: '993', flag: '🇹🇲', name: 'Turkmenistan' },
  { code: '998', flag: '🇺🇿', name: 'Uzbekistan' },
  { code: '996', flag: '🇰🇬', name: 'Kyrgyzstan' },
  { code: '992', flag: '🇹🇯', name: 'Tajikistan' },
  { code: '7', flag: '🇰🇿', name: 'Kazakhstan' },
  { code: '994', flag: '🇦🇿', name: 'Azerbaijan' },
  { code: '995', flag: '🇬🇪', name: 'Georgia' },
  { code: '374', flag: '🇦🇲', name: 'Armenia' },
  { code: '98', flag: '🇮🇷', name: 'Iran' },
  { code: '964', flag: '🇮🇶', name: 'Iraq' },
  { code: '963', flag: '🇸🇾', name: 'Syria' },
  { code: '961', flag: '🇱🇧', name: 'Lebanon' },
  { code: '962', flag: '🇯🇴', name: 'Jordan' },
  { code: '966', flag: '🇸🇦', name: 'Saudi Arabia' },
  { code: '971', flag: '🇦🇪', name: 'UAE' },
  { code: '974', flag: '🇶🇦', name: 'Qatar' },
  { code: '973', flag: '🇧🇭', name: 'Bahrain' },
  { code: '968', flag: '🇴🇲', name: 'Oman' },
  { code: '967', flag: '🇾🇪', name: 'Yemen' },
  { code: '965', flag: '🇰🇼', name: 'Kuwait' },
  { code: '970', flag: '🇵🇸', name: 'Palestine' },
  { code: '52', flag: '🇲🇽', name: 'Mexico' },
  { code: '55', flag: '🇧🇷', name: 'Brazil' },
  { code: '54', flag: '🇦🇷', name: 'Argentina' },
  { code: '56', flag: '🇨🇱', name: 'Chile' },
  { code: '57', flag: '🇨🇴', name: 'Colombia' },
  { code: '51', flag: '🇵🇪', name: 'Peru' },
  { code: '58', flag: '🇻🇪', name: 'Venezuela' },
  { code: '593', flag: '🇪🇨', name: 'Ecuador' },
  { code: '591', flag: '🇧🇴', name: 'Bolivia' },
  { code: '595', flag: '🇵🇾', name: 'Paraguay' },
  { code: '598', flag: '🇺🇾', name: 'Uruguay' },
  { code: '61', flag: '🇦🇺', name: 'Australia' },
  { code: '64', flag: '🇳🇿', name: 'New Zealand' },
]

function translationReviewBlocksProgress(state) {
  const phase = state?.phase
  if (phase === 'invalid' || phase === 'error' || phase === 'timeout') return true
  return (state?.issues || []).some((issue) => issue?.severity !== 'warning')
}

const SENT_FILL_STATUSES = new Set([
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
  'finished_success',
  'finished_failure',
  'sent_to_monday',
])

function i94InputReady(fields) {
  if (!fields || typeof fields !== 'object') return false
  const pad = (n) => String(n ?? '').trim().padStart(2, '0')
  const year = String(fields.birthDateYear ?? '').trim()
  const okDate = /^\d{4}$/.test(year) && pad(fields.birthDateMonth) !== '00' && pad(fields.birthDateDay) !== '00'
  const first = String(fields.firstNameEnglish ?? '').trim() || String(fields.firstName ?? '').trim()
  const last = String(fields.lastNameEnglish ?? '').trim() || String(fields.lastName ?? '').trim()
  return Boolean(first && last && okDate && String(fields.passportId ?? '').trim() && String(fields.passportIssuingCountry ?? '').trim())
}

export default function DS160IsraelForm({
  initialBlob = null,
  initialBlobKey = null,
  formUUID = null,
  onExitToHome = null,
  exitInShell = false,
  onBindUnsavedCheck = null,
  onBindSave = null,
  onBindLeaveGuard = null,
  initialParentId = '',
  initialParentName = '',
  onOpenFamilyMember = null,
  onAddLinkedForm = null,
  guestMode = false,
  guestToken = '',
} = {}) {
  const { stages: flowStages, ready: flowConfigReady } = useFlowConfig()
  const flowStagesRef = useRef(flowStages)
  flowStagesRef.current = flowStages
  /** ISO date (YYYY-MM-DD) when this form session started; used for draft/S3 id, not user-editable. */
  const formStartedDateRef = useRef(new Date().toISOString().slice(0, 10))
  /** Canonical form UUID — set from prop or restored from blob. Used as S3 prefix and blob key. */
  const formUUIDRef = useRef(formUUID || '')
  /** Blob pathname this form was loaded from; used to overwrite the same file on re-save. */
  const loadedBlobKeyRef = useRef(/** @type {string | null} */ (initialBlobKey))
  const translationRef = useRef(normalizeStoredTranslation(initialBlob?.translation))
  const translationPersistedRef = useRef(!!translationRef.current)
  const [translationReady, setTranslationReady] = useState(!!translationRef.current)
  /** File signatures that already match the stored S3 object, so they do not change the translation fingerprint. */
  const cleanDocSigRef = useRef(/** @type {Record<string, string>} */ ({}))

  const { register, watch, getValues, setValue, reset, control, formState: { errors } } = useForm({
    defaultValues: {
      parentId: initialParentId || '',
      passportId: '',
      passportType: 'REGULAR',
      passportBookNumberDoesNotApply: true,
      passportIssuingCountry: 'Israel',
      passportIssuingState: '',
      passportIssuingStateNA: true,
      passportIssuingCity: '',
      passportIssuingAuthority: '',
      passportIssuingAuthorityNA: true,
      mailingAddressSame: 'yes',
      travelingAsGroup: 'no',
      otherPhonesLastFiveYears: 'no',
      otherEmailsLastFiveYears: 'no',
      firstName: '',
      lastName: '',
      firstNameEnglish: '',
      lastNameEnglish: '',
      sex: '',
      hadPreviousName: 'no',
      previousNames: [{ given: '', surname: '' }],
      hasTelecode: 'no',
      telecodes: [{ given: '', surname: '' }],

      nationality: '',
      hasForeignCitizenship: 'no',
      foreignNationalities: [{ country: '', hasForeignPassport: 'no', id: '' }],
      isPermanentResidentElsewhere: 'no',
      permanentResidencies: [{ country: '' }],
      socialSecurityNumber: '',
      taxpayerIDNumber: '',
      // legacy single-entry fields kept for backward compat
      foreignCitizenshipCountry: '',
      foreignCitizenshipId: '',
      visaClass: 'B1/B2 — תיירות ועסקים',
      travelingWithOthers: 'no',
      travelCompanions: [{ surname: '', givenName: '', relationship: '' }],
      visitedUSBefore: 'no',
      previousUSVisits: [{ arrivalDate: '', stayValue: '', stayUnit: '' }],
      hasESTAPermit: false,
      hadUSVisa: 'no',
      lastVisaIssueDate: '',
      lastVisaExpirationDate: '',
      visaIssuedInIsrael: 'yes',
      sameVisaType: 'yes',
      visaNumber: '',
      visaNumberDoNotKnow: false,
      visaNoCopyAvailable: false,
      visaWasCancelled: 'no',
      visaWasCancelledExplanation: '',
      visaLostOrStolen: 'no',
      visaLostOrStolenYear: '',
      visaLostOrStolenExplanation: '',
      tenPrinted: 'no',
      refusedOrDeniedUS: 'no',
      refusedOrDeniedExplanation: '',
      immigrantPetition: 'no',
      immigrantPetitionExplanation: '',
      fatherSurnames: '',
      fatherSurnamesDoNotKnow: false,
      fatherGivenNames: '',
      fatherGivenNamesDoNotKnow: false,
      fatherBirthDateDoNotKnow: false,
      fatherInUS: 'no',
      motherSurnames: '',
      motherSurnamesDoNotKnow: false,
      motherGivenNames: '',
      motherGivenNamesDoNotKnow: false,
      motherBirthDateDoNotKnow: false,
      motherInUS: 'no',
      hasOrganizations: 'no',
      hasSpecializedSkills: 'no',
      specializedSkillsDescription: '',
      organizations: [],
      // legacy kept for backward compat
      visaRefused: 'no',
      deniedEntryToUS: 'no',
      illegalStayInUS: 'no',
      illegalStayInUSExplanation: '',
      idNumberNA: false,
      birthState: '',
      deceasedSpouseSurname: '',
      deceasedSpouseGivenName: '',
      deceasedSpouseBirthCity: '',
      deceasedSpouseBirthCountry: '',
      appliedForGreenCard: 'no',
      hasSocialSecurityNumber: 'no',
      hasTaxpayerID: 'no',
      hasUSDriversLicense: 'no',
      usDriversLicenses: [{ number: '', numberDoNotKnow: false, state: '' }],
      passportExpirationNoExpiry: false,
      passportLostOrStolen: 'no',
      lostPassports: [{ number: '', numberDoNotKnow: false, country: '', explain: '' }],
      spouseSurnames: '',
      spouseGivenNames: '',
      spouseNationality: '',
      spouseBirthCity: '',
      spouseBirthCityDoNotKnow: false,
      spouseBirthCountry: '',
      spouseBirthCountryNA: false,
      spouseAddressType: '',
      spouseAddressStreet: '',
      spouseAddressStreet2: '',
      spouseAddressCity: '',
      spouseAddressState: '',
      spouseAddressStateDoesNotApply: true,
      spouseAddressZip: '',
      spouseAddressZipDoesNotApply: true,
      spouseAddressCountry: 'Israel',
      hasUSContact: 'yes',
      hasCloseRelativesInUS: 'no',
      hasOtherRelativesInUS: 'no',
      usRelatives: [{ surnames: '', givenNames: '', relationship: '', status: '' }],
      unemploymentReason: '',
      unemploymentReasonNA: true,
      jobTitle: '',
      employerStreet2: '',
      employerState: '',
      employerStateDoesNotApply: true,
      employerZip: '',
      employerZipDoesNotApply: true,
      employerCountry: 'Israel',
      monthlySalaryDoesNotApply: false,
      workedAnotherJobLast5Years: 'no',
      previousEmployments: [{ employerName: '', street: '', street2: '', city: '', state: '', stateDoesNotApply: true, zip: '', zipDoesNotApply: true, country: 'Israel', phone: '', jobTitle: '', supervisorSurnames: '', supervisorSurnamesDoNotKnow: false, supervisorGivenNames: '', supervisorGivenNamesDoNotKnow: false, dateFrom: '', dateTo: '', duties: '' }],
      attendedHighSchool: 'no',
      hasAcademicDegree: 'no',
      additionalDegrees: [],
      hasEducation: 'no',
      educationRecords: [{ institutionName: '', street: '', street2: '', city: '', state: '', stateDoesNotApply: true, zip: '', zipDoesNotApply: true, country: 'Israel', courseOfStudy: '', dateFrom: '', dateTo: '' }],
      additionalExSpouses: [],
      numberOfFormerSpouses: '',
      formerSpouses: [{ surnames: '', givenNames: '', nationality: '', birthCity: '', birthCityDoNotKnow: false, birthCountry: '', birthCountryNA: false, marriageDate: '', marriageEndDate: '', howEnded: 'Divorce Settlement', terminationCountry: 'Israel' }],
      logicalWarningsConfirmed: false,
      confirmedLogicalWarnings: [],
      hasClanOrTribe: 'no',
      clanOrTribeName: '',
      languagesList: [{ name: '' }],
      visitedAbroadLast5Years: 'no',
      countriesVisited: [{ country: '' }],
      servedInMilitary: 'no',
      militaryService: [{ country: 'Israel', branch: '', rank: '', specialty: '', specialtyNA: false, dateFrom: '', dateTo: '' }],
      militaryCountry: 'Israel',
      hasParamilitary: 'no',
      paramilitaryExplanation: '',
      communicableDisease: 'no',
      communicableDiseaseExplanation: '',
      mentalDisorder: 'no',
      mentalDisorderExplanation: '',
      drugAbuser: 'no',
      drugAbuserExplanation: '',
      withheldCustody: 'no',
      withheldCustodyExplanation: '',
      votedIllegally: 'no',
      votedIllegallyExplanation: '',
      renouncedCitizenship: 'no',
      renouncedCitizenshipExplanation: '',
      publicSchoolWithoutReimbursement: 'no',
      publicSchoolWithoutReimbursementExplanation: '',
      removalHearing: 'no',
      removalHearingExplanation: '',
      immigrationFraud: 'no',
      immigrationFraudExplanation: '',
      failedToAttendHearing: 'no',
      failedToAttendHearingExplanation: '',
      visaViolation: 'no',
      visaViolationExplanation: '',
      deportedFromCountry: 'no',
      deportedFromCountryExplanation: '',
      espionage: 'no',
      espionageExplanation: '',
      terroristActivities: 'no',
      terroristActivitiesExplanation: '',
      supportedTerrorists: 'no',
      supportedTerroristsExplanation: '',
      terroristMember: 'no',
      terroristMemberExplanation: '',
      spouseOfTerrorist: 'no',
      spouseOfTerroristExplanation: '',
      genocide: 'no',
      genocideExplanation: '',
      torture: 'no',
      tortureExplanation: '',
      extrajudicialKillings: 'no',
      extrajudicialKillingsExplanation: '',
      childSoldiers: 'no',
      childSoldiersExplanation: '',
      religiousFreedomViolations: 'no',
      religiousFreedomViolationsExplanation: '',
      populationControls: 'no',
      populationControlsExplanation: '',
      organTransplantation: 'no',
      organTransplantationExplanation: '',
      arrestedOrConvicted: 'no',
      arrestedOrConvictedExplanation: '',
      violatedControlledSubstances: 'no',
      violatedControlledSubstancesExplanation: '',
      engagedInProstitution: 'no',
      engagedInProstitutionExplanation: '',
      moneyLaundering: 'no',
      moneyLaunderingExplanation: '',
      humanTrafficking: 'no',
      humanTraffickingExplanation: '',
      aidedHumanTrafficking: 'no',
      aidedHumanTraffickingExplanation: '',
      spouseOfTrafficker: 'no',
      spouseOfTraffickerExplanation: '',
      hasSocialMedia: 'no',
      socialMediaAccounts: [{ platform: '', identifier: '' }],
      hasWebsiteContent: 'no',
      websiteContentList: [{ platform: '', identifier: '' }],
      interviewLocation: 'tel_aviv',
      languages: [],
      extraDocumentsNote: '',
      phoneCountryCode: '972',
      phoneNumber: '',
      workPhone: '',
      otherPhones: [{ number: '' }],
      otherEmails: [{ address: '' }],
      email: '',
      // home address extra fields
      addressStreet2: '',
      addressState: '',
      addressCountry: '',
      // mailing address full structure
      mailingStreet2: '',
      mailingState: '',
      mondayItemId: '',
      mondayItemUrl: '',
      mondayDs160PdfKeys: '',
      mondayTranslationFingerprint: '',
      hasExactAccommodationAddress: '',
      accommodationCityPreset: '',
      accommodationStreet1: '',
      accommodationStreet2: '',
      accommodationCity: '',
      accommodationState: '',
      accommodationStateNA: true,
      accommodationZip: '',
      accommodationZipNA: true,
      locationsToVisit: [{ location: '' }],
      plannedStayValue: '',
      plannedStayUnit: '',
      tripPayerType: 'SELF',
      // OTHER_PERSON fields
      tripPayerSurname: '',
      tripPayerGivenName: '',
      tripPayerPhone: '',
      tripPayerEmail: '',
      tripPayerEmailNA: true,
      tripPayerRelationship: '',
      tripPayerSameAddress: 'yes',
      tripPayerAddressStreet1: '',
      tripPayerAddressStreet2: '',
      tripPayerAddressCity: '',
      tripPayerAddressState: '',
      tripPayerAddressStateNA: true,
      tripPayerAddressZip: '',
      tripPayerAddressZipNA: true,
      tripPayerAddressCountry: '',
      // OTHER_COMPANY_ORGANIZATION fields
      tripPayerOrgName: '',
      tripPayerOrgRelationship: '',
      // legacy kept for backward compat
      selfPaying: 'yes',
      tripPayerFullName: '',
      tripPayerStreet: '',
      tripPayerCity: '',
      tripPayerCountry: '',
      contactSurnames: '',
      contactGivenNames: '',
      contactNameDoNotKnow: false,
      contactOrganization: '',
      contactOrganizationDoNotKnow: false,
      contactStreet: '',
      contactStreet2: '',
      contactCity: '',
      contactState: '',
      contactZip: '',
      contactZipNA: true,
      contactPhone: '',
      contactEmail: '',
      contactEmailDoesNotApply: false,
      arrivalFlight: '',
      arrivalFlightNA: true,
      departureFlight: '',
      departureFlightNA: true,
      jobDuties: '',
      studentLevel: '',
      studentDegree: '',
      studentMonthlyIncome: '',
      studentMonthlyIncomeNA: true,
    },
  })

  const addressLookupHints = usePortalAddressLookups({ control, getValues, setValue })

  const { fields: travelCompanionFields, append: appendTravelCompanion, remove: removeTravelCompanion } =
    useFieldArray({
      control,
      name: 'travelCompanions',
    })

  const { fields: previousVisitFields, append: appendPreviousVisit, remove: removePreviousVisit } =
    useFieldArray({
      control,
      name: 'previousUSVisits',
    })

  const { fields: usRelativeFields, append: appendUSRelative, remove: removeUSRelative } =
    useFieldArray({
      control,
      name: 'usRelatives',
    })

  const { fields: additionalDegreeFields, append: appendAdditionalDegree, remove: removeAdditionalDegree } =
    useFieldArray({
      control,
      name: 'additionalDegrees',
    })

  const { fields: additionalExSpouseFields, append: appendAdditionalExSpouse, remove: removeAdditionalExSpouse } =
    useFieldArray({
      control,
      name: 'additionalExSpouses',
    })

  const { fields: formerSpouseFields, append: appendFormerSpouse, remove: removeFormerSpouse } =
    useFieldArray({
      control,
      name: 'formerSpouses',
    })

  const { fields: organizationFields, append: appendOrganization, remove: removeOrganization } =
    useFieldArray({
      control,
      name: 'organizations',
    })

  const { fields: locationFields, append: appendLocation, remove: removeLocation } =
    useFieldArray({
      control,
      name: 'locationsToVisit',
    })

  const { fields: otherPhoneFields, append: appendOtherPhone, remove: removeOtherPhone } =
    useFieldArray({ control, name: 'otherPhones' })

  const { fields: otherEmailFields, append: appendOtherEmail, remove: removeOtherEmail } =
    useFieldArray({ control, name: 'otherEmails' })

  const { fields: socialMediaAccountFields, append: appendSocialMediaAccount, remove: removeSocialMediaAccount } =
    useFieldArray({ control, name: 'socialMediaAccounts' })

  const { fields: websiteContentFields, append: appendWebsiteContent, remove: removeWebsiteContent } =
    useFieldArray({ control, name: 'websiteContentList' })

  const { fields: previousNameFields, append: appendPreviousName, remove: removePreviousName } =
    useFieldArray({
      control,
      name: 'previousNames',
    })

  const { fields: telecodeFields, append: appendTelecode, remove: removeTelecode } =
    useFieldArray({
      control,
      name: 'telecodes',
    })

  const { fields: foreignNationalityFields, append: appendForeignNationality, remove: removeForeignNationality } =
    useFieldArray({
      control,
      name: 'foreignNationalities',
    })

  const { fields: permanentResidencyFields, append: appendPermanentResidency, remove: removePermanentResidency } =
    useFieldArray({
      control,
      name: 'permanentResidencies',
    })

  const { fields: usDriversLicenseFields, append: appendUSDriversLicense, remove: removeUSDriversLicense } =
    useFieldArray({
      control,
      name: 'usDriversLicenses',
    })

  const { fields: lostPassportFields, append: appendLostPassport, remove: removeLostPassport } =
    useFieldArray({
      control,
      name: 'lostPassports',
    })

  const { fields: previousEmploymentFields, append: appendPreviousEmployment, remove: removePreviousEmployment } =
    useFieldArray({
      control,
      name: 'previousEmployments',
    })

  const { fields: educationRecordFields, append: appendEducationRecord, remove: removeEducationRecord } =
    useFieldArray({
      control,
      name: 'educationRecords',
    })

  const { fields: languagesListFields, append: appendLanguage, remove: removeLanguage } =
    useFieldArray({ control, name: 'languagesList' })

  const { fields: countriesVisitedFields, append: appendCountryVisited, remove: removeCountryVisited } =
    useFieldArray({ control, name: 'countriesVisited' })

  const { fields: militaryServiceFields, append: appendMilitaryService, remove: removeMilitaryService } =
    useFieldArray({ control, name: 'militaryService' })

  const passportIdWatch = watch('passportId')
  const passportScanWatch = watch('passportScan')
  const existingVisaScanWatch = watch('existingVisaScan')
  const socialSecurityScanWatch = watch('socialSecurityScan')
  const americanLicenseScanWatch = watch('americanLicenseScan')
  const extraDocumentScan1Watch = watch('extraDocumentScan1')
  const extraDocumentScan2Watch = watch('extraDocumentScan2')
  const extraDocumentScan3Watch = watch('extraDocumentScan3')
  const formId = useMemo(
    () => buildFormId(passportIdWatch, formStartedDateRef.current),
    [passportIdWatch],
  )
  /** Storage key: UUID if available, else passport-based id, else 'incomplete' */
  const storageFormId = useMemo(
    () => formUUIDRef.current || formId || 'incomplete',
    [formId],
  )
  const [asyncFlow, setAsyncFlow] = useState({ phase: 'idle', message: '' })
  const [savedAtDate, setSavedAtDate] = useState(() => (
    initialBlob?.updatedAt ? new Date(initialBlob.updatedAt) : null
  ))
  const [savePhase, setSavePhase] = useState(() => (initialBlob?.updatedAt ? 'saved' : 'idle'))
  const [submittedAt, setSubmittedAt] = useState(() => (
    initialBlob?.execution?.submittedAt ? new Date(initialBlob.execution.submittedAt) : null
  ))
  const [pendingSubmit, setPendingSubmit] = useState(false)
  const saveLockRef = useRef(false)
  const saveWaitRef = useRef(Promise.resolve())
  const executionRef = useRef(
    initialBlob?.execution && typeof initialBlob.execution.snapshot === 'string'
      ? initialBlob.execution
      : null,
  )
  const baselineRef = useRef(/** @type {string | null} */ (null))
  const leaveResolverRef = useRef(/** @type {((allowed: boolean) => void) | null} */ (null))
  const [leavePromptOpen, setLeavePromptOpen] = useState(false)
  const [intakeTranslateMode, setIntakeTranslateMode] = useState('')
  const intakeTranslateModeRef = useRef('')
  const rewriteIntakeInBrowser = translatorRewritesIntake(intakeTranslateMode)
  const [submittedPdfs, setSubmittedPdfs] = useState(
    () => submittedPdfsFromDocuments(initialBlob?.s3Documents, formUUID || ''),
  )
  const [downloadingPdfField, setDownloadingPdfField] = useState('')
  const [submittedPdfMonday, setSubmittedPdfMonday] = useState({ status: '', itemId: '', message: '' })
  const [mondayPdfRetry, setMondayPdfRetry] = useState(0)
  const mondayPdfAttemptRef = useRef('')
  const mondayPdfForceRef = useRef(false)
  const [applicantStatus, setApplicantStatusState] = useState('draft')
  const [applicantDetail, setApplicantDetail] = useState('')
  const [signupStatus, setSignupStatus] = useState('')
  const [signupDetail, setSignupDetail] = useState('')
  const [paymentStatus, setPaymentStatus] = useState('')
  const [paymentDetail, setPaymentDetail] = useState('')
  const [i94RunStatus, setI94RunStatus] = useState('')
  const [i94RunDetail, setI94RunDetail] = useState('')
  const [i94StatusKnown, setI94StatusKnown] = useState(false)
  const [i94InputsSettled, setI94InputsSettled] = useState(false)
  const [i94RawChecked, setI94RawChecked] = useState(false)
  const [i94ArmTick, setI94ArmTick] = useState(0)
  const [rerunBusy, setRerunBusy] = useState(false)
  const applicantStatusAtRef = useRef('')
  const signupStatusAtRef = useRef('')
  const paymentStatusAtRef = useRef('')
  const i94StatusAtRef = useRef('')
  const i94ResultAppliedRef = useRef('')
  const i94LoadKeyRef = useRef(undefined)
  const i94LoadedReadyRef = useRef(false)
  const i94BaselineSetRef = useRef(false)
  const i94PrevReadyRef = useRef(false)
  const i94ArmRef = useRef(false)
  const i94RawOnFileRef = useRef(false)

  function applyApplicantStatus(next, at, detail = '') {
    const status = String(next || '').trim()
    if (!status) return
    if (at && applicantStatusAtRef.current && String(at) < applicantStatusAtRef.current) return
    if (at) applicantStatusAtRef.current = String(at)
    setApplicantStatusState(status)
    setApplicantDetail(status === 'finished_failure' ? String(detail || '') : '')
  }

  function applySignupStatus(next, at, detail = '') {
    const status = String(next || '').trim()
    if (!status) return
    if (at && signupStatusAtRef.current && String(at) < signupStatusAtRef.current) return
    if (at) signupStatusAtRef.current = String(at)
    setSignupStatus(status)
    setSignupDetail(status === 'finished_failure' ? String(detail || '') : '')
  }

  function applyPaymentStatus(next, at, detail = '') {
    const status = String(next || '').trim()
    if (!status) return
    if (at && paymentStatusAtRef.current && String(at) < paymentStatusAtRef.current) return
    if (at) paymentStatusAtRef.current = String(at)
    setPaymentStatus(status)
    setPaymentDetail(status === 'finished_failure' ? String(detail || '') : '')
  }

  function applyI94Run(next, at, detail = '') {
    const status = String(next || '').trim()
    if (!status) return
    if (at && i94StatusAtRef.current && String(at) < i94StatusAtRef.current) return
    if (at) i94StatusAtRef.current = String(at)
    setI94RunStatus(status)
    setI94RunDetail(status === 'finished_failure' ? String(detail || '') : '')
  }

  useEffect(() => {
    let cancelled = false
    fetchDs160TranslateMode()
      .then((mode) => {
        if (cancelled) return
        intakeTranslateModeRef.current = mode
        setIntakeTranslateMode(mode)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function currentTranslateMode() {
    const known = intakeTranslateModeRef.current
    if (known === 'openai' || known === 'routine') return known
    const mode = await fetchDs160TranslateMode()
    intakeTranslateModeRef.current = mode
    setIntakeTranslateMode(mode)
    return mode
  }

  useEffect(() => {
    if (guestMode) return undefined
    const formKey = formUUIDRef.current || storageFormId
    if (!formKey || formKey === 'incomplete') return undefined
    let cancelled = false
    async function tick() {
      try {
        const row = await fetchFillStatus(formKey)
        if (cancelled) return
        setI94StatusKnown(true)
        if (row?.fillStatus) {
          applyApplicantStatus(row.fillStatus, row.fillStatusAt, row.fillDetail)
          applySignupStatus(row.signupStatus, row.signupStatusAt, row.signupDetail)
          applyPaymentStatus(row.paymentStatus, row.paymentStatusAt, row.paymentDetail)
        }
        if (row?.i94Status) {
          applyI94Run(row.i94Status, row.i94StatusAt, row.i94Detail)
          if (row.i94Status === 'finished_success') void applyStoredI94Result(formKey, row.i94StatusAt)
        }
      } catch {
        /* status poll is best-effort */
      }
    }
    tick()
    const timer = setInterval(tick, 8000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [storageFormId, guestMode])

  useEffect(() => {
    if (guestMode || hydratingRef.current) return
    if (!SENT_FILL_STATUSES.has(applicantStatus)) return
    if (executionRef.current?.submittedAt) return
    if (!baselineRef.current || lastSavedSnapshotRef.current !== baselineRef.current) return
    const at = applicantStatusAtRef.current || new Date().toISOString()
    executionRef.current = { submittedAt: at, snapshot: baselineRef.current }
    setSubmittedAt(new Date(at))
    setPendingSubmit(false)
  }, [applicantStatus, guestMode])

  const parentIdWatch = watch('parentId')
  const [familyMembers, setFamilyMembers] = useState([])
  const linkedToParent = String(parentIdWatch || '').trim()
  const parentLinkName = linkedToParent
    ? (initialParentName || familyMembers.find((member) => member.formId === linkedToParent)?.displayName || '')
    : ''

  useEffect(() => {
    if (!linkedToParent) return undefined
    const timer = window.setTimeout(() => {
      document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [linkedToParent])

  useEffect(() => {
    const selfId = String(formUUID || '').trim()
    const parentId = String(parentIdWatch || '').trim()
    const groupId = parentId || selfId
    if (guestMode || !groupId) {
      setFamilyMembers([])
      return undefined
    }
    let cancelled = false
    async function loadFamily() {
      try {
        const data = await listFormBlobsFromApi()
        if (cancelled) return
        const forms = Array.isArray(data.forms) ? data.forms : []
        const parent = forms.find((form) => form.formId === groupId)
        if (!parent || String(parent.parentId || '').trim()) {
          setFamilyMembers([])
          return
        }
        const members = [
          parent,
          ...forms.filter((form) => form.formId !== groupId && String(form.parentId || '').trim() === groupId),
        ]
        setFamilyMembers(members.length > 1 ? members : [])
      } catch {
        if (!cancelled) setFamilyMembers([])
      }
    }
    loadFamily()
    window.addEventListener('ds160-forms-changed', loadFamily)
    return () => {
      cancelled = true
      window.removeEventListener('ds160-forms-changed', loadFamily)
    }
  }, [parentIdWatch, formUUID])

  const [passportOcr, setPassportOcr] = useState({ status: 'idle', message: '' })
  const [foreignPassportOcr, setForeignPassportOcr] = useState({}) // keyed by index
  const [socialSecurityOcr, setSocialSecurityOcr] = useState({ status: 'idle', message: '' })
  const [securitySectionOpen, setSecuritySectionOpen] = useState(false)
  const [missingViewOpen, setMissingViewOpen] = useState(false)
  const [missingFocusField, setMissingFocusField] = useState('')
  const WORK_OCCUPATIONS = ['AGRICULTURE','ARTIST/PERFORMER','BUSINESS','COMMUNICATIONS','COMPUTER SCIENCE','CULINARY/FOOD SERVICES','EDUCATION','ENGINEERING','GOVERNMENT','LEGAL PROFESSION','MEDICAL/HEALTH','MILITARY','NATURAL SCIENCE','PHYSICAL SCIENCES','RELIGIOUS VOCATION','RESEARCH','SOCIAL SCIENCE','OTHER']
  const watchedCurrentOccupation = watch('currentOccupation')
  const [occupationCategory, setOccupationCategory] = useState(() =>
    WORK_OCCUPATIONS.includes(watchedCurrentOccupation) ? '__WORKING__' : (watchedCurrentOccupation || '')
  )
  // currentOccupation can arrive after mount (draft load / copy from another form),
  // so keep the category select in sync. An empty value is left alone because the
  // user may have picked "עובד/ת" without choosing a work field yet.
  useEffect(() => {
    if (!watchedCurrentOccupation) return
    setOccupationCategory(
      WORK_OCCUPATIONS.includes(watchedCurrentOccupation) ? '__WORKING__' : watchedCurrentOccupation
    )
  }, [watchedCurrentOccupation])
  const [usLicenseOcr, setUsLicenseOcr] = useState({ status: 'idle', message: '' })
  const [previousVisaOcr, setPreviousVisaOcr] = useState({ status: 'idle', message: '' })
  const [docPanels, setDocPanels] = useState({})
  const docApplyRef = useRef({})
  const roundStartedAtRef = useRef(String(initialBlob?.roundStartedAt || ''))
  const [submissions, setSubmissions] = useState(() => deriveSubmissions(initialBlob, {
    fillStatus: initialBlob?.fillStatus,
    ds160FilledAt: effectiveDs160FilledAt({
      ds160FilledAt: initialBlob?.ds160FilledAt,
      roundStartedAt: roundStartedAtRef.current,
    }),
  }))
  const submissionsRef = useRef(submissions)
  submissionsRef.current = submissions
  const submissionBaselineRef = useRef(submissions.length ? (submissions[submissions.length - 1].snapshot || null) : null)
  const [returnMode, setReturnMode] = useState(
    officialSubmissions(submissions).length && !roundStartedAtRef.current ? 'choose' : 'edit',
  )
  const [previousSubmissionsOpen, setPreviousSubmissionsOpen] = useState(false)
  const [newSubmissionBusy, setNewSubmissionBusy] = useState(false)
  const [baselineVersion, setBaselineVersion] = useState(0)
  const [formReadyTick, setFormReadyTick] = useState(0)
  const [i94State, setI94State] = useState({ status: 'idle', error: '', data: null })
  const i94AutoRanRef = useRef(false)
  const [translateUi, setTranslateUi] = useState({
    open: false,
    text: '',
    loading: false,
    error: '',
    attachmentLabels: /** @type {string[]} */ ([]),
    pdfBase64: '',
    phase: '',
    issues: /** @type {{ field?: string, label?: string, severity?: string, message?: string }[]} */ ([]),
    warnings: /** @type {{ field?: string, label?: string, severity?: string, message?: string }[]} */ ([]),
    jobId: '',
    pdfUrl: '',
    fileName: '',
    pdfStatus: '',
    mondayUpload: '',
    mondayUploadError: '',
    detail: '',
  })
  const translatePollRef = useRef(0)
  const translateDismissedRef = useRef(false)
  const mondayAfterApprovalRef = useRef(false)
  const officialFillSentRef = useRef(false)
  const mondayUploadFlightRef = useRef(false)
  const rememberedTranslateJobRef = useRef('')
  const translationAwaitingRef = useRef(null)
  const pendingFillAfterTranslationRef = useRef(false)
  const translatePollApiRef = useRef({ apply: () => {}, start: () => {}, stop: () => {} })
  const [grokFillBusy, setGrokFillBusy] = useState(false)
  const [grokFillNote, setGrokFillNote] = useState('')
  const [grokFillFailed, setGrokFillFailed] = useState(false)

  /** Monday.com multi-step UI state (search → confirm → upload). */
  const [mondayUi, setMondayUi] = useState({
    // search phase
    searching: false,
    searchError: '',
    /** @type {{ itemId: string, itemName: string } | 'not_found' | null} */
    searchResult: null,
    // upload phase
    uploading: false,
    uploadError: '',
    uploadSuccess: false,
    uploadItemId: '',
    uploadItemUrl: '',
    uploadIsNew: false,
  })

  /** Reset Monday UI to initial state (called on modal close / new translation). */
  function resetMondayUi() {
    setMondayUi({
      searching: false, searchError: '', searchResult: null,
      uploading: false, uploadError: '', uploadSuccess: false,
      uploadItemId: '', uploadItemUrl: '', uploadIsNew: false,
    })
  }

  function beginDocumentCheck(documentKey, title, file) {
    docApplyRef.current[documentKey] = null
    setDocPanels((prev) => ({
      ...prev,
      [documentKey]: {
        title,
        file,
        rows: [],
        values: {},
        notice: '',
        loading: true,
        verified: false,
        open: true,
      },
    }))
    setValue(`ocrReviews.${documentKey}`, {
      status: 'pending',
      reviewedAt: '',
    }, { shouldDirty: true })
  }

  function openDocumentCheck({
    documentKey,
    title,
    file,
    first,
    fields,
    apply,
    setStatus,
  }) {
    const comparison = compareOcrPasses(first, first, fields, [])
    const rows = presentReviewRows(comparison.rows)
    docApplyRef.current[documentKey] = {
      apply,
      setStatus,
      first,
      reasons: comparison.reasons,
    }
    setDocPanels((prev) => ({
      ...prev,
      [documentKey]: {
        title,
        file: file || prev[documentKey]?.file || null,
        rows,
        values: { ...comparison.approved },
        notice: mismatchNotice(comparison.rows),
        loading: false,
        verified: false,
        open: true,
      },
    }))
    setValue(`ocrReviews.${documentKey}`, {
      status: 'pending',
      pass1: first,
      pass2: first,
      reasons: comparison.reasons,
      pendingValues: comparison.approved,
      reviewedAt: '',
    }, { shouldDirty: true })
    setStatus('בדקו את הפרטים ואשרו אותם.')
    window.setTimeout(() => {
      scrollElementIntoView(document.getElementById(`document-check-${documentKey}`), { block: 'center', mark: true, focus: true })
    }, 60)
  }

  function failDocumentCheck(documentKey) {
    setDocPanels((prev) => {
      const panel = prev[documentKey]
      if (!panel) return prev
      return { ...prev, [documentKey]: { ...panel, loading: false, open: false, verified: false } }
    })
    setValue(`ocrReviews.${documentKey}`, {
      status: 'extract_failed',
      reviewedAt: '',
    }, { shouldDirty: true })
  }

  function updateDocumentValue(documentKey, fieldKey, value) {
    setDocPanels((prev) => {
      const panel = prev[documentKey]
      if (!panel) return prev
      return {
        ...prev,
        [documentKey]: { ...panel, values: { ...panel.values, [fieldKey]: value } },
      }
    })
  }

  function approveDocument(documentKey) {
    const panel = docPanels[documentKey]
    const handlers = docApplyRef.current[documentKey]
    if (!panel || panel.loading || !handlers?.apply) return
    handlers.apply(panel.values)
    setValue(`ocrReviews.${documentKey}`, {
      status: 'verified',
      pass1: handlers.first,
      pass2: handlers.first,
      reasons: handlers.reasons,
      approved: panel.values,
      reviewedAt: new Date().toISOString(),
    }, { shouldDirty: true })
    handlers.setStatus('הפרטים אושרו והועתקו לטופס.')
    setDocPanels((prev) => ({
      ...prev,
      [documentKey]: prev[documentKey] ? { ...prev[documentKey], verified: true, open: false } : prev[documentKey],
    }))
  }

  function reopenDocument(documentKey) {
    const current = getValues(`ocrReviews.${documentKey}`) || {}
    setValue(`ocrReviews.${documentKey}`, { ...current, status: 'pending' }, { shouldDirty: true })
    setDocPanels((prev) => {
      const panel = prev[documentKey]
      if (!panel) return prev
      return { ...prev, [documentKey]: { ...panel, open: true, verified: false } }
    })
  }

  function renderDocumentCheck(documentKey) {
    const panel = docPanels[documentKey]
    if (!panel) return null
    if (panel.verified && !panel.open) {
      return (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-brand/20 bg-brand-soft px-3 py-2 text-sm">
          <span className="font-medium text-brand-dark">הפרטים אושרו</span>
          <button type="button" onClick={() => reopenDocument(documentKey)} className="font-semibold text-brand-dark underline decoration-brand/30">
            עריכת הפרטים
          </button>
        </div>
      )
    }
    if (!panel.open) return null
    return (
      <DocumentVerificationPanel
        documentKey={documentKey}
        title={panel.title}
        file={panel.file}
        rows={panel.rows}
        values={panel.values}
        loading={panel.loading}
        notice={panel.notice}
        onValue={(fieldKey, value) => updateDocumentValue(documentKey, fieldKey, value)}
        onApprove={() => approveDocument(documentKey)}
      />
    )
  }

  useEffect(() => {
    if (submissionsRef.current.length) return
    const derived = deriveSubmissions(initialBlob, {
      fillStatus: applicantStatus || initialBlob?.fillStatus,
      ds160FilledAt: effectiveDs160FilledAt({
        ds160FilledAt: initialBlob?.ds160FilledAt,
        roundStartedAt: roundStartedAtRef.current || initialBlob?.roundStartedAt,
      }),
      hasTranslation: translationReady,
    })
    if (!derived.length) return
    submissionsRef.current = derived
    setSubmissions(derived)
    setReturnMode((mode) => (mode === 'edit' && officialSubmissions(derived).length ? 'choose' : mode))
  }, [initialBlob, applicantStatus, translationReady])

  useEffect(() => {
    if (!previousSubmissionsOpen) return undefined
    function onKey(event) {
      if (event.key === 'Escape') setPreviousSubmissionsOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [previousSubmissionsOpen])

  useEffect(() => {
    if (!officialDs160Complete({
      fillStatus: applicantStatus,
      ds160FilledAt: effectiveDs160FilledAt({
        ds160FilledAt: initialBlob?.ds160FilledAt,
        roundStartedAt: roundStartedAtRef.current || initialBlob?.roundStartedAt,
      }),
    })) return
    setSubmissions((current) => {
      const next = markLatestOfficialDs160(current)
      if (next === current) return current
      submissionsRef.current = next
      return next
    })
  }, [applicantStatus, initialBlob])

  useEffect(() => {
    if (!formReadyTick || !submissionsRef.current.length) return
    const current = submissionsRef.current
    const last = current[current.length - 1]
    if (last?.snapshot) {
      if (!submissionBaselineRef.current) submissionBaselineRef.current = last.snapshot
      return
    }
    if (submissionBaselineRef.current) return
    const { data } = serializeFormValuesForJson(getValues())
    const snapshot = comparableSnapshot(data)
    submissionBaselineRef.current = snapshot
    const next = current.map((row, index) => (
      index === current.length - 1 ? { ...row, snapshot } : row
    ))
    submissionsRef.current = next
    setSubmissions(next)
    setBaselineVersion((version) => version + 1)
  }, [formReadyTick, submissions, getValues])

  /** Fields that failed the "translate" pre-flight validation (Set of field names). */
  const [errorsRevealed, setErrorsRevealed] = useState(false)
  const touchedFieldsRef = useRef(/** @type {Set<string>} */ (new Set()))
  const [touchedVersion, setTouchedVersion] = useState(0)

  /** JSON snapshot of non-file form values at the time of last successful save (or initial load). */
  const lastSavedSnapshotRef = useRef(/** @type {string | null} */ (null))
  const userEditedRef = useRef(false)
  const editGestureAtRef = useRef(0)
  const hydratingRef = useRef(true)

  const [showExitConfirm, setShowExitConfirm] = useState(false)
  const [exitSaving, setExitSaving] = useState(false)
  const [exitSaveError, setExitSaveError] = useState('')

  function getSerializableSnapshot() {
    const { data } = serializeFormValuesForJson(getValues())
    return JSON.stringify(data)
  }

  function captureCleanSnapshot() {
    const snapshot = getSerializableSnapshot()
    lastSavedSnapshotRef.current = snapshot
    if (!userEditedRef.current) {
      baselineRef.current = snapshot
      if (executionRef.current?.submittedAt) {
        executionRef.current = { ...executionRef.current, snapshot }
      }
    } else if (!baselineRef.current) {
      baselineRef.current = snapshot
    }
  }

  function acceptLoadedSnapshot() {
    captureCleanSnapshot()
    setPendingSubmit(false)
  }

  function syncPendingSubmit() {
    if (hydratingRef.current) {
      setPendingSubmit(false)
      return false
    }
    const currentSnapshot = getSerializableSnapshot()
    const kind = snapshotChangeKind({
      edited: userEditedRef.current,
      gestureAt: editGestureAtRef.current,
      now: Date.now(),
      baseline: baselineRef.current,
      current: currentSnapshot,
    })
    if (kind === 'automatic') {
      acceptLoadedSnapshot()
      return false
    }
    if (kind === 'user') userEditedRef.current = true
    const pending = hasUnsubmittedExecution({
      savedSnapshot: lastSavedSnapshotRef.current,
      baselineSnapshot: baselineRef.current,
      submittedSnapshot: executionRef.current?.snapshot || null,
      currentSnapshot,
      edited: userEditedRef.current,
    })
    setPendingSubmit((current) => (current === pending ? current : pending))
    return pending
  }

  function noteQuestionnaireActivity(event) {
    const target = event.target
    let control = ''
    if (target && typeof target.closest === 'function') {
      const field = target.closest('input, textarea, select')
      if (field && typeof field.tagName === 'string') control = field.tagName.toLowerCase()
      else if (target.closest('button')) control = 'button'
      else if (target.closest('li, [role="option"]')) control = 'option'
    }
    const action = questionnaireEditAction(event.type, control)
    if (action === 'ignore' || hydratingRef.current) return
    if (action === 'edited') userEditedRef.current = true
    if (action === 'gesture') editGestureAtRef.current = Date.now()
  }

  function recordExecution() {
    const now = new Date()
    const snapshot = getSerializableSnapshot()
    executionRef.current = { submittedAt: now.toISOString(), snapshot }
    baselineRef.current = snapshot
    userEditedRef.current = false
    editGestureAtRef.current = 0
    setSubmittedAt(now)
    setPendingSubmit(false)
  }

  function hasUnsavedChanges() {
    if (hydratingRef.current) return false
    if (lastSavedSnapshotRef.current === null) return false
    return lastSavedSnapshotRef.current !== getSerializableSnapshot()
  }
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges)
  hasUnsavedChangesRef.current = hasUnsavedChanges
  const onSaveDraftRef = useRef(async () => false)

  useEffect(() => {
    if (typeof onBindUnsavedCheck !== 'function') return undefined
    onBindUnsavedCheck(() => hasUnsavedChangesRef.current())
    return () => onBindUnsavedCheck(() => false)
  }, [onBindUnsavedCheck])

  useEffect(() => {
    if (typeof onBindSave !== 'function') return undefined
    onBindSave(async (options) => {
      if (hydratingRef.current && !options?.force) return true
      if (!options?.force && !hasUnsavedChangesRef.current()) return true
      return onSaveDraftRef.current()
    })
    return () => onBindSave(async () => true)
  }, [onBindSave])

  const askLeaveConfirmationRef = useRef(async () => true)
  askLeaveConfirmationRef.current = () => {
    if (hydratingRef.current || !syncPendingSubmit()) return Promise.resolve(true)
    return new Promise((resolve) => {
      leaveResolverRef.current = resolve
      setLeavePromptOpen(true)
    })
  }

  useEffect(() => {
    if (typeof onBindLeaveGuard !== 'function') return undefined
    onBindLeaveGuard(() => askLeaveConfirmationRef.current())
    return () => onBindLeaveGuard(async () => true)
  }, [onBindLeaveGuard])

  useEffect(() => {
    function onBeforeUnload(event) {
      if (hydratingRef.current || !syncPendingSubmit()) return
      event.preventDefault()
      event.returnValue = 'השינויים נשמרו, אבל עדיין לא נשלחו לביצוע. להמשיך בלי לשלוח?'
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  /** Latest uploaded S3 keys per field — sent with translate so server can fetch bytes for GPT + PDF appendix. */
  const s3DocumentsRef = useRef(/** @type {{ field: string, key: string, bucket?: string }[]} */ ([]))
  const removedDocumentFieldsRef = useRef(/** @type {Set<string>} */ (new Set()))
  const documentEpochRef = useRef(/** @type {Record<string, number>} */ ({}))

  function documentEpoch(fieldName) {
    return documentEpochRef.current[fieldName] || 0
  }

  function bumpDocumentEpoch(fieldName) {
    const next = documentEpoch(fieldName) + 1
    documentEpochRef.current[fieldName] = next
    return next
  }

  function documentEpochMatches(fieldName, epoch) {
    return epoch == null || documentEpoch(fieldName) === epoch
  }

  useEffect(() => {
    const docs = initialBlob?.s3Documents
    removedDocumentFieldsRef.current = new Set()
    documentEpochRef.current = {}
    if (Array.isArray(docs) && docs.length > 0) {
      s3DocumentsRef.current = mergeS3DocumentsByField([], docs)
    } else if (initialBlobKey != null && initialBlob != null && (!Array.isArray(docs) || docs.length === 0)) {
      s3DocumentsRef.current = []
    }
  }, [initialBlobKey, initialBlob])

  useEffect(() => {
    hydratingRef.current = true
    if (i94LoadKeyRef.current !== initialBlobKey) {
      i94LoadKeyRef.current = initialBlobKey
      i94BaselineSetRef.current = false
      i94PrevReadyRef.current = false
      i94ArmRef.current = false
      i94AutoRanRef.current = false
      i94RawOnFileRef.current = false
      setI94InputsSettled(false)
      setI94RawChecked(false)
    }
    i94LoadedReadyRef.current = i94InputReady(initialBlob?.data)
    if (!initialBlob?.data || typeof initialBlob.data !== 'object') {
      captureCleanSnapshot()
      const emptyTimer = window.setTimeout(() => {
        captureCleanSnapshot()
        hydratingRef.current = false
        syncPendingSubmit()
        setI94InputsSettled(true)
        setFormReadyTick((tick) => tick + 1)
      }, 750)
      return () => window.clearTimeout(emptyTimer)
    }
    const {
      passportDate: _omitBlobPd,
      usSocialSecurityNumber: legacySocialSecurityNumber,
      usTaxpayerId: legacyTaxpayerIDNumber,
      criminalRecord: legacyCriminalRecord,
      criminalRecordExplanation: legacyCriminalRecordExplanation,
      ...data
    } = initialBlob.data
    // Restore the original formStartedDate so re-saves overwrite the same blob filename.
    if (typeof data.formStartedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.formStartedDate)) {
      formStartedDateRef.current = data.formStartedDate
    }
    // Restore UUID so S3/blob saves use the same key
    if (typeof data.formUUID === 'string' && data.formUUID.trim()) {
      formUUIDRef.current = data.formUUID.trim()
    }
    const companions =
      Array.isArray(data.travelCompanions) && data.travelCompanions.length > 0
        ? data.travelCompanions
        : [{ surname: '', givenName: '', relationship: '' }]
    // Convert legacy string previousUSVisits to array format
    let restoredVisits = data.previousUSVisits
    if (typeof restoredVisits === 'string') {
      restoredVisits = restoredVisits.split('\n').filter(Boolean).map((v) => ({ arrivalDate: v, stayValue: '', stayUnit: '' }))
    }
    if (!Array.isArray(restoredVisits) || restoredVisits.length === 0) {
      restoredVisits = [{ arrivalDate: '', stayValue: '', stayUnit: '' }]
    }
    // migrate legacy { visit: '...' } entries to new structured format
    restoredVisits = capVisitRows(restoredVisits.map((v) => {
      if (v && typeof v.visit === 'string') return { arrivalDate: v.visit, stayValue: '', stayUnit: '' }
      return { arrivalDate: v?.arrivalDate ?? '', stayValue: v?.stayValue ?? '', stayUnit: v?.stayUnit ?? '' }
    }))
    const resetValues = {
      ...data,
      parentId: String(data.parentId || '').trim().slice(0, 80),
      // Older drafts stored the UI value under usSocialSecurityNumber while
      // validation and translation use socialSecurityNumber.
      socialSecurityNumber: data.socialSecurityNumber || legacySocialSecurityNumber || '',
      // Migrate drafts created while the ITIN input used a UI-only alias.
      taxpayerIDNumber: data.taxpayerIDNumber || legacyTaxpayerIDNumber || '',
      arrestedOrConvicted:
        data.arrestedOrConvicted === 'yes' || legacyCriminalRecord === 'yes' ? 'yes' : 'no',
      arrestedOrConvictedExplanation:
        data.arrestedOrConvictedExplanation || legacyCriminalRecordExplanation || '',
      // Part 4 fields added after older drafts were created.
      removalHearing: data.removalHearing === 'yes' ? 'yes' : 'no',
      removalHearingExplanation: data.removalHearingExplanation || '',
      failedToAttendHearing: data.failedToAttendHearing === 'yes' ? 'yes' : 'no',
      failedToAttendHearingExplanation: data.failedToAttendHearingExplanation || '',
      visaViolation: data.visaViolation === 'yes' ? 'yes' : 'no',
      visaViolationExplanation: data.visaViolationExplanation || '',
      publicSchoolWithoutReimbursement:
        data.publicSchoolWithoutReimbursement === 'yes' ? 'yes' : 'no',
      publicSchoolWithoutReimbursementExplanation:
        data.publicSchoolWithoutReimbursementExplanation || '',
      // The social-media question was previously missing, so infer YES for
      // drafts that already contain an account.
      hasSocialMedia:
        data.hasSocialMedia === 'yes' ||
        (Array.isArray(data.socialMediaAccounts) &&
          data.socialMediaAccounts.some((account) =>
            String(account?.platform ?? '').trim() || String(account?.identifier ?? '').trim()))
          ? 'yes'
          : 'no',
      travelCompanions: companions,
      previousUSVisits: restoredVisits,
      websiteContentList: normalizeWebsiteRows(data.websiteContentList),
      mondayItemId: String(data.mondayItemId || ''),
      mondayItemUrl: String(data.mondayItemUrl || ''),
      mondayDs160PdfKeys: String(data.mondayDs160PdfKeys || ''),
      mondayTranslationFingerprint: String(data.mondayTranslationFingerprint || ''),
      passportScan: undefined,
      photoScan: undefined,
      existingVisaScan: undefined,
      socialSecurityScan: undefined,
      americanLicenseScan: undefined,
      extraDocumentScan1: undefined,
      extraDocumentScan2: undefined,
      extraDocumentScan3: undefined,
    }
    reset(resetValues)
    // Snapshot after RHF applies values, then again after load-time setValue effects.
    captureCleanSnapshot()
    const loadTimer = window.setTimeout(() => {
      captureCleanSnapshot()
      hydratingRef.current = false
      syncPendingSubmit()
      setI94InputsSettled(true)
      setFormReadyTick((tick) => tick + 1)
    }, 750)
    return () => window.clearTimeout(loadTimer)
  }, [initialBlobKey, initialBlob, reset])

  useEffect(() => {
    const docs = initialBlob?.s3Documents
    if (!initialBlobKey || !Array.isArray(docs) || docs.length === 0) return undefined
    let cancelled = false
    ;(async () => {
      const { restored } = await restoreS3DocumentsIntoForm(docs, setValue, {
        skipField: (field) => removedDocumentFieldsRef.current.has(field),
        guestToken,
      })
      if (cancelled) return
      if (hydratingRef.current) captureCleanSnapshot()
      if (restored > 0) {
        const restoredFields = docs
          .map((doc) => (doc && typeof doc.field === 'string' ? doc.field : ''))
          .filter((field) => field && !removedDocumentFieldsRef.current.has(field))
        cleanDocSigRef.current = {
          ...cleanDocSigRef.current,
          ...cleanSignaturesForFiles(getValues(), restoredFields),
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [initialBlobKey, initialBlob, setValue, guestToken])

  const pdfFirstName = watch('firstNameEnglish')
  const pdfLastName = watch('lastNameEnglish')
  const pdfFirstNameHe = watch('firstName')
  const pdfLastNameHe = watch('lastName')

  useEffect(() => {
    const formKey = formUUIDRef.current || storageFormId
    if (!formKey || formKey === 'incomplete') return undefined
    const fromBlob = submittedPdfsFromDocuments(s3DocumentsRef.current, formKey)
    if (fromBlob.length > 0) setSubmittedPdfs(fromBlob)
    let cancelled = false
    ;(async () => {
      const found = await probeDs160SubmittedPdfs(formKey, {
        firstName: pdfFirstName || pdfFirstNameHe,
        lastName: pdfLastName || pdfLastNameHe,
      })
      if (cancelled || found.length === 0) return
      s3DocumentsRef.current = mergeS3DocumentsByField(s3DocumentsRef.current, found)
      const updatedAt = new Map(found.map((item) => [item.key, item.lastModified || '']))
      setSubmittedPdfs(
        submittedPdfsFromDocuments(s3DocumentsRef.current, formKey).map((doc) => ({
          ...doc,
          ...(updatedAt.get(doc.key) ? { lastModified: updatedAt.get(doc.key) } : {}),
        })),
      )
    })()
    return () => {
      cancelled = true
    }
  }, [initialBlobKey, storageFormId, pdfFirstName, pdfLastName, pdfFirstNameHe, pdfLastNameHe])

  useEffect(() => {
    if (normalizeStoredTranslation(translationRef.current)) return undefined
    let cancelled = false
    loadTranslationCache(storageFormId)
      .then((row) => {
        if (cancelled || normalizeStoredTranslation(translationRef.current)) return
        const normalized = normalizeStoredTranslation(row)
        if (normalized) {
          translationRef.current = normalized
          setTranslationReady(true)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [storageFormId])

  function buildN8nBody(event, values, s3Documents) {
    const { data, fileMeta } = serializeFormValuesForJson(values)
    const translation = normalizeStoredTranslation(translationRef.current)
    return {
      event,
      formId: storageFormId,
      clientTimestamp: new Date().toISOString(),
      schema: 'ds160_israel_form_v1',
      data: {
        ...data,
        formStartedDate: formStartedDateRef.current,
        formUUID: formUUIDRef.current || null,
        spouseBirthCountryNA: false,
      },
      fileMeta,
      s3Documents,
      ...(translation ? { translation } : {}),
      ...(roundStartedAtRef.current ? { roundStartedAt: roundStartedAtRef.current } : {}),
      ...(submissionsRef.current.length ? { submissions: submissionsRef.current } : {}),
      ...(executionRef.current ? { execution: executionRef.current } : {}),
    }
  }

  const onSaveDraft = async (options = {}) => {
    const quiet = options?.quiet === true
    const persistDocuments = options?.persistDocuments === true
    const values = getValues()
    const writtenSnapshot = JSON.stringify(serializeFormValuesForJson(values).data)
    const missingHebrewName = !String(values.firstName || '').trim() || !String(values.lastName || '').trim()
    if (!guestMode && missingHebrewName && !(persistDocuments && loadedBlobKeyRef.current)) {
      if (!quiet) {
        setAsyncFlow({
          phase: 'error',
          message: 'יש למלא שם פרטי ושם משפחה בעברית כדי לשמור טיוטה.',
        })
        return false
      }
      if (persistDocuments) {
        const quickBody = buildN8nBody('draft', values, s3DocumentsRef.current)
        saveFormDraftToBrowser(storageFormId, { lastEvent: 'draft', ...quickBody })
      }
      return true
    }
    if (saveLockRef.current) {
      try { await saveWaitRef.current } catch { /* the in-flight save reports its own result */ }
      if (!hasUnsavedChanges()) return true
    }
    let releaseSave = () => {}
    saveWaitRef.current = new Promise((resolve) => { releaseSave = resolve })
    saveLockRef.current = true
    if (quiet) setSavePhase('saving')
    else setAsyncFlow({ phase: 'working', message: '' })
    const persistPayload = async (body) => {
      if (!guestMode) return saveFormBlobPayload(body, loadedBlobKeyRef.current ?? undefined)
      const res = await fetch('/api/guest-form?action=save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: guestToken, payload: body }),
      })
      const text = await res.text()
      if (!res.ok) throw new Error(text.slice(0, 300) || 'השמירה נכשלה')
      try {
        return JSON.parse(text)
      } catch {
        return { ok: true }
      }
    }
    try {
      // Quick save: include already-known s3Documents so re-saves never wipe previous refs.
      const quickBody = buildN8nBody('draft', values, s3DocumentsRef.current)
      if (!guestMode) saveFormDraftToBrowser(storageFormId, { lastEvent: 'draft', ...quickBody })
      const blobResult = await persistPayload(quickBody)
      // Store the pathname returned by the server so subsequent saves use the same key.
      if (blobResult?.pathname && typeof blobResult.pathname === 'string') {
        loadedBlobKeyRef.current = blobResult.pathname
      }
      lastSavedSnapshotRef.current = writtenSnapshot
      const savedAt = new Date()
      setSavedAtDate(savedAt)
      setSavePhase('saved')
      syncPendingSubmit()
      if (!quiet) setAsyncFlow({ phase: 'idle', message: guestMode ? 'הפרטים נשמרו' : 'נשמר בהצלחה' })
      window.dispatchEvent(new CustomEvent('ds160-forms-changed'))
      // S3 upload runs after the success message — failures are non-blocking.
      try {
        const latestValues = getValues()
        const uploadItems = [
          { name: 'passportScan', file: firstFile(latestValues.passportScan) },
          { name: 'photoScan', file: firstFile(latestValues.photoScan) },
          { name: 'existingVisaScan', file: firstFile(latestValues.existingVisaScan) },
          { name: 'socialSecurityScan', file: firstFile(latestValues.socialSecurityScan) },
          { name: 'americanLicenseScan', file: firstFile(latestValues.americanLicenseScan) },
          { name: 'extraDocumentScan1', file: firstFile(latestValues.extraDocumentScan1) },
          { name: 'extraDocumentScan2', file: firstFile(latestValues.extraDocumentScan2) },
          { name: 'extraDocumentScan3', file: firstFile(latestValues.extraDocumentScan3) },
        ].filter((item) => !removedDocumentFieldsRef.current.has(item.name))
        const { results: uploads, s3Disabled } = await uploadFormDocumentsToS3(storageFormId, uploadItems, { guestToken })
        const keptUploads = uploads.filter((item) => !removedDocumentFieldsRef.current.has(item.field))
        const hasFiles = uploadItems.some((item) => item.file instanceof File)
        if (s3Disabled && hasFiles) {
          setAsyncFlow({ phase: 'error', message: 'שמירה הצליחה, אבל קבצי הסריקה לא הועלו (נסה לשמור שוב).' })
        }
        s3DocumentsRef.current = mergeS3DocumentsByField(s3DocumentsRef.current, keptUploads)
        if (keptUploads.length > 0) {
          cleanDocSigRef.current = {
            ...cleanDocSigRef.current,
            ...cleanSignaturesForFiles(latestValues, keptUploads.map((item) => item.field)),
          }
          const fullBody = buildN8nBody('draft', values, s3DocumentsRef.current)
          await persistPayload(fullBody)
        }
      } catch (s3Err) {
        setAsyncFlow({ phase: 'error', message: `שמירה הצליחה, אבל העלאת הקבצים נכשלה: ${s3Err?.message || 'שגיאה'}` })
      }
      return true
    } catch (e) {
      setSavePhase('error')
      if (!quiet) {
        setAsyncFlow({
          phase: 'error',
          message: e?.message || 'השמירה נכשלה',
        })
      }
      return false
    } finally {
      saveLockRef.current = false
      releaseSave()
    }
  }
  onSaveDraftRef.current = onSaveDraft

  const onLoadLocalDraft = async () => {
    const snap = loadFormDraftFromBrowser(storageFormId)
    if (!snap?.data || typeof snap.data !== 'object') {
      setAsyncFlow({ phase: 'error', message: 'אין טיוטה שמורה בדפדפן עבור מזהה זה' })
      return
    }
    const raw = snap.data && typeof snap.data === 'object' ? snap.data : {}
    const { passportDate: _omitPd, ...restData } = raw
    const companions =
      Array.isArray(restData.travelCompanions) && restData.travelCompanions.length > 0
        ? restData.travelCompanions
        : [{ surname: '', givenName: '', relationship: '' }]
    let restoredVisits = restData.previousUSVisits
    if (typeof restoredVisits === 'string') {
      restoredVisits = restoredVisits.split('\n').filter(Boolean).map((v) => ({ arrivalDate: v, stayValue: '', stayUnit: '' }))
    }
    if (!Array.isArray(restoredVisits) || restoredVisits.length === 0) {
      restoredVisits = [{ arrivalDate: '', stayValue: '', stayUnit: '' }]
    }
    restoredVisits = capVisitRows(restoredVisits.map((v) => {
      if (v && typeof v.visit === 'string') return { arrivalDate: v.visit, stayValue: '', stayUnit: '' }
      return { arrivalDate: v?.arrivalDate ?? '', stayValue: v?.stayValue ?? '', stayUnit: v?.stayUnit ?? '' }
    }))
    reset({
      ...restData,
      removalHearing: restData.removalHearing === 'yes' ? 'yes' : 'no',
      removalHearingExplanation: restData.removalHearingExplanation || '',
      failedToAttendHearing: restData.failedToAttendHearing === 'yes' ? 'yes' : 'no',
      failedToAttendHearingExplanation: restData.failedToAttendHearingExplanation || '',
      visaViolation: restData.visaViolation === 'yes' ? 'yes' : 'no',
      visaViolationExplanation: restData.visaViolationExplanation || '',
      publicSchoolWithoutReimbursement:
        restData.publicSchoolWithoutReimbursement === 'yes' ? 'yes' : 'no',
      publicSchoolWithoutReimbursementExplanation:
        restData.publicSchoolWithoutReimbursementExplanation || '',
      travelCompanions: companions,
      previousUSVisits: restoredVisits,
      websiteContentList: normalizeWebsiteRows(restData.websiteContentList),
      passportScan: undefined,
      photoScan: undefined,
      existingVisaScan: undefined,
      socialSecurityScan: undefined,
      americanLicenseScan: undefined,
      extraDocumentScan1: undefined,
      extraDocumentScan2: undefined,
      extraDocumentScan3: undefined,
    })
    removedDocumentFieldsRef.current = new Set()
    await restoreS3DocumentsIntoForm(snap.s3Documents, setValue, {
      skipField: (field) => removedDocumentFieldsRef.current.has(field),
      guestToken,
    })
    if (Array.isArray(snap.s3Documents)) {
      s3DocumentsRef.current = mergeS3DocumentsByField([], snap.s3Documents)
    } else {
      s3DocumentsRef.current = []
    }
    setAsyncFlow({ phase: 'idle', message: 'טיוטה נטענה מהדפדפן.' })
  }

  async function runPassportOcrFromFile(file, epoch) {
    setPassportOcr({ status: 'loading', message: '' })
    beginDocumentCheck('passport', 'דרכון ישראלי', file)
    try {
      const { first, second, passErrors } = await runTwoPassOcr(extractPassportFieldsFromFile, file)
      if (!documentEpochMatches('passportScan', epoch)) return
      openDocumentCheck({
        documentKey: 'passport',
        title: 'דרכון ישראלי',
        file,
        first,
        second,
        passErrors,
        fields: PASSPORT_OCR_FIELDS,
        apply: (result) => {
          if (result.firstName) setValue('firstNameEnglish', result.firstName, { shouldDirty: true })
          if (result.lastName) setValue('lastNameEnglish', result.lastName, { shouldDirty: true })
          const birthDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(result.birthDate || '').trim())
          if (birthDate) {
            setValue('birthDateYear', birthDate[1], { shouldDirty: true })
            setValue('birthDateMonth', String(parseInt(birthDate[2], 10)), { shouldDirty: true })
            setValue('birthDateDay', String(parseInt(birthDate[3], 10)), { shouldDirty: true })
          }
          const birthCountry = recognizedCountryName(result.birthCountry)
          setValue('birthCountry', birthCountry, { shouldDirty: true })
          if (result.passportNumber) setValue('passportId', result.passportNumber, { shouldDirty: true })
          const issuingCountry = recognizedCountryName(result.issuanceCountry || result.issuingCountry)
          if (issuingCountry) setValue('passportIssuingCountry', issuingCountry, { shouldDirty: true })
          if (result.issuanceCity) setValue('passportIssuingCity', result.issuanceCity, { shouldDirty: true })
          if (result.issuingCountry) setValue('nationality', result.issuingCountry, { shouldDirty: true })
          if (result.passportIssueDate) setValue('passportIssueDate', result.passportIssueDate, { shouldDirty: true })
          if (result.passportExpirationDate) setValue('passportExpirationDate', result.passportExpirationDate, { shouldDirty: true })
          if (result.sex === 'M') setValue('sex', 'male', { shouldDirty: true })
          else if (result.sex === 'F') setValue('sex', 'female', { shouldDirty: true })
          if (result.nationalId) setValue('idNumber', result.nationalId, { shouldDirty: true })
          // Israeli passports have an I.D. No., not a separate passport book number.
          setValue('passportBookNumber', '', { shouldDirty: true })
          setValue('passportBookNumberDoesNotApply', true, { shouldDirty: true })
          if (!i94ShouldSkip()) {
            i94ArmRef.current = true
            i94AutoRanRef.current = false
            setI94ArmTick((n) => n + 1)
          }
        },
        setStatus: (message) => setPassportOcr({ status: 'idle', message }),
      })
    } catch (e) {
      if (!documentEpochMatches('passportScan', epoch)) return
      failDocumentCheck('passport')
      setPassportOcr({ status: 'error', message: e?.message || 'שגיאה בזיהוי דרכון' })
    }
  }

  async function runForeignPassportOcrFromFile(file, index, epoch) {
    const fieldName = `foreignNationalities.${index}.scan`
    setForeignPassportOcr(prev => ({ ...prev, [index]: { status: 'loading', message: '' } }))
    beginDocumentCheck(`foreignPassport_${index}`, `דרכון זר ${index + 1}`, file)
    try {
      const { first, second, passErrors } = await runTwoPassOcr(extractForeignPassportNumber, file)
      if (!documentEpochMatches(fieldName, epoch)) return
      openDocumentCheck({
        documentKey: `foreignPassport_${index}`,
        title: 'דרכון זר',
        file,
        first,
        second,
        passErrors,
        fields: FOREIGN_PASSPORT_OCR_FIELDS,
        apply: (result) => {
          if (!result.passportNumber) return
          setValue(`foreignNationalities.${index}.id`, result.passportNumber, { shouldDirty: true })
          setValue(`foreignNationalities.${index}.hasForeignPassport`, 'yes', { shouldDirty: true })
        },
        setStatus: (message) => setForeignPassportOcr(prev => ({
          ...prev,
          [index]: { status: 'idle', message },
        })),
      })
    } catch (e) {
      if (!documentEpochMatches(fieldName, epoch)) return
      failDocumentCheck(`foreignPassport_${index}`)
      setForeignPassportOcr(prev => ({ ...prev, [index]: { status: 'error', message: e?.message || 'שגיאה בזיהוי דרכון' } }))
    }
  }

  async function runSocialSecurityOcrFromFile(file, epoch) {
    setSocialSecurityOcr({ status: 'loading', message: '' })
    beginDocumentCheck('socialSecurity', 'כרטיס Social Security', file)
    try {
      const { first, second, passErrors } = await runTwoPassOcr(extractSocialSecurityNumberFromFile, file)
      if (!documentEpochMatches('socialSecurityScan', epoch)) return
      openDocumentCheck({
        documentKey: 'socialSecurity',
        title: 'כרטיס Social Security',
        file,
        first,
        second,
        passErrors,
        fields: SOCIAL_SECURITY_OCR_FIELDS,
        apply: (result) => {
          if (result.socialSecurityNumber) {
            setValue('socialSecurityNumber', result.socialSecurityNumber, { shouldDirty: true })
          }
        },
        setStatus: (message) => setSocialSecurityOcr({ status: 'idle', message }),
      })
    } catch (e) {
      if (!documentEpochMatches('socialSecurityScan', epoch)) return
      failDocumentCheck('socialSecurity')
      setSocialSecurityOcr({ status: 'error', message: e?.message || 'שגיאה בזיהוי כרטיס Social Security' })
    }
  }

  async function runUsLicenseOcrFromFile(file, epoch) {
    setUsLicenseOcr({ status: 'loading', message: '' })
    beginDocumentCheck('usLicense', 'רישיון נהיגה אמריקאי', file)
    try {
      const { first, second, passErrors } = await runTwoPassOcr(extractUsLicenseFieldsFromFile, file)
      if (!documentEpochMatches('americanLicenseScan', epoch)) return
      openDocumentCheck({
        documentKey: 'usLicense',
        title: 'רישיון נהיגה אמריקאי',
        file,
        first,
        second,
        passErrors,
        fields: US_LICENSE_OCR_FIELDS,
        apply: (result) => {
          const lines = []
          if (result.licenseNumber) {
            lines.push(`License number: ${result.licenseNumber}`)
            setValue('usDriversLicenses.0.number', result.licenseNumber, { shouldDirty: true })
            setValue('usDriversLicenses.0.numberDoNotKnow', false, { shouldDirty: true })
          }
          if (result.issuingState) {
            lines.push(`Issuing state: ${result.issuingState}`)
            setValue('usDriversLicenses.0.state', result.issuingState, { shouldDirty: true })
          }
          if (lines.length) setValue('driversLicenseDetails', lines.join('\n'), { shouldDirty: true })
        },
        setStatus: (message) => setUsLicenseOcr({ status: 'idle', message }),
      })
    } catch (e) {
      if (!documentEpochMatches('americanLicenseScan', epoch)) return
      failDocumentCheck('usLicense')
      setUsLicenseOcr({ status: 'error', message: e?.message || 'שגיאה בזיהוי רישיון נהיגה' })
    }
  }

  async function runPreviousVisaOcrFromFile(file, epoch) {
    setPreviousVisaOcr({ status: 'loading', message: '' })
    beginDocumentCheck('previousUsVisa', 'ויזה אמריקאית', file)
    try {
      const { first, second, passErrors } = await runTwoPassOcr(extractUsVisaDatesFromFile, file)
      if (!documentEpochMatches('existingVisaScan', epoch)) return
      openDocumentCheck({
        documentKey: 'previousUsVisa',
        title: 'ויזה אמריקאית',
        file,
        first,
        second,
        passErrors,
        fields: US_VISA_OCR_FIELDS,
        apply: (result) => {
          if (result.issueDate) setValue('lastVisaIssueDate', result.issueDate, { shouldDirty: true })
          if (result.visaNumber) {
            setValue('visaNumber', result.visaNumber, { shouldDirty: true })
            setValue('visaNumberDoNotKnow', false, { shouldDirty: true })
          }
        },
        setStatus: (message) => setPreviousVisaOcr({ status: 'idle', message }),
      })
    } catch (e) {
      if (!documentEpochMatches('existingVisaScan', epoch)) return
      failDocumentCheck('previousUsVisa')
      setPreviousVisaOcr({ status: 'error', message: e?.message || 'שגיאה בזיהוי ויזה' })
    }
  }

  async function uploadDocumentImmediately(fieldName, file, epoch) {
    try {
      const { results: uploads, s3Disabled } = await uploadFormDocumentsToS3(storageFormId, [{ name: fieldName, file }], { guestToken })
      if (!documentEpochMatches(fieldName, epoch) || removedDocumentFieldsRef.current.has(fieldName)) {
        const staleKey = uploads[0]?.key
        if (staleKey) void deleteFormDocumentFromS3(staleKey, { guestToken })
        return
      }
      if (s3Disabled) {
        console.warn(`[upload] S3 not configured — ${fieldName} was not uploaded.`)
        return
      }
      if (uploads.length > 0) {
        s3DocumentsRef.current = mergeS3DocumentsByField(s3DocumentsRef.current, uploads)
        cleanDocSigRef.current = {
          ...cleanDocSigRef.current,
          ...cleanSignaturesForFiles({ [fieldName]: file }, [fieldName]),
        }
      }
    } catch (e) {
      console.warn(`[upload] immediate upload of ${fieldName} failed:`, e?.message)
    }
  }

  function clearDocumentReview(documentKey) {
    if (!documentKey) return
    delete docApplyRef.current[documentKey]
    setDocPanels((prev) => {
      if (!prev[documentKey]) return prev
      const next = { ...prev }
      delete next[documentKey]
      return next
    })
    const reviews = { ...(getValues('ocrReviews') || {}) }
    if (reviews[documentKey]) {
      delete reviews[documentKey]
      setValue('ocrReviews', reviews, { shouldDirty: true })
    }
  }

  function resetOcrStatusForField(fieldName) {
    if (fieldName === 'passportScan') setPassportOcr({ status: 'idle', message: '' })
    if (fieldName === 'existingVisaScan') setPreviousVisaOcr({ status: 'idle', message: '' })
    if (fieldName === 'socialSecurityScan') setSocialSecurityOcr({ status: 'idle', message: '' })
    if (fieldName === 'americanLicenseScan') setUsLicenseOcr({ status: 'idle', message: '' })
    const foreign = /^foreignNationalities\.(\d+)\.scan$/.exec(fieldName)
    if (foreign) {
      const index = Number(foreign[1])
      setForeignPassportOcr((prev) => ({ ...prev, [index]: { status: 'idle', message: '' } }))
    }
  }

  async function removeUploadedDocument(fieldName) {
    const documentKey = ocrKeyForDocumentField(fieldName)
    const review = documentKey ? getValues(`ocrReviews.${documentKey}`) : null
    const storedKey = s3KeyForDocumentField(s3DocumentsRef.current, fieldName)
    bumpDocumentEpoch(fieldName)
    removedDocumentFieldsRef.current.add(fieldName)
    s3DocumentsRef.current = withoutS3DocumentField(s3DocumentsRef.current, fieldName)
    if (cleanDocSigRef.current?.[fieldName]) {
      const nextSigs = { ...cleanDocSigRef.current }
      delete nextSigs[fieldName]
      cleanDocSigRef.current = nextSigs
    }
    for (const clear of extractedFieldClears(documentKey, getValues(), review)) {
      setValue(clear.path, clear.value, { shouldDirty: true })
    }
    clearDocumentReview(documentKey)
    resetOcrStatusForField(fieldName)
    if (translationRef.current) {
      translationRef.current = null
      translationPersistedRef.current = false
      setTranslationReady(false)
      void clearTranslationCache(storageFormId)
    }
    userEditedRef.current = true
    if (storedKey) void deleteFormDocumentFromS3(storedKey, { guestToken })
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const saved = await onSaveDraftRef.current({ quiet: true, persistDocuments: true })
      if (saved) break
      await new Promise((resolve) => window.setTimeout(resolve, 250))
    }
  }

  function pickUploadedDocument(fieldName, file, startOcr) {
    removedDocumentFieldsRef.current.delete(fieldName)
    const epoch = bumpDocumentEpoch(fieldName)
    if (typeof startOcr === 'function') void startOcr(file, epoch)
    void uploadDocumentImmediately(fieldName, file, epoch)
  }

  function submittedPdfNameOptions() {
    const values = getValues()
    return {
      firstName: values.firstNameEnglish || values.firstName,
      lastName: values.lastNameEnglish || values.lastName,
    }
  }

  function submittedPdfDownloadName(doc) {
    const base = doc?.field === DS160_APPLICATION_FIELD
      ? DS160_APPLICATION_FILE
      : doc?.field === DS160_CONFIRMATION_FIELD
        ? DS160_CONFIRMATION_FILE
        : ''
    if (!base) return doc?.fileName || 'document.pdf'
    return ds160SubmittedPdfFileName(base, submittedPdfNameOptions())
  }

  function submittedPdfUpdateBody(doc) {
    if (doc?.field === DS160_APPLICATION_FIELD) return '📄 DS-160 Print Application'
    return '📄 DS-160 Confirmation'
  }

  async function handleDownloadSubmittedPdf(doc) {
    if (!doc?.key) return
    setDownloadingPdfField(doc.field)
    try {
      await downloadS3FormDocument(doc.key, submittedPdfDownloadName(doc))
    } catch (e) {
      setAsyncFlow({ phase: 'error', message: `הורדת הקובץ נכשלה: ${e?.message || 'שגיאה'}` })
    } finally {
      setDownloadingPdfField('')
    }
  }

  const pdfPhoneCode = watch('phoneCountryCode')
  const pdfPhoneNumber = watch('phoneNumber')
  const pdfEmail = watch('email')
  const pdfParentId = watch('parentId')
  const mondayItemIdWatch = watch('mondayItemId')
  const mondayItemUrlWatch = watch('mondayItemUrl')

  async function persistMondayItemQuietly() {
    if (hydratingRef.current || asyncFlow.phase === 'working') return
    const values = getValues()
    if (!String(values.firstName || '').trim() || !String(values.lastName || '').trim()) return
    try {
      const blobResult = await saveFormBlobPayload(
        buildN8nBody('draft', values, s3DocumentsRef.current),
        loadedBlobKeyRef.current ?? undefined,
      )
      if (blobResult?.pathname && typeof blobResult.pathname === 'string') {
        loadedBlobKeyRef.current = blobResult.pathname
      }
      lastSavedSnapshotRef.current = getSerializableSnapshot()
      window.dispatchEvent(new CustomEvent('ds160-forms-changed'))
    } catch {
      /* background Monday link stays in the form until the next save */
    }
  }

  useEffect(() => {
    if (guestMode) return undefined
    const parentId = String(pdfParentId || '').trim()
    if (parentId) return undefined
    if (String(mondayItemIdWatch || '').trim() || String(mondayItemUrlWatch || '').trim()) return undefined
    const phone = `${String(pdfPhoneCode || '')}${String(pdfPhoneNumber || '')}`.replace(/\D/g, '')
    if (phone.length < 7) return undefined
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (hydratingRef.current) return
      void (async () => {
        try {
          if (String(getValues('mondayItemId') || '').trim() || String(getValues('mondayItemUrl') || '').trim()) return
          const found = await searchMondayItem({ phone })
          if (cancelled || !found.found) return
          if (String(getValues('mondayItemId') || '').trim() || String(getValues('mondayItemUrl') || '').trim()) return
          setValue('mondayItemId', found.itemId, { shouldDirty: true })
          if (found.itemUrl) setValue('mondayItemUrl', found.itemUrl, { shouldDirty: true })
          await persistMondayItemQuietly()
        } catch {
          /* lookup stays quiet */
        }
      })()
    }, 1000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [pdfPhoneCode, pdfPhoneNumber, pdfParentId, mondayItemIdWatch, mondayItemUrlWatch, getValues, setValue])

  async function loadMondayContact() {
    const values = getValues()
    const parentId = String(values.parentId || '').trim()
    let parentData = null
    let leaderPathname = ''
    let leaderPayload = null
    if (parentId) {
      try {
        const listed = await listFormBlobsFromApi()
        const row = (Array.isArray(listed.forms) ? listed.forms : [])
          .find((form) => form.formId === parentId && !String(form.parentId || '').trim())
        if (row?.pathname) {
          const loaded = await fetchFormBlobPayload(row.pathname)
          leaderPayload = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : null
          parentData = leaderPayload?.data && typeof leaderPayload.data === 'object' ? leaderPayload.data : null
          leaderPathname = row.pathname
        }
      } catch {
        parentData = null
      }
    }
    return { ...mondayContactForMember(values, parentData), leaderPathname, leaderPayload }
  }

  async function rememberMondayCard(destination, itemId) {
    if (!destination?.routedToLeader) {
      if (!String(getValues('mondayItemId') || '').trim()) {
        setValue('mondayItemId', itemId, { shouldDirty: false })
      }
      if (!String(getValues('mondayItemUrl') || '').trim() && destination?.mondayItemUrl) {
        setValue('mondayItemUrl', destination.mondayItemUrl, { shouldDirty: false })
      }
    }
    if (!destination?.routedToLeader) return
    if (!destination.leaderPathname || !destination.leaderPayload) return
    const data = destination.leaderPayload.data && typeof destination.leaderPayload.data === 'object'
      ? destination.leaderPayload.data
      : {}
    await saveFormBlobPayload({
      ...destination.leaderPayload,
      data: { ...data, mondayItemId: itemId },
    }, destination.leaderPathname)
  }

  useEffect(() => {
    if (!flowConfigReady) return undefined
    const config = flowStagesRef.current
    const forcing = mondayPdfForceRef.current
    if (!isStageEnabled(config, 'monday')) return undefined
    if (!forcing && !isStageAuto(config, 'monday')) return undefined
    if (submittedPdfs.length === 0) return undefined
    const values = getValues()
    const uploaded = new Set(
      String(values.mondayDs160PdfKeys || '').split('\n').map((key) => key.trim()).filter(Boolean),
    )
    if (forcing) mondayPdfForceRef.current = false
    const pending = submittedPdfs.filter((doc) => doc?.key)
    if (pending.length === 0) return undefined
    const attemptKey = `${mondayPdfRetry}|${String(pdfParentId || '')}|${pending.map((doc) => doc.key).sort().join('|')}`
    if (mondayPdfAttemptRef.current === attemptKey) return undefined
    mondayPdfAttemptRef.current = attemptKey
    let active = true
    ;(async () => {
      if (active) setSubmittedPdfMonday({ status: 'uploading', itemId: '', message: '' })
      try {
        const destination = await loadMondayContact()
        const hasPhone = destination.phone.length >= 7
        const hasEmail = Boolean(destination.email)
        if (destination.leaderMissing || (!destination.mondayItemId && !hasPhone && !hasEmail)) {
          if (active) setSubmittedPdfMonday({ status: 'not_found', itemId: '', message: '' })
          return
        }
        let itemId = destination.mondayItemId
        if (!itemId) {
          const found = await searchMondayItem({ phone: destination.phone, email: destination.email })
          if (!found.found) {
            if (active) setSubmittedPdfMonday({ status: 'not_found', itemId: '', message: '' })
            return
          }
          itemId = found.itemId
        }
        for (const doc of pending) {
          const pdfBase64 = await fetchS3FormDocumentBase64(doc.key)
          await sendPdfToMonday({
            applicantName: '',
            pdfBase64,
            mondayItemId: itemId,
            fileName: submittedPdfDownloadName(doc),
            updateBody: submittedPdfUpdateBody(doc),
            automatic: !forcing,
            retry: forcing,
          })
          uploaded.add(doc.key)
        }
        await rememberMondayCard(destination, itemId)
        setValue('mondayDs160PdfKeys', [...uploaded].join('\n'), { shouldDirty: false })
        try {
          await saveFormBlobPayload(
            buildN8nBody('draft', getValues(), s3DocumentsRef.current),
            loadedBlobKeyRef.current ?? undefined,
          )
        } catch (e) {
          console.warn('[monday pdfs] persist failed', e)
        }
        if (active) setSubmittedPdfMonday({ status: 'uploaded', itemId, message: '' })
      } catch (e) {
        if (mondayPdfAttemptRef.current === attemptKey) mondayPdfAttemptRef.current = ''
        if (!active) return
        if (e?.code === 'MONDAY_ITEM_NOT_FOUND' || e?.skipped) {
          setSubmittedPdfMonday({ status: 'not_found', itemId: '', message: '' })
          return
        }
        setSubmittedPdfMonday({
          status: 'error',
          itemId: '',
          message: e?.message || 'העלאה ל-Monday נכשלה',
        })
      }
    })()
    return () => {
      active = false
    }
  }, [submittedPdfs, pdfPhoneCode, pdfPhoneNumber, pdfEmail, pdfParentId, pdfFirstName, pdfLastName, pdfFirstNameHe, pdfLastNameHe, mondayPdfRetry, getValues, setValue, flowConfigReady])

  /** Controlled by VITE_I94_ENABLED env var. Defaults to enabled when not set. */
  const i94Enabled = import.meta.env.VITE_I94_ENABLED !== 'false'

  const wI94FirstEn = watch('firstNameEnglish')
  const wI94LastEn = watch('lastNameEnglish')
  const wI94FirstHe = watch('firstName')
  const wI94LastHe = watch('lastName')
  const wI94Day = watch('birthDateDay')
  const wI94Month = watch('birthDateMonth')
  const wI94Year = watch('birthDateYear')
  const wI94Passport = watch('passportId')
  const wI94Country = watch('passportIssuingCountry')

  const canRunI94 = useMemo(() => i94InputReady({
    firstNameEnglish: wI94FirstEn,
    lastNameEnglish: wI94LastEn,
    firstName: wI94FirstHe,
    lastName: wI94LastHe,
    birthDateDay: wI94Day,
    birthDateMonth: wI94Month,
    birthDateYear: wI94Year,
    passportId: wI94Passport,
    passportIssuingCountry: wI94Country,
  }), [wI94FirstEn, wI94LastEn, wI94FirstHe, wI94LastHe, wI94Day, wI94Month, wI94Year, wI94Passport, wI94Country])

  /** Parse MM/DD/YYYY or YYYY-MM-DD into a Date (returns null on failure) */
  function parseI94Date(str) {
    if (!str) return null
    // MM/DD/YYYY
    const mdy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    if (mdy) return new Date(Number(mdy[3]), Number(mdy[1]) - 1, Number(mdy[2]))
    // YYYY-MM-DD
    const ymd = str.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (ymd) return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
    return null
  }

  /** Format a duration in milliseconds into a human-readable stay length */
  function formatStayDuration(ms) {
    const days = Math.round(ms / 86_400_000)
    if (days <= 0) return 'less than a day'
    if (days === 1) return '1 day'
    if (days < 14) return `${days} days`
    if (days < 45) return `${Math.round(days / 7)} weeks`
    const months = Math.round(days / 30.44)
    return months === 1 ? '1 month' : `${months} months`
  }

  /**
   * Convert raw I-94 history into DS-160 visit strings.
   * Pairs each Arrival with the next Departure to compute Length of Stay.
   * Format: "Arrival Date: MM/DD/YYYY · Length of Stay: X months"
   */
  function computeVisitStrings(history) {
    if (!Array.isArray(history) || history.length === 0) return []

    const arrivals = history.filter((h) => /arriv|admit|entry/i.test(String(h?.type ?? '')))
    const departures = history.filter((h) => /depart|exit/i.test(String(h?.type ?? '')))

    // If we can't distinguish arrivals/departures, fall back to all rows
    const rows = arrivals.length > 0 ? arrivals : history

    return rows.map((row) => {
      const arrDate = parseI94Date(String(row?.date ?? ''))
      let stayValue = ''
      let stayUnit = ''
      if (arrDate) {
        const nextDep = departures
          .map((d) => parseI94Date(String(d?.date ?? '')))
          .filter((d) => d && d > arrDate)
          .sort((a, b) => a - b)[0]
        if (nextDep) {
          const days = Math.round((nextDep - arrDate) / 86_400_000)
          if (days >= 365) { stayValue = String(Math.round(days / 365)); stayUnit = 'YEARS' }
          else if (days >= 30) { stayValue = String(Math.round(days / 30)); stayUnit = 'MONTHS' }
          else if (days >= 7) { stayValue = String(Math.round(days / 7)); stayUnit = 'WEEKS' }
          else { stayValue = String(days); stayUnit = 'DAYS' }
        }
      }
      const isoDate = arrDate
        ? `${arrDate.getFullYear()}-${String(arrDate.getMonth() + 1).padStart(2, '0')}-${String(arrDate.getDate()).padStart(2, '0')}`
        : String(row?.date ?? '').trim()
      return { arrivalDate: isoDate, stayValue, stayUnit }
    }).filter((r) => r.arrivalDate)
  }

  function i94LookupFinished() {
    return i94RunStatus === 'finished_success' || i94RunStatus === 'sent_to_monday'
  }

  function i94VisitsAlreadyFilled() {
    const existingVisits = getValues('previousUSVisits')
    return Array.isArray(existingVisits) && existingVisits.some((v) =>
      String(v?.visit ?? '').trim() || String(v?.arrivalDate ?? '').trim(),
    )
  }

  function i94ApplicantFields() {
    const y = String(wI94Year ?? '').trim()
    const m = String(wI94Month ?? '').trim().padStart(2, '0')
    const d = String(wI94Day ?? '').trim().padStart(2, '0')
    return {
      firstName: String(wI94FirstEn ?? '').trim() || String(wI94FirstHe ?? '').trim(),
      lastName: String(wI94LastEn ?? '').trim() || String(wI94LastHe ?? '').trim(),
      birthDate: `${y}-${m}-${d}`,
      passportNumber: String(wI94Passport ?? '').trim(),
      country: String(wI94Country ?? '').trim(),
    }
  }

  function applyI94History(data, { silent = false } = {}) {
    setI94State({ status: 'idle', error: '', data })
    if (!data?.success || !Array.isArray(data.history) || data.history.length === 0) return
    if (i94VisitsAlreadyFilled()) return
    const visitRows = computeVisitStrings(data.history)
    if (visitRows.length === 0) return
    setValue('visitedUSBefore', 'yes', { shouldDirty: true })
    setValue('previousUSVisits', capVisitRows(visitRows), { shouldDirty: true })
    if (silent) queueMicrotask(() => captureCleanSnapshot())
  }

  async function applyStoredI94Result(formKey, at) {
    const mark = `${formKey}:${at || 'success'}`
    if (i94ResultAppliedRef.current === mark) return
    i94ResultAppliedRef.current = mark
    const data = await fetchGrokI94Result(formKey)
    if (!data) {
      i94ResultAppliedRef.current = ''
      return
    }
    i94RawOnFileRef.current = true
    applyI94History(data)
  }

  useEffect(() => {
    if (guestMode) {
      setI94RawChecked(true)
      return undefined
    }
    const formKey = formUUIDRef.current || storageFormId
    if (!formKey || formKey === 'incomplete') {
      setI94RawChecked(true)
      return undefined
    }
    let cancelled = false
    fetchGrokI94Result(formKey).then((data) => {
      if (cancelled) return
      if (data) {
        i94RawOnFileRef.current = true
        applyI94History(data)
      }
      setI94RawChecked(true)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageFormId, guestMode])

  async function runDirectI94Lookup(opts = {}) {
    if (i94ShouldSkip()) return
    setI94State({ status: 'loading', error: '', data: null })
    try {
      const data = await fetchI94TravelHistory(i94ApplicantFields())
      const formKey = formUUIDRef.current || storageFormId
      if (!guestMode && formKey && formKey !== 'incomplete') {
        const saved = await storeGrokI94Result(formKey, data)
        if (saved) i94RawOnFileRef.current = true
      }
      setI94RunStatus('finished_success')
      applyI94History(data, { silent: opts.silent === true })
    } catch (e) {
      setI94State({ status: 'error', error: e?.message || 'שגיאה', data: null })
    }
  }

  function i94ShouldSkip() {
    return i94RawOnFileRef.current || i94LookupFinished() || i94VisitsAlreadyFilled()
  }

  async function startI94Background({ silent = false } = {}) {
    if (i94ShouldSkip()) return
    if (guestMode) return runDirectI94Lookup({ silent })
    const formKey = formUUIDRef.current || storageFormId
    if (formKey && formKey !== 'incomplete') {
      const existing = await fetchGrokI94Result(formKey)
      if (existing) {
        i94RawOnFileRef.current = true
        applyI94History(existing)
        return
      }
    }
    if (i94VisitsAlreadyFilled()) return
    if (['submitted_for_autofill', 'querying_request', 'starting_request'].includes(i94RunStatus)) return
    if (!formKey || formKey === 'incomplete') return runDirectI94Lookup({ silent })
    setI94State({ status: 'loading', error: '', data: null })
    i94StatusAtRef.current = new Date().toISOString()
    setI94RunStatus('querying_request')
    setI94RunDetail('')
    try {
      const body = buildN8nBody('draft', getValues(), s3DocumentsRef.current)
      const blobResult = await saveFormBlobPayload(body, loadedBlobKeyRef.current ?? undefined)
      if (blobResult?.pathname) loadedBlobKeyRef.current = blobResult.pathname
    } catch (e) {
      console.warn('[i94 save]', e?.message || e)
    }
    const started = await startGrokI94Fill({ formId: formKey, ...i94ApplicantFields() })
    if (started.started) return
    setI94RunStatus('')
    if (started.notConfigured) {
      i94StatusAtRef.current = ''
      return runDirectI94Lookup({ silent })
    }
    setI94State({ status: 'error', error: started.error || 'בדיקת I-94 לא התחילה', data: null })
  }

  /** Fields already stored on the form do not start a lookup. A passport photo, or filling the fields in this visit, does. */
  useEffect(() => {
    if (!i94InputsSettled) return
    if (!i94BaselineSetRef.current) {
      i94BaselineSetRef.current = true
      i94PrevReadyRef.current = canRunI94
      if (canRunI94 && !i94LoadedReadyRef.current && !i94ShouldSkip()) {
        i94ArmRef.current = true
        setI94ArmTick((n) => n + 1)
      }
      return
    }
    if (!i94PrevReadyRef.current && canRunI94 && !i94ShouldSkip()) {
      i94ArmRef.current = true
      setI94ArmTick((n) => n + 1)
    }
    i94PrevReadyRef.current = canRunI94
  }, [i94InputsSettled, canRunI94])

  useEffect(() => {
    if (!flowConfigReady) return
    const config = flowStagesRef.current
    if (!isStageEnabled(config, 'i94') || !isStageAuto(config, 'i94')) return
    if (!i94Enabled || !i94InputsSettled || !i94ArmRef.current || i94AutoRanRef.current) return
    if (!canRunI94 || i94VisitsAlreadyFilled() || !i94RawChecked) return
    const busy = ['submitted_for_autofill', 'querying_request', 'starting_request'].includes(i94RunStatus)
    if (busy) return
    if (!guestMode && !i94StatusKnown) return
    if (i94ShouldSkip()) {
      i94ArmRef.current = false
      return
    }
    if (guestMode) {
      i94AutoRanRef.current = true
      i94ArmRef.current = false
      void runDirectI94Lookup({ silent: true })
      return
    }
    i94AutoRanRef.current = true
    i94ArmRef.current = false
    void startI94Background({ silent: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i94InputsSettled, i94ArmTick, canRunI94, i94StatusKnown, i94RunStatus, i94RawChecked, guestMode, i94Enabled, flowConfigReady])

  useEffect(() => {
    if (!i94RunStatus) return
    if (['submitted_for_autofill', 'querying_request', 'starting_request'].includes(i94RunStatus)) {
      setI94State((s) => (s.status === 'loading' ? s : { ...s, status: 'loading', error: '' }))
      return
    }
    if (i94RunStatus === 'finished_failure') {
      setI94State((s) => (s.status === 'error' ? s : { ...s, status: 'idle', error: '', data: s.data }))
    }
  }, [i94RunStatus, i94RunDetail])

  /** Returns a Set of field names that are blank/missing for required fields. */
  function validateForTranslation(values) {
    const missing = new Set()
    const req = (field) => {
      const v = field.includes('.')
        ? field.split('.').reduce((acc, key) => (acc == null ? undefined : /** @type {Record<string, unknown>} */ (acc)[key]), /** @type {unknown} */ (values))
        : values[field]
      if (v == null || String(v).trim() === '' || (Array.isArray(v) && v.length === 0)) {
        missing.add(field)
      }
    }

    // Always required
    req('passportId')

    // ── Card 1: Personal information ──
    req('firstName')
    req('lastName')
    req('firstNameEnglish')
    req('lastNameEnglish')
    req('hadPreviousName')
    req('hasTelecode')
    req('sex')
    req('maritalStatus')

    // Marital status sub-fields
    const ms = values.maritalStatus
    if (ms === 'גרוש' || ms === 'פרוד') {
      req('numberOfFormerSpouses')
      const formerSpouses = values.formerSpouses || []
      formerSpouses.forEach((fs, i) => {
        if (!String(fs?.surnames ?? '').trim()) missing.add(`formerSpouses.${i}.surnames`)
        if (!String(fs?.givenNames ?? '').trim()) missing.add(`formerSpouses.${i}.givenNames`)
        if (!String(fs?.birthDate ?? '').trim()) missing.add(`formerSpouses.${i}.birthDate`)
        if (!String(fs?.nationality ?? '').trim()) missing.add(`formerSpouses.${i}.nationality`)
        if (!fs?.birthCityDoNotKnow && !String(fs?.birthCity ?? '').trim()) missing.add(`formerSpouses.${i}.birthCity`)
        if (!String(fs?.marriageDate ?? '').trim()) missing.add(`formerSpouses.${i}.marriageDate`)
        if (!String(fs?.marriageEndDate ?? '').trim()) missing.add(`formerSpouses.${i}.marriageEndDate`)
        if (!String(fs?.howEnded ?? '').trim()) missing.add(`formerSpouses.${i}.howEnded`)
        if (!String(fs?.terminationCountry ?? '').trim()) missing.add(`formerSpouses.${i}.terminationCountry`)
        if (!String(fs?.birthCountry ?? '').trim()) missing.add(`formerSpouses.${i}.birthCountry`)
      })
    }
    if (ms === 'אלמן') {
      req('deceasedSpouseBirthDate')
      req('deceasedSpouseCitizenship')
      const hasSplitName = String(values.deceasedSpouseSurname ?? '').trim() && String(values.deceasedSpouseGivenName ?? '').trim()
      if (!hasSplitName && !String(values.deceasedSpouseName ?? '').trim()) {
        missing.add('deceasedSpouseSurname')
        missing.add('deceasedSpouseGivenName')
      }
      const hasSplitPlace = String(values.deceasedSpouseBirthCity ?? '').trim() && String(values.deceasedSpouseBirthCountry ?? '').trim()
      if (!hasSplitPlace && !String(values.deceasedSpouseBirthCityCountry ?? '').trim()) {
        missing.add('deceasedSpouseBirthCity')
        missing.add('deceasedSpouseBirthCountry')
      }
    }
    if (ms && !['רווק', 'גרוש', 'פרוד', 'אלמן', 'אחר'].includes(ms)) {
      req('spouseSurnames')
      req('spouseGivenNames')
      req('spouseNationality')
      req('spouseBirthDateDay')
      req('spouseBirthDateMonth')
      req('spouseBirthDateYear')
      if (!values.spouseBirthCityDoNotKnow) req('spouseBirthCity')
      req('spouseBirthCountry')
      req('spouseAddressType')
      if (values.spouseAddressType === 'OTHER (SPECIFY ADDRESS)') {
        req('spouseAddressStreet')
        req('spouseAddressCity')
        req('spouseAddressCountry')
      }
    }

    req('birthDateDay')
    req('birthDateMonth')
    req('birthDateYear')
    req('birthCity')
    req('birthCountry')

    // ── Card 2: Citizenship ──
    req('nationality')
    if (!values.idNumberNA) req('idNumber')
    req('hasForeignCitizenship')
    req('isPermanentResidentElsewhere')

    // ── Card 3: Passport ──
    req('passportIssuingCountry')
    req('passportIssuingCity')
    req('passportType')
    req('passportIssueDate')
    req('passportExpirationDate')
    req('addressStreet')
    req('addressCity')
    if (isMissingPostalCode(values.addressZip)) missing.add('addressZip')
    req('addressCountry')
    req('phoneCountryCode')
    req('phoneNumber')
    req('email')
    req('specificTravelPlans')
    req('plannedArrivalDate')
    if (values.specificTravelPlans === 'yes') {
      req('departureDateUS')
      req('arrivalCity')
      req('departureCity')
      req('accommodationCity')
      const locs = values.locationsToVisit || []
      if (!locs.length || locs.every((l) => !String(l?.location || '').trim())) {
        missing.add('locationsToVisit.0.location')
      }
    } else {
      req('plannedStayValue')
      req('plannedStayUnit')
      req('accommodationCity')
    }
    if (values.hasExactAccommodationAddress !== 'no') {
      req('accommodationStreet1')
    }
    req('accommodationState')
    req('tripPayerType')
    const ptype = values.tripPayerType
    if (ptype === 'OTHER_PERSON') {
      req('tripPayerSurname')
      req('tripPayerGivenName')
      req('tripPayerPhone')
      req('tripPayerRelationship')
      if (values.tripPayerSameAddress === 'no') {
        req('tripPayerAddressStreet1')
        req('tripPayerAddressCity')
        req('tripPayerAddressCountry')
      }
    }
    if (isCompanyTripPayer(ptype)) {
      req('tripPayerOrgName')
      req('tripPayerPhone')
      req('tripPayerOrgRelationship')
      req('tripPayerAddressStreet1')
      req('tripPayerAddressCity')
      req('tripPayerAddressCountry')
    }
    // Father: require at least surnames or given names (unless Do Not Know)
    if (!values.fatherSurnamesDoNotKnow && !String(values.fatherSurnames ?? '').trim() &&
        !values.fatherGivenNamesDoNotKnow && !String(values.fatherGivenNames ?? '').trim()) {
      missing.add('fatherSurnames')
    }
    // Mother: same rule
    if (!values.motherSurnamesDoNotKnow && !String(values.motherSurnames ?? '').trim() &&
        !values.motherGivenNamesDoNotKnow && !String(values.motherGivenNames ?? '').trim()) {
      missing.add('motherSurnames')
    }
    // fatherBirthDate + motherBirthDate are NOT required
    if (values.fatherInUS === 'yes') req('fatherUSStatus')
    if (values.motherInUS === 'yes') req('motherUSStatus')
    // at least one language must be provided; every added entry must have a name
    const langs = values.languagesList || []
    if (!langs.some(l => String(l?.name ?? '').trim())) {
      missing.add('languagesList.0.name')
    } else {
      langs.forEach((l, i) => {
        if (!String(l?.name ?? '').trim()) missing.add(`languagesList.${i}.name`)
      })
    }
    req('currentOccupation')
    if (values.hasOrganizations === 'yes') {
      const orgs = values.organizations || []
      if (!orgs.length || !String(orgs[0]?.name || '').trim()) missing.add('organizations.0.name')
    }

    // Conditional
    if (values.hadPreviousName === 'yes') {
      const names = values.previousNames || []
      names.forEach((n, i) => {
        if (!String(n?.given || '').trim() && !String(n?.surname || '').trim()) {
          missing.add(`previousNames.${i}.given`)
        }
      })
      if (!names.length) missing.add('previousNames.0.given')
    }
    if (values.hasTelecode === 'yes') {
      const codes = values.telecodes || []
      codes.forEach((t, i) => {
        if (!String(t?.given || '').trim() && !String(t?.surname || '').trim()) {
          missing.add(`telecodes.${i}.given`)
        }
      })
      if (!codes.length) missing.add('telecodes.0.given')
    }
    if (values.hasForeignCitizenship === 'yes') {
      const fns = values.foreignNationalities || []
      fns.forEach((fn, i) => {
        if (!String(fn?.country || '').trim()) missing.add(`foreignNationalities.${i}.country`)
        if (fn?.hasForeignPassport === 'yes' && !String(fn?.id ?? '').trim()) missing.add(`foreignNationalities.${i}.id`)
      })
      if (!fns.length) missing.add('foreignNationalities.0.country')
    }
    if (values.isPermanentResidentElsewhere === 'yes') {
      const prs = values.permanentResidencies || []
      prs.forEach((pr, i) => {
        if (!String(pr?.country || '').trim()) missing.add(`permanentResidencies.${i}.country`)
      })
      if (!prs.length) missing.add('permanentResidencies.0.country')
    }
    if (values.visitedUSBefore === 'yes') {
      const visits = values.previousUSVisits
      if (!Array.isArray(visits) || visits.every((v) => !String(v?.visit ?? '').trim() && !String(v?.arrivalDate ?? '').trim())) {
        missing.add('previousUSVisits')
      } else {
        visits.forEach((v, i) => {
          if (!String(v?.arrivalDate ?? '').trim()) missing.add(`previousUSVisits.${i}.arrivalDate`)
          if (v?.stayUnit !== 'LESS THAN 24 HOURS' && !String(v?.stayValue ?? '').trim()) missing.add(`previousUSVisits.${i}.stayValue`)
          if (!String(v?.stayUnit ?? '').trim()) missing.add(`previousUSVisits.${i}.stayUnit`)
        })
      }
    }
    if (values.travelingWithOthers === 'yes' && values.travelingAsGroup === 'yes') {
      req('travelGroupName')
    } else if (values.travelingWithOthers === 'yes') {
      const companions = values.travelCompanions || []
      companions.forEach((c, i) => {
        if (!String(c?.surname ?? '').trim() && !String(c?.givenName ?? '').trim()) {
          missing.add(`travelCompanions.${i}.surname`)
        }
        if (!String(c?.relationship ?? '').trim()) missing.add(`travelCompanions.${i}.relationship`)
      })
    }
    if (values.mailingAddressSame === 'no') {
      req('mailingStreet')
      req('mailingCity')
      if (isMissingPostalCode(values.mailingZip)) missing.add('mailingZip')
    }
    if (values.otherPhonesLastFiveYears === 'yes') {
      const phones = values.otherPhones || []
      if (!phones.some((phone) => String(phone?.number ?? '').trim())) missing.add('otherPhones.0.number')
    }
    if (values.otherEmailsLastFiveYears === 'yes') {
      const emails = values.otherEmails || []
      if (!emails.some((email) => String(email?.address ?? '').trim())) missing.add('otherEmails.0.address')
    }
    if (values.hadUSVisa === 'yes') {
      if (!values.visaNumberDoNotKnow) req('visaNumber')
      req('lastVisaIssueDate')
      req('sameVisaType')
      req('tenPrinted')
      if (values.visaWasCancelled === 'yes') req('visaWasCancelledExplanation')
      if (values.visaLostOrStolen === 'yes') {
        req('visaLostOrStolenYear')
        req('visaLostOrStolenExplanation')
      }
    }
    if (values.refusedOrDeniedUS === 'yes') req('refusedOrDeniedExplanation')
    if (values.immigrantPetition === 'yes') req('immigrantPetitionExplanation')
    if (values.communicableDisease === 'yes') req('communicableDiseaseExplanation')
    if (values.mentalDisorder === 'yes') req('mentalDisorderExplanation')
    if (values.drugAbuser === 'yes') req('drugAbuserExplanation')
    if (values.withheldCustody === 'yes') req('withheldCustodyExplanation')
    if (values.votedIllegally === 'yes') req('votedIllegallyExplanation')
    if (values.renouncedCitizenship === 'yes') req('renouncedCitizenshipExplanation')
    if (values.immigrationFraud === 'yes') req('immigrationFraudExplanation')
    if (values.illegalStayInUS === 'yes') req('illegalStayInUSExplanation')
    if (values.deportedFromCountry === 'yes') req('deportedFromCountryExplanation')
    if (values.espionage === 'yes') req('espionageExplanation')
    if (values.terroristActivities === 'yes') req('terroristActivitiesExplanation')
    if (values.supportedTerrorists === 'yes') req('supportedTerroristsExplanation')
    if (values.terroristMember === 'yes') req('terroristMemberExplanation')
    if (values.spouseOfTerrorist === 'yes') req('spouseOfTerroristExplanation')
    if (values.genocide === 'yes') req('genocideExplanation')
    if (values.torture === 'yes') req('tortureExplanation')
    if (values.extrajudicialKillings === 'yes') req('extrajudicialKillingsExplanation')
    if (values.childSoldiers === 'yes') req('childSoldiersExplanation')
    if (values.religiousFreedomViolations === 'yes') req('religiousFreedomViolationsExplanation')
    if (values.populationControls === 'yes') req('populationControlsExplanation')
    if (values.organTransplantation === 'yes') req('organTransplantationExplanation')
    if (values.arrestedOrConvicted === 'yes') req('arrestedOrConvictedExplanation')
    if (values.violatedControlledSubstances === 'yes') req('violatedControlledSubstancesExplanation')
    if (values.engagedInProstitution === 'yes') req('engagedInProstitutionExplanation')
    if (values.moneyLaundering === 'yes') req('moneyLaunderingExplanation')
    if (values.humanTrafficking === 'yes') req('humanTraffickingExplanation')
    if (values.aidedHumanTrafficking === 'yes') req('aidedHumanTraffickingExplanation')
    if (values.spouseOfTrafficker === 'yes') req('spouseOfTraffickerExplanation')
    if (values.hasSocialSecurityNumber === 'yes') req('socialSecurityNumber')
    if (values.hasTaxpayerID === 'yes') req('taxpayerIDNumber')
    if (values.hasSocialMedia === 'yes') {
      const accounts = values.socialMediaAccounts || []
      const entries = accounts.length > 0 ? accounts : [{}]
      entries.forEach((account, i) => {
        if (!String(account?.platform ?? '').trim()) missing.add(`socialMediaAccounts.${i}.platform`)
        if (!String(account?.identifier ?? '').trim()) missing.add(`socialMediaAccounts.${i}.identifier`)
      })
    }
    if (values.hasUSDriversLicense === 'yes') {
      const licenses = values.usDriversLicenses || []
      licenses.forEach((lic, i) => {
        if (!lic?.numberDoNotKnow && !String(lic?.number ?? '').trim()) missing.add(`usDriversLicenses.${i}.number`)
        if (!String(lic?.state ?? '').trim()) missing.add(`usDriversLicenses.${i}.state`)
      })
    }
    if (values.passportLostOrStolen === 'yes') {
      const lostPassports = values.lostPassports || []
      lostPassports.forEach((lp, i) => {
        if (!lp?.numberDoNotKnow && !String(lp?.number ?? '').trim()) missing.add(`lostPassports.${i}.number`)
        if (!String(lp?.country ?? '').trim()) missing.add(`lostPassports.${i}.country`)
        if (!String(lp?.explain ?? '').trim()) missing.add(`lostPassports.${i}.explain`)
      })
    }
    if (values.hasUSContact !== 'no') {
      req('contactRelationship')
      req('contactStreet')
      req('contactCity')
      req('contactState')
      req('contactPhone')
      if (!values.contactEmailDoesNotApply) req('contactEmail')
      // DS-160 requires a real contact person (both names) or an organization.
      // "Do Not Know" flags describe the unused side; they cannot replace both.
      const hasContactPerson =
        String(values.contactSurnames ?? '').trim() &&
        String(values.contactGivenNames ?? '').trim()
      const hasContactOrganization = String(values.contactOrganization ?? '').trim()
      if (!hasContactPerson && !hasContactOrganization) {
        missing.add('contactSurnames')
        missing.add('contactGivenNames')
        missing.add('contactOrganization')
      }
    }
    if (values.hasCloseRelativesInUS === 'yes') {
      const relatives = values.usRelatives || []
      const normalizedSpouseName = [
        String(values.spouseSurnames ?? '').trim(),
        String(values.spouseGivenNames ?? '').trim(),
      ].join('|').toUpperCase()
      relatives.forEach((rel, i) => {
        if (!String(rel?.surnames ?? '').trim() && !String(rel?.givenNames ?? '').trim()) missing.add(`usRelatives.${i}.surnames`)
        if (!String(rel?.relationship ?? '').trim()) missing.add(`usRelatives.${i}.relationship`)
        if (!String(rel?.status ?? '').trim()) missing.add(`usRelatives.${i}.status`)
        const relativeName = [
          String(rel?.surnames ?? '').trim(),
          String(rel?.givenNames ?? '').trim(),
        ].join('|').toUpperCase()
        if (
          rel?.relationship === 'SPOUSE' &&
          normalizedSpouseName !== '|' &&
          relativeName !== '|' &&
          relativeName !== normalizedSpouseName
        ) {
          missing.add('spouseRelationshipConflict')
        }
      })
    }
    const employedOccupations = ['AGRICULTURE','ARTIST/PERFORMER','BUSINESS','COMMUNICATIONS','COMPUTER SCIENCE','CULINARY/FOOD SERVICES','EDUCATION','ENGINEERING','GOVERNMENT','LEGAL PROFESSION','MEDICAL/HEALTH','NATURAL SCIENCE','PHYSICAL SCIENCES','RELIGIOUS VOCATION','RESEARCH','SOCIAL SCIENCE','OTHER']
    if (employedOccupations.includes(values.currentOccupation)) {
      req('employerName')
      if (institutionStreetMissing(values.employerStreet, values.employerCity)) missing.add('employerStreet')
      req('employerCity')
      req('jobTitle')
      req('employerPhone')
      req('employmentStartDate')
      req('jobDuties')
    }
    if (values.currentOccupation === 'STUDENT') {
      req('studentLevel')
      req('studentInstitutionName')
      req('studentDegree')
      req('studentStartDate')
      req('studentInstitutionPhone')
      if (institutionStreetMissing(values.studentInstitutionStreet, values.studentInstitutionCity)) {
        missing.add('studentInstitutionStreet')
      }
      req('studentInstitutionCity')
    }
    if (values.currentOccupation === 'MILITARY') {
      req('employerName')
      req('jobTitle')
      req('employerCity')
      if (institutionStreetMissing(values.employerStreet, values.employerCity)) missing.add('employerStreet')
      req('employerPhone')
      req('employmentStartDate')
    }
    if (values.workedAnotherJobLast5Years === 'yes') {
      const prevJobs = values.previousEmployments || []
      prevJobs.forEach((job, i) => {
        if (!String(job?.employerName ?? '').trim()) missing.add(`previousEmployments.${i}.employerName`)
        if (!String(job?.jobTitle ?? '').trim()) missing.add(`previousEmployments.${i}.jobTitle`)
        if (!String(job?.dateFrom ?? '').trim()) missing.add(`previousEmployments.${i}.dateFrom`)
        if (!String(job?.dateTo ?? '').trim()) missing.add(`previousEmployments.${i}.dateTo`)
        if (!String(job?.duties ?? '').trim()) missing.add(`previousEmployments.${i}.duties`)
      })
    }
    if (values.hasEducation === 'yes') {
      const edRecords = values.educationRecords || []
      edRecords.forEach((ed, i) => {
        if (!String(ed?.institutionName ?? '').trim()) missing.add(`educationRecords.${i}.institutionName`)
        if (!String(ed?.courseOfStudy ?? '').trim()) missing.add(`educationRecords.${i}.courseOfStudy`)
        if (!String(ed?.dateFrom ?? '').trim()) missing.add(`educationRecords.${i}.dateFrom`)
        if (!String(ed?.dateTo ?? '').trim()) missing.add(`educationRecords.${i}.dateTo`)
      })
    }
    if (values.visitedAbroadLast5Years === 'yes') {
      const countries = values.countriesVisited || []
      if (!countries.some(c => String(c?.country ?? '').trim())) {
        missing.add('countriesVisited.0.country')
      } else {
        countries.forEach((c, i) => {
          if (!String(c?.country ?? '').trim()) missing.add(`countriesVisited.${i}.country`)
        })
      }
    }
    if (values.servedInMilitary === 'yes') {
      const milServices = values.militaryService || []
      milServices.forEach((service, i) => {
        if (!String(service?.country ?? '').trim()) missing.add(`militaryService.${i}.country`)
        if (!String(service?.branch ?? '').trim()) missing.add(`militaryService.${i}.branch`)
        if (!String(service?.rank ?? '').trim()) missing.add(`militaryService.${i}.rank`)
        if (!service?.specialtyNA && !String(service?.specialty ?? '').trim()) missing.add(`militaryService.${i}.specialty`)
        if (!String(service?.dateFrom ?? '').trim()) missing.add(`militaryService.${i}.dateFrom`)
        if (!String(service?.dateTo ?? '').trim()) missing.add(`militaryService.${i}.dateTo`)
      })
    }
    if (values.hasParamilitary === 'yes') req('paramilitaryExplanation')
    if (values.hasSpecializedSkills === 'yes') req('specializedSkillsDescription')
    if (values.hasClanOrTribe === 'yes') req('clanOrTribeName')
    if (values.hasWebsiteContent === 'yes') {
      const sites = values.websiteContentList || []
      const entries = sites.length > 0 ? sites : [{}]
      entries.forEach((row, i) => {
        const legacyUrl = String(row?.url ?? '').trim()
        if (!String(row?.platform ?? '').trim() && !legacyUrl) missing.add(`websiteContentList.${i}.platform`)
        if (!String(row?.identifier ?? '').trim() && !legacyUrl) missing.add(`websiteContentList.${i}.identifier`)
      })
    }

    for (const path of collectOverlongFieldPaths(values)) missing.add(path)
    for (const field of dateSanityFields(values)) missing.add(field)

    return missing
  }

  function unconfirmedLogicalWarnings(values) {
    const warnings = detectLogicalWarnings(values)
    if (!warnings.length || logicalWarningsConfirmed(values, warnings)) return []
    return warnings
  }

  function scrollToLogicalWarnings() {
    window.setTimeout(() => {
      scrollWithinForm(document.getElementById('logical-warnings'), 'center')
    }, 50)
  }

  function confirmLogicalWarnings(checked) {
    if (checked) {
      const current = detectLogicalWarnings(getValues())
      setValue('logicalWarningsConfirmed', true, { shouldDirty: true })
      setValue('confirmedLogicalWarnings', current.map((warning) => warning.message), { shouldDirty: true })
      return
    }
    setValue('logicalWarningsConfirmed', false, { shouldDirty: true })
    setValue('confirmedLogicalWarnings', [], { shouldDirty: true })
  }

  async function handlePreviewSubmit() {
    if (!isStageEnabled(flowStagesRef.current, 'ds-160')) {
      setGrokFillFailed(true)
      setGrokFillNote('השלב כבוי כרגע.')
      return
    }
    const source = String(translateUi.text || '').trim()
    const current = await savedTranslationText()
    if (!source || grokFillBusy) return
    if (!current || source !== current) {
      setGrokFillFailed(true)
      setGrokFillNote('הטופס השתנה מאז התרגום. הריצו תרגום מחדש לפני המילוי.')
      return
    }
    const reviewMissing = missingFieldsInReviewText(source)
    if (reviewMissing.length) {
      setGrokFillFailed(true)
      setGrokFillNote(`אי אפשר להתחיל מילוי DS-160. חסרים שדות: ${reviewMissing.join(' · ')}`)
      return
    }
    setGrokFillBusy(true)
    setGrokFillNote('')
    setGrokFillFailed(false)
    const values = getValues()
    const formKey = formUUIDRef.current || storageFormId
    const result = await startGrokBotFill({
      formId: formKey,
      reviewText: source,
      firstName: values.firstNameEnglish || values.firstName,
      lastName: values.lastNameEnglish || values.lastName,
    })
    if (!result.started) {
      setGrokFillBusy(false)
      setGrokFillFailed(true)
      setGrokFillNote(result.missingFields?.length
        ? `אי אפשר להתחיל מילוי DS-160. חסרים שדות: ${result.missingFields.join(' · ')}`
        : (result.error || 'המילוי לא התחיל.'))
      return
    }
    try {
      const saved = await setApplicantStatus(formKey, 'submitted_for_autofill', { restart: true })
      applyApplicantStatus(saved.fillStatus || 'submitted_for_autofill', saved.fillStatusAt, saved.fillDetail)
    } catch (e) {
      console.warn('[fill status]', e)
      applyApplicantStatus('submitted_for_autofill', new Date().toISOString())
    }
    let pdf = String(translateUi.pdfBase64 || '').trim()
    if (!pdf) {
      try {
        pdf = String(await fetchTranslationPdfBase64(storageFormId) || '').trim()
      } catch (e) {
        console.warn('[translation pdf] load failed', e)
      }
    }
    setGrokFillBusy(false)
    translateDismissedRef.current = true
    setTranslateUi((state) => ({ ...state, open: false }))
    setAsyncFlow({
      phase: 'idle',
      message: 'נשלח למילוי אוטומטי. הקבצים יופיעו כאן כש-Grok יסיים.',
    })
    if (translateUi.phase === 'valid') {
      officialFillSentRef.current = true
      recordExecution()
      void onSaveDraft({ quiet: true })
      if (isStageAuto(flowStagesRef.current, 'monday')) void requestTranslationMondayUpload(formKey)
    } else if (pdf && isStageAuto(flowStagesRef.current, 'monday')) {
      uploadTranslationToMonday(pdf).catch(() => {})
    }
  }

  function ranStatus(status) {
    return status === 'finished_failure' || status === 'finished_success' || status === 'sent_to_monday'
  }

  function stageDispatchNote(error) {
    if (error === 'stage_disabled') return 'השלב כבוי כרגע.'
    if (error === 'stage_not_retryable') return 'אי אפשר להריץ את השלב הזה שוב.'
    return error || ''
  }

  async function handleRerunI94() {
    if (rerunBusy || !ranStatus(i94RunStatus)) return
    if (!isStageRetryable(flowStagesRef.current, 'i94')) return
    const formKey = formUUIDRef.current || storageFormId
    if (!formKey || formKey === 'incomplete') return
    setRerunBusy(true)
    setAsyncFlow({ phase: 'working', message: '' })
    try {
      const started = await startGrokI94Fill({ formId: formKey, retry: true, ...i94ApplicantFields() })
      if (!started.started) {
        setAsyncFlow({ phase: 'error', message: stageDispatchNote(started.error) || 'בדיקת I-94 לא התחילה.' })
        return
      }
      const now = new Date().toISOString()
      applyI94Run('querying_request', now, '')
      setI94State({ status: 'loading', error: '', data: null })
      setAsyncFlow({ phase: 'idle', message: '' })
    } catch (e) {
      setAsyncFlow({ phase: 'error', message: e?.message || 'בדיקת I-94 לא התחילה.' })
    } finally {
      setRerunBusy(false)
    }
  }

  function handleRerunStage(stageId) {
    if (rerunBusy) return
    if (stageId === 'translation') {
      const failed = Boolean(String(translateUi.error || '').trim())
      const done = translateUi.phase === 'valid' || Boolean(String(translateUi.text || '').trim())
      if (!failed && !done) return handleSubmitForAutofill()
      return handleRerunTranslation()
    }
    if (stageId === 'i94' && !ranStatus(i94RunStatus)) return startI94Background()
    if (stageId === 'ds-160' || stageId === 'signup' || stageId === 'payment') {
      const first = stageId === 'ds-160'
        ? !ranStatus(applicantStatus)
        : stageId === 'signup'
          ? !ranStatus(signupStatus)
          : !ranStatus(paymentStatus)
      const question = stageId === 'ds-160'
        ? (first ? 'להתחיל את המילוי באתר הרשמי?' : 'להריץ שוב את המילוי באתר הרשמי?')
        : stageId === 'signup'
          ? (first ? 'להתחיל הרשמה לשגרירות?' : 'להריץ שוב את ההרשמה לשגרירות?')
          : (first ? 'לאשר תשלום אגרה למבקש זה?' : 'להריץ שוב את תשלום האגרה למבקש זה?')
      if (typeof window !== 'undefined' && !window.confirm(question)) return
    }
    if (stageId === 'i94') return handleRerunI94()
    if (stageId === 'ds-160') return handleRerunAutofill()
    if (stageId === 'monday') return handleRerunMonday()
    if (stageId === 'signup') return handleRerunSignup()
    if (stageId === 'payment') return handleRerunPayment()
    return undefined
  }

  async function handleRerunTranslation() {
    const failed = Boolean(String(translateUi.error || '').trim())
    const done = translateUi.phase === 'valid' || Boolean(String(translateUi.text || '').trim())
    if (rerunBusy || (!failed && !done)) return
    if (!isStageRetryable(flowStagesRef.current, 'translation')) return
    setRerunBusy(true)
    setAsyncFlow({ phase: 'working', message: '' })
    try {
      await handleTranslateToEnglish({ withSave: true, force: true })
      setAsyncFlow({ phase: 'idle', message: '' })
    } catch (e) {
      setAsyncFlow({ phase: 'error', message: e?.message || 'התרגום לא התחיל.' })
    } finally {
      setRerunBusy(false)
    }
  }

  function handleRerunMonday() {
    if (rerunBusy) return
    const failed = submittedPdfMonday.status === 'error' || submittedPdfMonday.status === 'not_found'
    const done = submittedPdfMonday.status === 'uploaded'
    const stageRan = failed || done || ['finished_success', 'sent_to_monday'].includes(applicantStatus)
    if (stageRan && !isStageRetryable(flowStagesRef.current, 'monday')) return
    if (!stageRan && isStageAuto(flowStagesRef.current, 'monday')) return
    if (failed || done) {
      mondayPdfForceRef.current = done
      mondayPdfAttemptRef.current = ''
      setMondayPdfRetry((n) => n + 1)
    }
    const formKey = formUUIDRef.current || storageFormId
    if (formKey && formKey !== 'incomplete') void requestTranslationMondayUpload(formKey, { explicit: true })
  }

  async function savedTranslationText() {
    const pathname = loadedBlobKeyRef.current
    if (!pathname) return ''
    const loaded = await fetchFormBlobPayload(pathname).catch(() => null)
    const payload = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : null
    const data = payload?.data && typeof payload.data === 'object' ? payload.data : null
    if (!data) return ''
    const docs = Array.isArray(payload.s3Documents) ? payload.s3Documents : []
    const matched = translationMatchesForm(payload.translation, data, docs, {})
    if (!matched) return ''
    translationRef.current = matched
    return String(matched.translated || '').trim()
  }

  async function sendCurrentFormToAutofill(source, { retry }) {
    const reviewMissing = missingFieldsInReviewText(source)
    if (reviewMissing.length) {
      setAsyncFlow({
        phase: 'error',
        message: `אי אפשר להתחיל מילוי DS-160. חסרים שדות: ${reviewMissing.join(' · ')}`,
      })
      return false
    }
    const values = getValues()
    const formKey = formUUIDRef.current || storageFormId
    const result = await startGrokBotFill({
      formId: formKey,
      reviewText: source,
      firstName: values.firstNameEnglish || values.firstName,
      lastName: values.lastNameEnglish || values.lastName,
      retry,
    })
    if (!result.started) {
      setAsyncFlow({
        phase: 'error',
        message: result.missingFields?.length
          ? `אי אפשר להתחיל מילוי DS-160. חסרים שדות: ${result.missingFields.join(' · ')}`
          : (stageDispatchNote(result.error) || 'ההרצה מחדש לא התחילה.'),
      })
      return false
    }
    const saved = await setApplicantStatus(formKey, 'submitted_for_autofill', { restart: true })
    applyApplicantStatus(saved.fillStatus || 'submitted_for_autofill', saved.fillStatusAt)
    officialFillSentRef.current = true
    recordExecution()
    void onSaveDraft({ quiet: true })
    void requestTranslationMondayUpload(formKey)
    setAsyncFlow({ phase: 'idle', message: retry ? 'נשלח שוב למילוי אוטומטי.' : 'נשלח למילוי אוטומטי.' })
    return true
  }

  async function handleRerunSignup() {
    if (rerunBusy) return
    if (!isStageEnabled(flowStagesRef.current, 'signup')) return
    const signupLive = ['submitted_for_autofill', 'querying_request', 'starting_request'].includes(signupStatus)
    if (signupLive) return
    const ran = ranStatus(signupStatus)
    if (ran && !isStageRetryable(flowStagesRef.current, 'signup')) return
    const formKey = formUUIDRef.current || storageFormId
    if (!formKey || formKey === 'incomplete') return
    setRerunBusy(true)
    setAsyncFlow({ phase: 'working', message: '' })
    try {
      const result = await startVisaAccount({ formId: formKey, retry: ran })
      if (!result.started) {
        setAsyncFlow({ phase: 'error', message: stageDispatchNote(result.error) || 'הרישום לא התחיל.' })
        return
      }
      applySignupStatus('querying_request', new Date().toISOString(), '')
      setAsyncFlow({ phase: 'idle', message: '' })
    } catch (e) {
      setAsyncFlow({ phase: 'error', message: e?.message || 'הרישום לא התחיל.' })
    } finally {
      setRerunBusy(false)
    }
  }

  async function handleRerunPayment() {
    if (rerunBusy) return
    if (!isStageEnabled(flowStagesRef.current, 'payment')) return
    const paymentLive = ['submitted_for_autofill', 'querying_request', 'starting_request'].includes(paymentStatus)
    if (paymentLive) return
    const ran = ranStatus(paymentStatus)
    if (ran && !isStageRetryable(flowStagesRef.current, 'payment')) return
    const formKey = formUUIDRef.current || storageFormId
    if (!formKey || formKey === 'incomplete') return
    setRerunBusy(true)
    setAsyncFlow({ phase: 'working', message: '' })
    try {
      const result = await startVisaPayment({ formId: formKey, retry: ran })
      if (!result.started) {
        setAsyncFlow({ phase: 'error', message: stageDispatchNote(result.error) || 'התשלום לא התחיל.' })
        return
      }
      applyPaymentStatus('querying_request', new Date().toISOString(), '')
      setAsyncFlow({ phase: 'idle', message: '' })
    } catch (e) {
      setAsyncFlow({ phase: 'error', message: e?.message || 'התשלום לא התחיל.' })
    } finally {
      setRerunBusy(false)
    }
  }

  async function handleRerunAutofill() {
    const ran = ranStatus(applicantStatus)
    if (rerunBusy || !isStageEnabled(flowStagesRef.current, 'ds-160')) return
    if (ran && !isStageRetryable(flowStagesRef.current, 'ds-160')) return
    setRerunBusy(true)
    setAsyncFlow({ phase: 'working', message: '' })
    try {
      const persisted = await onSaveDraft({ quiet: true })
      if (!persisted) {
        setAsyncFlow({ phase: 'error', message: 'השמירה נכשלה, המילוי לא נשלח.' })
        return
      }
      let source = await savedTranslationText()
      if (!source) {
        pendingFillAfterTranslationRef.current = true
        setAsyncFlow({ phase: 'working', message: 'הטופס השתנה מאז התרגום. מתרגמים מחדש לפני המילוי.' })
        const started = await handleTranslateToEnglish({ withSave: true, force: true, fresh: true })
        source = await savedTranslationText()
        if (source) {
          pendingFillAfterTranslationRef.current = false
          await sendCurrentFormToAutofill(source, { retry: ran })
          return
        }
        pendingFillAfterTranslationRef.current = Boolean(started)
        setAsyncFlow(started
          ? { phase: 'idle', message: 'הטופס השתנה מאז התרגום. המילוי יישלח כשהתרגום החדש יהיה מוכן.' }
          : { phase: 'idle', message: '' })
        return
      }
      await sendCurrentFormToAutofill(source, { retry: ran })
    } catch (e) {
      pendingFillAfterTranslationRef.current = false
      setAsyncFlow({ phase: 'error', message: e?.message || 'ההרצה מחדש נכשלה.' })
    } finally {
      setRerunBusy(false)
    }
  }

  function ensureCityOnlyHotelStreet() {
    const values = getValues()
    if (values.hasExactAccommodationAddress !== 'no') return
    if (String(values.accommodationStreet1 ?? '').trim()) return
    setValue('accommodationStreet1', 'Hotels', { shouldDirty: true })
  }

  async function handleSubmitForAutofill() {
    if (!isStageEnabled(flowStagesRef.current, 'translation')) {
      setTranslateUi((state) => ({ ...state, loading: false, error: 'השלב כבוי כרגע.' }))
      return false
    }
    try {
      await currentTranslateMode()
    } catch (e) {
      setTranslateUi((state) => ({
        ...state,
        loading: false,
        error: e?.message || 'לא ניתן לדעת את מצב התרגום',
      }))
      return false
    }
    if (translatorRewritesIntake(intakeTranslateModeRef.current)) ensureCityOnlyHotelStreet()
    const missing = validateForTranslation(getValues())
    if (missing.size > 0) {
      setErrorsRevealed(true)
      setTranslateUi((state) => ({ ...state, loading: false, error: '' }))
      const firstField = [...missing][0]
      showMissingField(firstField)
      return false
    }
    if (pendingDocumentCount(getValues('ocrReviews')) > 0) {
      setTranslateUi((state) => ({
        ...state,
        loading: false,
        error: 'יש לאשר את פרטי המסמכים לפני השליחה.',
      }))
      scrollToPendingDocument(getValues('ocrReviews'))
      return false
    }
    if (unconfirmedLogicalWarnings(getValues()).length) {
      scrollToLogicalWarnings()
      return false
    }
    const staged = stageSubmission()
    const started = await handleTranslateToEnglish({ withSave: true, fresh: true })
    if (started) {
      staged.commit()
      return true
    }
    staged.rollback()
    try {
      const body = buildN8nBody('draft', getValues(), s3DocumentsRef.current)
      if (guestMode) {
        await fetch('/api/guest-form?action=save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: guestToken, payload: body }),
        })
      } else {
        const blobResult = await saveFormBlobPayload(body, loadedBlobKeyRef.current ?? undefined)
        if (blobResult?.pathname && typeof blobResult.pathname === 'string') {
          loadedBlobKeyRef.current = blobResult.pathname
        }
      }
    } catch {
      /* keep the translation error; the round stays only in this session if the undo save fails */
    }
    return false
  }

  function submissionKind() {
    if (returnMode === 'refusal') return 'after_refusal'
    if (returnMode === 'correction') return 'correction'
    return 'initial'
  }

  function stageSubmission() {
    const previous = submissionsRef.current
    const previousBaseline = submissionBaselineRef.current
    const { data } = serializeFormValuesForJson(getValues())
    const snapshot = comparableSnapshot(data)
    const next = recordSubmission(previous, { kind: submissionKind(), snapshot })
    submissionsRef.current = next
    setSubmissions(next)
    return {
      rollback() {
        submissionsRef.current = previous
        submissionBaselineRef.current = previousBaseline
        setSubmissions(previous)
      },
      commit() {
        submissionBaselineRef.current = snapshot
        setBaselineVersion((version) => version + 1)
        setReturnMode('choose')
      },
    }
  }

  const packedAddressGroups = {
    contact: { street: 'contactStreet', city: 'contactCity', state: 'contactState', zip: 'contactZip', zipNA: 'contactZipNA' },
    stay: { street: 'accommodationStreet1', city: 'accommodationCity', state: 'accommodationState', zip: 'accommodationZip', zipNA: 'accommodationZipNA', stateNA: 'accommodationStateNA' },
  }

  function blankAddressValue(value) {
    const text = String(value ?? '').trim()
    return !text || text === '- SELECT ONE -'
  }

  function writeAddressSplit(keys, before, split) {
    if (!split?.street) return
    if (split.street !== String(before[keys.street] || '').trim()) {
      setValue(keys.street, split.street, { shouldDirty: true, shouldValidate: true })
    }
    if (split.city && blankAddressValue(before[keys.city])) {
      setValue(keys.city, split.city, { shouldDirty: true, shouldValidate: true })
    }
    if (split.state && blankAddressValue(before[keys.state])) {
      setValue(keys.state, split.state, { shouldDirty: true, shouldValidate: true })
      if (keys.stateNA) setValue(keys.stateNA, false, { shouldDirty: true })
    }
    if (split.zip && blankAddressValue(before[keys.zip])) {
      setValue(keys.zip, split.zip, { shouldDirty: true, shouldValidate: true })
      if (keys.zipNA) setValue(keys.zipNA, false, { shouldDirty: true })
    }
  }

  function repairPackedUsAddress(which) {
    const keys = packedAddressGroups[which]
    if (!keys) return
    const values = getValues()
    const raw = String(values[keys.street] || '').trim()
    if (!raw) return
    const state = values[keys.state] === '- SELECT ONE -' ? '' : values[keys.state]
    writeAddressSplit(keys, values, splitUsStayAddress({
      street: raw,
      city: values[keys.city],
      state,
      zip: values[keys.zip],
    }))
  }

  function repairPackedUsAddresses() {
    repairPackedUsAddress('contact')
    repairPackedUsAddress('stay')
  }

  function stopTranslatePoll() {
    if (translatePollRef.current) {
      window.clearInterval(translatePollRef.current)
      translatePollRef.current = 0
    }
  }

  async function rememberRoutineTranslation(status) {
    const jobId = String(status?.jobId || '')
    const translated = String(status?.reviewText || '').trim()
    if (!jobId || !translated || rememberedTranslateJobRef.current === jobId) return
    const fingerprint = String(status?.fingerprint || '')
    const pathname = loadedBlobKeyRef.current
    // Only the snapshot this job translated may be stored. A newer edit must not inherit it.
    if (!fingerprint || !pathname) return
    const loaded = await fetchFormBlobPayload(pathname).catch(() => null)
    const payload = loaded?.payload && typeof loaded.payload === 'object' ? loaded.payload : null
    const data = payload?.data && typeof payload.data === 'object' ? payload.data : null
    if (!data) return
    const docs = Array.isArray(payload.s3Documents) ? payload.s3Documents : []
    const record = {
      fingerprint,
      translated,
      attachmentLabels: [],
      savedAt: new Date().toISOString(),
    }
    if (!translationMatchesForm(record, data, docs, {})) return
    rememberedTranslateJobRef.current = jobId
    translationRef.current = record
    try {
      await saveTranslationCache(storageFormId, { ...record, pdfBase64: '' })
    } catch (e) {
      console.warn('[translation cache] save failed', e)
    }
    try {
      await saveFormBlobPayload({ ...payload, translation: record }, pathname)
      translationPersistedRef.current = true
    } catch (e) {
      console.warn('[translation blob] save failed', e)
    }
  }

  function reviewDialogOpen(state, reveal) {
    return reviewDialogVisible({
      open: state.open,
      dismissed: translateDismissedRef.current,
      reveal,
    })
  }

  function applyRemoteTranslation(status, { reveal = false } = {}) {
    if (!status || status.status === 'none') return
    if (translationJobIsRunning(status.status)) {
      setTranslateUi((state) => ({
        ...state,
        open: reviewDialogOpen(state, reveal),
        loading: true,
        phase: 'running',
        jobId: status.jobId || state.jobId,
        error: '',
        issues: [],
      }))
      return
    }
    if (status.status === 'valid') {
      setTranslateUi((state) => ({
        ...state,
        open: reviewDialogOpen(state, reveal),
        text: String(status.reviewText || state.text || ''),
        loading: false,
        error: '',
        phase: 'valid',
        issues: [],
        warnings: Array.isArray(status.warnings) ? status.warnings : [],
        jobId: status.jobId || state.jobId,
        pdfUrl: status.pdfUrl || '',
        fileName: status.fileName || '',
        pdfStatus: status.pdfStatus || '',
        mondayUpload: officialFillSentRef.current ? (status.mondayUpload || state.mondayUpload || '') : '',
        mondayUploadError: officialFillSentRef.current ? (status.mondayUploadError || '') : '',
        detail: '',
      }))
      void rememberRoutineTranslation(status).then(async () => {
        if (!pendingFillAfterTranslationRef.current) return
        const awaitingId = String(translationAwaitingRef.current?.jobId || '')
        if (awaitingId && String(status.jobId || '') !== awaitingId) return
        const source = await savedTranslationText()
        if (!source) {
          pendingFillAfterTranslationRef.current = false
          setAsyncFlow({
            phase: 'error',
            message: 'התרגום החדש לא תואם את הטופס הנוכחי. בדקו את התרגום ושלחו שוב למילוי.',
          })
          return
        }
        pendingFillAfterTranslationRef.current = false
        setRerunBusy(true)
        try {
          await sendCurrentFormToAutofill(source, { retry: true })
        } catch (e) {
          setAsyncFlow({ phase: 'error', message: e?.message || 'המילוי לא התחיל.' })
        } finally {
          setRerunBusy(false)
        }
      })
      return
    }
    if (status.status === 'invalid') {
      setTranslateUi((state) => ({
        ...state,
        open: reviewDialogOpen(state, reveal),
        loading: false,
        phase: 'invalid',
        issues: Array.isArray(status.issues) ? status.issues : [],
        warnings: [],
        text: '',
        error: '',
        detail: '',
        jobId: status.jobId || state.jobId,
      }))
      if (pendingFillAfterTranslationRef.current) {
        const awaitingId = String(translationAwaitingRef.current?.jobId || '')
        if (!awaitingId || awaitingId === String(status.jobId || '')) {
          pendingFillAfterTranslationRef.current = false
          setAsyncFlow({ phase: 'error', message: 'התרגום החדש לא הושלם, אז המילוי לא נשלח.' })
        }
      }
      return
    }
    const failed = status.status === 'timeout' ? 'timeout' : 'error'
    if (pendingFillAfterTranslationRef.current) {
      const awaitingId = String(translationAwaitingRef.current?.jobId || '')
      if (!awaitingId || awaitingId === String(status.jobId || '')) {
        pendingFillAfterTranslationRef.current = false
        setAsyncFlow({ phase: 'error', message: 'התרגום החדש לא הושלם, אז המילוי לא נשלח.' })
      }
    }
    setTranslateUi((state) => ({
      ...state,
      open: reviewDialogOpen(state, reveal),
      loading: false,
      phase: failed,
      detail: status.detail || '',
      error: status.detail || (failed === 'timeout' ? 'התרגום לא הסתיים בזמן.' : 'התרגום נכשל.'),
      text: '',
      jobId: status.jobId || state.jobId,
    }))
  }

  function startTranslatePoll(formId) {
    stopTranslatePoll()
    const tick = async () => {
      try {
        const status = await fetchDs160TranslationStatus(formId)
        applyRemoteTranslation(status)
        const mondayWaiting = status.mondayUpload === 'pending' || !status.mondayUpload
        if (
          officialFillSentRef.current &&
          mondayAfterApprovalRef.current &&
          status.status === 'valid' &&
          status.pdfStatus === 'done' &&
          mondayWaiting
        ) {
          mondayAfterApprovalRef.current = false
          void requestTranslationMondayUpload(formId)
        }
        if (!translationJobNeedsPoll(status)) stopTranslatePoll()
      } catch {
        /* a missed poll should not abandon the job */
      }
    }
    void tick()
    translatePollRef.current = window.setInterval(() => { void tick() }, 4000)
  }

  function jumpToTranslateIssue(field) {
    translateDismissedRef.current = true
    setTranslateUi((state) => ({ ...state, open: false }))
    showMissingField(field)
  }

  function openTranslationReview() {
    translateDismissedRef.current = false
    setTranslateUi((state) => ({ ...state, open: true }))
  }

  async function requestTranslationMondayUpload(formKey, options = {}) {
    const explicit = options.explicit === true
    const config = flowStagesRef.current
    if (!isStageEnabled(config, 'monday')) return
    if (!explicit && !isStageAuto(config, 'monday')) return
    if (mondayUploadFlightRef.current) return
    mondayUploadFlightRef.current = true
    mondayAfterApprovalRef.current = true
    setTranslateUi((state) => ({
      ...state,
      open: translateDismissedRef.current ? false : state.open,
      mondayUpload: 'pending',
      mondayUploadError: '',
    }))
    try {
      const result = await retryDs160MondayUpload(formKey, globalThis.fetch, {
        automatic: !explicit,
        retry: explicit,
      })
      const upload = result.mondayUpload || ''
      mondayAfterApprovalRef.current = upload === 'pending'
      setTranslateUi((state) => ({
        ...state,
        open: translateDismissedRef.current ? false : state.open,
        mondayUpload: upload || state.mondayUpload,
        mondayUploadError: result.mondayUploadError || '',
      }))
    } catch (e) {
      mondayAfterApprovalRef.current = false
      setTranslateUi((state) => ({
        ...state,
        open: translateDismissedRef.current ? false : state.open,
        mondayUpload: 'failed',
        mondayUploadError: e?.message || 'העלאה ל-Monday נכשלה',
      }))
    } finally {
      mondayUploadFlightRef.current = false
    }
  }

  async function retryTranslationMonday() {
    if (!isStageRetryable(flowStagesRef.current, 'monday')) return
    const formKey = formUUIDRef.current || storageFormId
    setTranslateUi((state) => ({ ...state, mondayUpload: 'pending', mondayUploadError: '' }))
    try {
      const result = await retryDs160MondayUpload(formKey, globalThis.fetch, { retry: true })
      setTranslateUi((state) => ({
        ...state,
        mondayUpload: result.mondayUpload || state.mondayUpload,
        mondayUploadError: result.mondayUploadError || '',
      }))
    } catch (e) {
      setTranslateUi((state) => ({
        ...state,
        mondayUpload: 'failed',
        mondayUploadError: e?.message || 'העלאה ל-Monday נכשלה',
      }))
    }
  }

  async function handleTranslateToEnglish({ withSave = false, force = false, fresh = false } = {}) {
    if (!isStageEnabled(flowStagesRef.current, 'translation')) {
      setTranslateUi((state) => ({ ...state, loading: false, error: 'השלב כבוי כרגע.' }))
      return false
    }
    if (force && !isStageRetryable(flowStagesRef.current, 'translation')) {
      setTranslateUi((state) => ({ ...state, loading: false, error: 'אי אפשר להריץ את השלב הזה שוב.' }))
      return false
    }
    let mode
    try {
      mode = await currentTranslateMode()
    } catch (e) {
      setTranslateUi((state) => ({
        ...state,
        loading: false,
        error: e?.message || 'לא ניתן לדעת את מצב התרגום',
      }))
      return false
    }
    const rewriteIntake = translatorRewritesIntake(mode)
    if (rewriteIntake) {
      ensureCityOnlyHotelStreet()
      repairPackedUsAddresses()
    }
    if (pendingDocumentCount(getValues('ocrReviews')) > 0) {
      setTranslateUi((state) => ({
        ...state,
        loading: false,
        error: 'יש לאשר את פרטי המסמכים לפני השליחה.',
      }))
      return false
    }
    const values = getValues()
    if (rewriteIntake) {
      const hasContactPerson =
        String(values.contactSurnames ?? '').trim() &&
        String(values.contactGivenNames ?? '').trim()
      const hasContactOrganization = String(values.contactOrganization ?? '').trim()
      if (hasContactOrganization && !hasContactPerson) {
        setValue('contactNameDoNotKnow', true)
        setValue('contactSurnames', '')
        setValue('contactGivenNames', '')
      } else if (hasContactPerson && !hasContactOrganization) {
        setValue('contactOrganizationDoNotKnow', true)
        setValue('contactOrganization', '')
      }
    }
    const missing = validateForTranslation(getValues())
    if (missing.size > 0) {
      setErrorsRevealed(true)
      setTranslateUi((s) => ({ ...s, loading: false, error: '' }))
      return false
    }
    if (unconfirmedLogicalWarnings(getValues()).length) {
      scrollToLogicalWarnings()
      setTranslateUi((state) => ({ ...state, loading: false, error: '' }))
      return false
    }
    setErrorsRevealed(false)
    recordExecution()
    const persisted = await onSaveDraft(withSave ? undefined : { quiet: true })
    if (!persisted) {
      setTranslateUi((state) => ({
        ...state,
        loading: false,
        error: 'השמירה נכשלה, אז התרגום לא התחיל.',
      }))
      return false
    }
    const valuesForTranslate = getValues()
    const fp = buildTranslationFingerprint(
      serializeFormValuesForJson(valuesForTranslate).data,
      s3DocumentsRef.current,
      {},
    )
    translateDismissedRef.current = false
    const forceJob = force
      || translateUi.phase === 'error'
      || translateUi.phase === 'timeout'
      || translateUi.phase === 'invalid'
    const savedText = !fresh && !forceJob ? await savedTranslationText() : ''
    const cached = savedText ? normalizeStoredTranslation(translationRef.current) : null
    if (cached) {
      setTranslateUi({
        open: true,
        text: cached.translated,
        attachmentLabels: cached.attachmentLabels,
        pdfBase64: '',
        loading: false,
        error: '',
        phase: '',
        issues: [],
        warnings: [],
        jobId: '',
        pdfUrl: '',
        fileName: '',
        pdfStatus: '',
        mondayUpload: '',
        mondayUploadError: '',
        detail: '',
        reused: true,
      })
      const formKey = formUUIDRef.current || storageFormId
      void fetchDs160TranslationStatus(formKey)
        .then((status) => {
          if (status?.status !== 'valid' || String(status.reviewText || '') !== cached.translated) return
          setTranslateUi((state) => (
            state.reused && state.text === cached.translated
              ? {
                ...state,
                phase: 'valid',
                pdfUrl: status.pdfUrl || '',
                fileName: status.fileName || '',
                pdfStatus: status.pdfStatus || '',
                warnings: Array.isArray(status.warnings) ? status.warnings : [],
                mondayUpload: officialFillSentRef.current ? (status.mondayUpload || '') : '',
                mondayUploadError: officialFillSentRef.current ? (status.mondayUploadError || '') : '',
                jobId: status.jobId || '',
              }
              : state
          ))
        })
        .catch(() => {})
      void fetchTranslationPdfBase64(storageFormId)
        .then((pdfBase64) => {
          if (!pdfBase64) return
          setTranslateUi((state) => (
            state.reused && state.text === cached.translated ? { ...state, pdfBase64 } : state
          ))
        })
        .catch((e) => console.warn('[translation pdf] load failed', e))
      if (!translationPersistedRef.current) {
        try {
          await saveFormBlobPayload(
            buildN8nBody('draft', valuesForTranslate, s3DocumentsRef.current),
            loadedBlobKeyRef.current ?? undefined,
          )
          translationPersistedRef.current = true
        } catch (e) {
          console.warn('[translation blob] save failed', e)
        }
      }
      return true
    }
    setTranslateUi((s) => ({ ...s, loading: true, error: '', reused: false }))
    const formKey = formUUIDRef.current || storageFormId
    try {
      const started = await startDs160Translation({
        formId: formKey,
        pathname: loadedBlobKeyRef.current || undefined,
        force: forceJob,
      })
      if (started?.jobId) {
        translationAwaitingRef.current = { fingerprint: fp, jobId: String(started.jobId) }
      }
      if (started?.mode === 'openai') {
        stopTranslatePoll()
        let translated = ''
        let attachmentLabels = []
        let pdfBase64 = ''
        let resolvedPostalCodes = null
        try {
          const result = await translateFormToEnglish(valuesForTranslate, {
            s3Documents: s3DocumentsRef.current,
          })
          translated = result.translated
          attachmentLabels = result.attachmentLabels
          pdfBase64 = result.pdfBase64
          resolvedPostalCodes = result.resolvedPostalCodes || null
          if (resolvedPostalCodes?.addressZip) {
            setValue('addressZip', resolvedPostalCodes.addressZip, { shouldDirty: true })
          }
          if (resolvedPostalCodes?.mailingZip) {
            setValue('mailingZip', resolvedPostalCodes.mailingZip, { shouldDirty: true })
          }
        } catch (e) {
          setTranslateUi((s) => ({
            ...s,
            loading: false,
            open: false,
            phase: '',
            error: e?.message || 'שגיאת תרגום',
          }))
          return false
        }
        if (pdfBase64) {
          try {
            const pdfDoc = await uploadTranslationPdf(storageFormId, pdfBase64)
            if (pdfDoc) {
              s3DocumentsRef.current = mergeS3DocumentsByField(s3DocumentsRef.current, [pdfDoc])
            }
          } catch (e) {
            console.warn('[translation pdf] upload failed', e)
          }
        }
        const fingerprinted = { ...valuesForTranslate }
        if (resolvedPostalCodes?.addressZip) fingerprinted.addressZip = resolvedPostalCodes.addressZip
        if (resolvedPostalCodes?.mailingZip) fingerprinted.mailingZip = resolvedPostalCodes.mailingZip
        const savedFp = buildTranslationFingerprint(
          serializeFormValuesForJson(fingerprinted).data,
          s3DocumentsRef.current,
          {},
        )
        const record = {
          fingerprint: savedFp,
          translated,
          attachmentLabels,
          savedAt: new Date().toISOString(),
        }
        translationRef.current = record
        try {
          await saveFormBlobPayload(
            buildN8nBody('draft', fingerprinted, s3DocumentsRef.current),
            loadedBlobKeyRef.current ?? undefined,
          )
          translationPersistedRef.current = true
        } catch (e) {
          console.warn('[translation blob] save failed', e)
        }
        try {
          await saveTranslationCache(storageFormId, {
            fingerprint: savedFp,
            translated,
            attachmentLabels,
            pdfBase64,
          })
        } catch (e) {
          console.warn('[translation cache] save failed', e)
        }
        setTranslateUi({
          open: true,
          text: translated,
          attachmentLabels,
          pdfBase64,
          loading: false,
          error: '',
          phase: '',
          issues: [],
          warnings: [],
          jobId: '',
          pdfUrl: '',
          fileName: '',
          pdfStatus: '',
          mondayUpload: '',
          mondayUploadError: '',
          detail: '',
          reused: false,
        })
        return true
      }
      setTranslateUi((s) => ({
        ...s,
        loading: true,
        open: true,
        phase: 'running',
        jobId: started.jobId || '',
      }))
      startTranslatePoll(formKey)
      return true
    } catch (e) {
      stopTranslatePoll()
      setTranslateUi((s) => ({
        ...s,
        loading: false,
        open: true,
        phase: 'error',
        error: e?.message || 'שגיאת תרגום',
        detail: e?.detail || e?.message || '',
      }))
      return false
    }
  }

  translatePollApiRef.current = {
    apply: applyRemoteTranslation,
    start: startTranslatePoll,
    stop: stopTranslatePoll,
  }

  function translationMondayFileName() {
    const values = getValues()
    const prefix = applicantFilePrefix({
      firstName: values.firstNameEnglish || values.firstName,
      lastName: values.lastNameEnglish || values.lastName,
    })
    return prefix ? `${prefix}_translation-form.pdf` : 'translation-form.pdf'
  }

  /**
   * Look up the applicant card by phone, then email, and attach the translation PDF.
   * Does not create a card when neither matches.
   * @param {string} pdfBase64
   */
  async function uploadTranslationToMonday(pdfBase64) {
    const pdf = String(pdfBase64 || '').trim()
    if (!pdf) return
    const fingerprint = normalizeStoredTranslation(translationRef.current)?.fingerprint || ''
    setMondayUi((s) => ({ ...s, searching: true, searchError: '', searchResult: null, uploadError: '', uploadSuccess: false }))
    try {
      const destination = await loadMondayContact()
      const hasPhone = destination.phone.length >= 7
      const hasEmail = Boolean(destination.email)
      if (destination.leaderMissing || (!destination.mondayItemId && !hasPhone && !hasEmail)) {
        setMondayUi((s) => ({ ...s, searching: false, searchResult: 'not_found' }))
        return
      }
      let itemId = destination.mondayItemId
      if (!itemId) {
        const found = await searchMondayItem({ phone: destination.phone, email: destination.email })
        if (!found.found) {
          setMondayUi((s) => ({ ...s, searching: false, searchResult: 'not_found' }))
          return
        }
        itemId = found.itemId
      }
      setMondayUi((s) => ({ ...s, searching: false, uploading: true }))
      const result = await sendPdfToMonday({
        applicantName: '',
        pdfBase64: pdf,
        mondayItemId: itemId,
        fileName: translationMondayFileName(),
        updateBody: 'Translation Form',
        automatic: true,
      })
      await rememberMondayCard(destination, result.itemId)
      if (fingerprint) setValue('mondayTranslationFingerprint', fingerprint, { shouldDirty: false })
      try {
        await saveFormBlobPayload(
          buildN8nBody('draft', getValues(), s3DocumentsRef.current),
          loadedBlobKeyRef.current ?? undefined,
        )
      } catch (e) {
        console.warn('[monday translation] persist failed', e)
      }
      setMondayUi((s) => ({
        ...s,
        uploading: false,
        uploadSuccess: true,
        uploadItemId: result.itemId,
        uploadItemUrl: result.itemUrl || '',
        uploadIsNew: false,
      }))
    } catch (e) {
      if (e?.code === 'MONDAY_ITEM_NOT_FOUND' || e?.skipped) {
        setMondayUi((s) => ({ ...s, searching: false, uploading: false, searchResult: 'not_found' }))
        return
      }
      setMondayUi((s) => ({
        ...s,
        searching: false,
        uploading: false,
        uploadError: e?.message || 'העלאה נכשלה',
      }))
      throw e
    }
  }

  const w = {
    firstName: watch('firstName'),
    lastName: watch('lastName'),
    firstNameEnglish: watch('firstNameEnglish'),
    lastNameEnglish: watch('lastNameEnglish'),
    hadPreviousName: watch('hadPreviousName'),
    hasTelecode: watch('hasTelecode'),
    travelingWithOthers: watch('travelingWithOthers'),
    hasForeignCitizenship: watch('hasForeignCitizenship'),
    isPermanentResidentElsewhere: watch('isPermanentResidentElsewhere'),
    foreignNationalities: watch('foreignNationalities'),
    visitedUSBefore: watch('visitedUSBefore'),
    hadUSVisa: watch('hadUSVisa'),
    visaWasCancelled: watch('visaWasCancelled'),
    visaLostOrStolen: watch('visaLostOrStolen'),
    visaNumberDoNotKnow: watch('visaNumberDoNotKnow'),
    refusedOrDeniedUS: watch('refusedOrDeniedUS'),
    immigrantPetition: watch('immigrantPetition'),
    // legacy
    visaRefused: watch('visaRefused'),
    deniedEntryToUS: watch('deniedEntryToUS'),
    illegalStayInUS: watch('illegalStayInUS'),
    appliedForGreenCard: watch('appliedForGreenCard'),
    hasSocialSecurityNumber: watch('hasSocialSecurityNumber'),
    hasTaxpayerID: watch('hasTaxpayerID'),
    hasUSDriversLicense: watch('hasUSDriversLicense'),
    passportLostOrStolen: watch('passportLostOrStolen'),
    hasUSContact: watch('hasUSContact'),
    hasCloseRelativesInUS: watch('hasCloseRelativesInUS'),
    hasOtherRelativesInUS: watch('hasOtherRelativesInUS'),
    fatherInUS: watch('fatherInUS'),
    motherInUS: watch('motherInUS'),
    mailingAddressSame: watch('mailingAddressSame'),
    travelingAsGroup: watch('travelingAsGroup'),
    otherPhonesLastFiveYears: watch('otherPhonesLastFiveYears'),
    otherEmailsLastFiveYears: watch('otherEmailsLastFiveYears'),
    hasWebsiteContent: watch('hasWebsiteContent'),
    currentOccupation: watch('currentOccupation'),
    studentLevel: watch('studentLevel'),
    workedAnotherJobLast5Years: watch('workedAnotherJobLast5Years'),
    attendedHighSchool: watch('attendedHighSchool'),
    hasEducation: watch('hasEducation'),
    hasAcademicDegree: watch('hasAcademicDegree'),
    hasClanOrTribe: watch('hasClanOrTribe'),
    visitedAbroadLast5Years: watch('visitedAbroadLast5Years'),
    servedInMilitary: watch('servedInMilitary'),
    hasParamilitary: watch('hasParamilitary'),
    hasSocialMedia: watch('hasSocialMedia'),
    hasOrganizations: watch('hasOrganizations'),
    hasSpecializedSkills: watch('hasSpecializedSkills'),
    maritalStatus: watch('maritalStatus'),
    spouseAddressType: watch('spouseAddressType'),
    mondayItemId: watch('mondayItemId'),
    specificTravelPlans: watch('specificTravelPlans'),
    hasExactAccommodationAddress: watch('hasExactAccommodationAddress'),
    accommodationCityPreset: watch('accommodationCityPreset'),
    accommodationCity: watch('accommodationCity'),
    accommodationState: watch('accommodationState'),
    communicableDisease: watch('communicableDisease'),
    mentalDisorder: watch('mentalDisorder'),
    drugAbuser: watch('drugAbuser'),
    withheldCustody: watch('withheldCustody'),
    votedIllegally: watch('votedIllegally'),
    renouncedCitizenship: watch('renouncedCitizenship'),
    publicSchoolWithoutReimbursement: watch('publicSchoolWithoutReimbursement'),
    removalHearing: watch('removalHearing'),
    immigrationFraud: watch('immigrationFraud'),
    failedToAttendHearing: watch('failedToAttendHearing'),
    visaViolation: watch('visaViolation'),
    deportedFromCountry: watch('deportedFromCountry'),
    espionage: watch('espionage'),
    terroristActivities: watch('terroristActivities'),
    supportedTerrorists: watch('supportedTerrorists'),
    terroristMember: watch('terroristMember'),
    spouseOfTerrorist: watch('spouseOfTerrorist'),
    genocide: watch('genocide'),
    torture: watch('torture'),
    extrajudicialKillings: watch('extrajudicialKillings'),
    childSoldiers: watch('childSoldiers'),
    religiousFreedomViolations: watch('religiousFreedomViolations'),
    populationControls: watch('populationControls'),
    organTransplantation: watch('organTransplantation'),
    arrestedOrConvicted: watch('arrestedOrConvicted'),
    violatedControlledSubstances: watch('violatedControlledSubstances'),
    engagedInProstitution: watch('engagedInProstitution'),
    moneyLaundering: watch('moneyLaundering'),
    humanTrafficking: watch('humanTrafficking'),
    aidedHumanTrafficking: watch('aidedHumanTrafficking'),
    spouseOfTrafficker: watch('spouseOfTrafficker'),
    selfPaying: watch('selfPaying'),
    tripPayerType: watch('tripPayerType'),
    tripPayerSameAddress: watch('tripPayerSameAddress'),
  }

  useEffect(() => {
    if (!translatorRewritesIntake(intakeTranslateMode)) return
    if (w.hasUSContact !== 'no') return
    setValue('contactSurnames', '')
    setValue('contactGivenNames', '')
    setValue('contactNameDoNotKnow', true)
    setValue('contactOrganization', 'HOTELS')
    setValue('contactOrganizationDoNotKnow', false)
    setValue('contactRelationship', 'OTHER')
    setValue('contactStreet', 'HOTELS')
    setValue('contactStreet2', '')
    setValue('contactCity', w.accommodationCity || '')
    setValue('contactState', w.accommodationState || '')
    setValue('contactZip', '')
    setValue('contactZipNA', true)
    setValue('contactPhone', '0000000000')
    setValue('contactEmail', '')
    setValue('contactEmailDoesNotApply', true)
  }, [intakeTranslateMode, w.hasUSContact, w.accommodationCity, w.accommodationState, setValue])

  const felonyAnswerRef = useRef(undefined)
  useEffect(() => {
    const answer = w.arrestedOrConvicted
    if (answer === 'yes' && felonyAnswerRef.current !== 'yes') {
      setSecuritySectionOpen(true)
    }
    felonyAnswerRef.current = answer
  }, [w.arrestedOrConvicted])

  const allFormValues = watch()
  const watchedSnapshot = useMemo(() => {
    try {
      return JSON.stringify(serializeFormValuesForJson(allFormValues).data)
    } catch {
      return ''
    }
  }, [allFormValues])

  useEffect(() => {
    if (hydratingRef.current) return undefined
    const kind = snapshotChangeKind({
      edited: userEditedRef.current,
      gestureAt: editGestureAtRef.current,
      now: Date.now(),
      baseline: baselineRef.current,
      current: getSerializableSnapshot(),
    })
    if (kind !== 'user') {
      if (kind === 'automatic') acceptLoadedSnapshot()
      return undefined
    }
    userEditedRef.current = true
    const timer = window.setTimeout(() => {
      if (hydratingRef.current || !userEditedRef.current || !hasUnsavedChangesRef.current()) return
      void onSaveDraftRef.current({ quiet: true })
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [watchedSnapshot])

  const translationErrors = useMemo(() => {
    const missing = validateForTranslation(allFormValues)
    const visible = new Set()
    const revealAll = errorsRevealed || missingViewOpen
    for (const path of missing) {
      if (revealAll || touchedFieldsRef.current.has(path)) visible.add(path)
    }
    if (missingViewOpen) {
      for (const item of calculateCompleteness(allFormValues).missingFields) visible.add(item.field)
    }
    return visible
  }, [allFormValues, errorsRevealed, missingViewOpen, touchedVersion])

  function rememberTouchedField(event) {
    const target = event.target
    const named = typeof target?.name === 'string' ? target.name : ''
    const holder = typeof target?.closest === 'function' ? target.closest('[id^="field-"]') : null
    const fromId = holder?.id?.startsWith('field-') ? holder.id.slice('field-'.length) : ''
    const path = named || fromId
    if (!path || path === 'securitySectionToggle' || touchedFieldsRef.current.has(path)) return
    touchedFieldsRef.current.add(path)
    setTouchedVersion((version) => version + 1)
  }

  function getFieldError(path) {
    if (!path) return undefined
    const rhfErr = errors
      ? path.split('.').reduce((acc, key) => (acc == null ? undefined : /** @type {Record<string, unknown>} */ (acc)[key]), /** @type {unknown} */ (errors))
      : undefined
    if (rhfErr) return rhfErr
    if (fieldAtPathTooLong(allFormValues, path)) {
      const currentValue = path.split('.').reduce(
        (acc, key) => (acc == null ? undefined : /** @type {Record<string, unknown>} */ (acc)[key]),
        /** @type {unknown} */ (allFormValues)
      )
      return { message: fieldTooLongMessage(path, currentValue) }
    }
    if (translationErrors.has(path)) {
      const currentValue = path.split('.').reduce(
        (acc, key) => (acc == null ? undefined : /** @type {Record<string, unknown>} */ (acc)[key]),
        /** @type {unknown} */ (allFormValues)
      )
      if (currentValue) return undefined
      if (/^formerSpouses\.\d+\.birthCountry$/.test(path)) {
        return { message: 'יש למלא מדינת לידה של בן/בת הזוג לשעבר' }
      }
      return { message: 'שדה חובה' }
    }
    return undefined
  }

  function renderTranslatedText(text) {
    const normalized = String(text || '')
      .replace(/^#\s*DS160_FORM_ID\b.*(?:\r?\n)?/gim, '')
      .replace(/^\n+/, '')
      .replace(/\n{3,}/g, '\n\n')
    const lines = normalized.split('\n')
    const HIGHLIGHT_PATTERNS = [
      /hold or have you held another nationality\?.*YES/i,
      /permanent resident of another country\?.*YES/i,
      /been in the united states\?.*YES/i,
      /been issued a u\.s\. visa\?.*YES/i,
      /refused.*visa.*YES/i,
      /denied admission.*YES/i,
      /immediate relatives in the united states\?.*YES/i,
    ]
    let inSecurity = false
    return lines.map((line, i) => {
      if (line.includes('SECURITY & BACKGROUND')) inSecurity = true
      else if (line.startsWith('🟦')) inSecurity = false
      const isHighlighted =
        HIGHLIGHT_PATTERNS.some((p) => p.test(line)) ||
        (inSecurity && /YES\s*$/.test(line))
      return isHighlighted ? (
        <mark key={i} className="bg-yellow-200 rounded-xl px-0.5 whitespace-pre-wrap block">
          {line + '\n'}
        </mark>
      ) : (
        <span key={i} className="whitespace-pre-wrap">
          {line + '\n'}
        </span>
      )
    })
  }

  const foreignPassportFailure = Object.entries(foreignPassportOcr).find(
    ([, value]) => value?.status === 'error' && value.message,
  )
  const activeFailure = translateUi.error
    ? { message: translateUi.error, dismiss: () => setTranslateUi((s) => ({ ...s, error: '' })) }
    : asyncFlow.phase === 'error' && asyncFlow.message
      ? { message: asyncFlow.message, dismiss: () => setAsyncFlow({ phase: 'idle', message: '' }) }
      : passportOcr.status === 'error' && passportOcr.message
        ? { message: passportOcr.message, dismiss: () => setPassportOcr((s) => ({ ...s, message: '' })) }
        : foreignPassportFailure
          ? {
              message: foreignPassportFailure[1].message,
              dismiss: () => setForeignPassportOcr((prev) => ({
                ...prev,
                [foreignPassportFailure[0]]: { ...prev[foreignPassportFailure[0]], message: '' },
              })),
            }
          : socialSecurityOcr.status === 'error' && socialSecurityOcr.message
            ? { message: socialSecurityOcr.message, dismiss: () => setSocialSecurityOcr((s) => ({ ...s, message: '' })) }
            : usLicenseOcr.status === 'error' && usLicenseOcr.message
              ? { message: usLicenseOcr.message, dismiss: () => setUsLicenseOcr((s) => ({ ...s, message: '' })) }
              : previousVisaOcr.status === 'error' && previousVisaOcr.message
                ? { message: previousVisaOcr.message, dismiss: () => setPreviousVisaOcr((s) => ({ ...s, message: '' })) }
                : mondayUi.searchError
                    ? { message: mondayUi.searchError, dismiss: () => setMondayUi((s) => ({ ...s, searchError: '' })) }
                    : mondayUi.uploadError
                      ? { message: mondayUi.uploadError, dismiss: () => setMondayUi((s) => ({ ...s, uploadError: '' })) }
                      : exitSaveError
                        ? { message: exitSaveError, dismiss: () => setExitSaveError('') }
                        : null

  const contactSurnamesError = getFieldError('contactSurnames')
  const contactGivenNamesError = getFieldError('contactGivenNames')
  const contactOrganizationError = getFieldError('contactOrganization')
  const completeness = calculateCompleteness(allFormValues)
  const hasTranslation = translationReady || Boolean(String(translateUi.text || '').trim())
  const liveDs160FilledAt = effectiveDs160FilledAt({
    ds160FilledAt: initialBlob?.ds160FilledAt,
    roundStartedAt: roundStartedAtRef.current || initialBlob?.roundStartedAt,
  })
  const roundStillFresh = Boolean(roundStartedAtRef.current || initialBlob?.roundStartedAt)
    && !hasTranslation
    && (applicantStatus === 'draft' || !applicantStatus)
    && !officialDs160Complete({ fillStatus: applicantStatus, ds160FilledAt: liveDs160FilledAt })
  const stepsSettled = !roundStillFresh && officialDs160Complete({
    fillStatus: applicantStatus,
    ds160FilledAt: liveDs160FilledAt,
  })
  const flowRecord = {
    fillStatus: applicantStatus,
    pipeline: roundStillFresh ? 'fresh' : stepsSettled ? 'settled' : '',
    fillDetail: applicantDetail,
    isComplete: completeness.isComplete,
    missingCount: completeness.missingFields.length,
    mondayItemId: mondayItemIdWatch,
    mondayDs160PdfKeys: watch('mondayDs160PdfKeys'),
    i94Status: i94RunStatus,
    i94Detail: i94RunDetail,
    translationRunning: translateUi.loading || translateUi.phase === 'running',
    translationFailed: Boolean(String(translateUi.error || '').trim()),
    translationDetail: translateUi.error,
    mondayFailed: submittedPdfMonday.status === 'error' || submittedPdfMonday.status === 'not_found',
    mondayDetail: submittedPdfMonday.status === 'not_found'
      ? 'לא נמצא כרטיס'
      : submittedPdfMonday.message,
    signupStatus,
    signupDetail,
    paymentStatus,
    paymentDetail,
  }
  const sectionNav = [
    { label: 'מידע אישי', id: 'section-personal' },
    { label: 'כתובות', id: 'section-address' },
    { label: 'פרטי קשר', id: 'section-contact' },
    { label: 'תכנון נסיעה', id: 'section-travel' },
    { label: 'ביקורים קודמים', id: 'section-prior-visits' },
    { label: 'איש קשר בארה"ב', id: 'section-us-contact' },
    { label: 'משפחה', id: 'section-family' },
    { label: 'תעסוקה', id: 'section-employment' },
    { label: 'השכלה', id: 'section-education' },
    { label: 'שירות צבאי', id: 'section-military' },
    { label: 'ביטחון', id: 'section-security' },
    { label: 'רשתות חברתיות', id: 'section-social' },
    { label: 'ראיון', id: 'section-interview' },
    ...(!guestMode && submittedPdfs.length > 0 ? [{ label: 'קבצי DS-160', id: 'section-ds160-pdfs' }] : []),
  ]
  const sectionStatusById = Object.fromEntries(
    sectionNav.map((section) => [section.id, sectionCompletion(section.id, completeness.missingFields, allFormValues)]),
  )
  const formBarRef = useRef(null)
  const sectionNavRef = useRef(null)
  const [activeSectionId, setActiveSectionId] = useState(sectionNav[0]?.id || 'section-personal')
  const sectionIdsKey = sectionNav.map((section) => section.id).join('|')
  const [formBarHeight, setFormBarHeight] = useState(0)

  useLayoutEffect(() => {
    const bar = formBarRef.current
    if (!bar) return undefined
    const update = () => setFormBarHeight(Math.ceil(bar.getBoundingClientRect().height))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const nav = sectionNavRef.current
    if (!nav) return undefined
    function onWheel(event) {
      const list = nav.querySelector('[data-section-nav]')
      const delta = event.deltaY
      if (!list || delta === 0) {
        event.preventDefault()
        return
      }
      const max = list.scrollHeight - list.clientHeight
      const next = list.scrollTop + delta
      if (max <= 1 || next < 0 || next > max) event.preventDefault()
    }
    nav.addEventListener('wheel', onWheel, { passive: false })
    return () => nav.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const ids = sectionIdsKey.split('|').filter(Boolean)
    const nodes = ids.map((id) => document.getElementById(id)).filter(Boolean)
    if (!nodes.length) return undefined
    const root = nodes[0].closest('main')
    const visible = new Map()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.set(entry.target.id, entry.boundingClientRect.top)
        else visible.delete(entry.target.id)
      }
      if (!visible.size) return
      const next = [...visible.entries()].sort((a, b) => b[1] - a[1])[0][0]
      setActiveSectionId((current) => (current === next ? current : next))
    }, {
      root: root instanceof HTMLElement ? root : null,
      rootMargin: '-12% 0px -68% 0px',
      threshold: [0, 0.15, 0.4],
    })
    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [sectionIdsKey])

  useEffect(() => {
    const chip = document.querySelector(`[data-section-chip="${activeSectionId}"]`)
    const scroller = chip?.closest('[data-section-chips]')
    if (!chip || !scroller) return
    const target = chip.offsetLeft - (scroller.clientWidth - chip.offsetWidth) / 2
    scroller.scrollTo({ left: Math.max(0, target), behavior: 'smooth' })
  }, [activeSectionId])

  useEffect(() => {
    translateDismissedRef.current = false
    setTranslateUi((state) => (state.open ? { ...state, open: false } : state))
    if (guestMode) return undefined
    const formId = formUUIDRef.current || storageFormId
    if (!formId || formId === 'incomplete') return undefined
    let cancelled = false
    fetchDs160TranslationStatus(formId)
      .then((status) => {
        if (cancelled) return
        if (!translationJobNeedsPoll(status)) return
        translatePollApiRef.current.apply(status, { reveal: translationReviewShouldOpen(status) })
        translatePollApiRef.current.start(formId)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      translatePollApiRef.current.stop()
    }
  }, [guestMode, storageFormId])

  const hebrewFirst = String(w.firstName || '').trim()
  const hebrewLast = String(w.lastName || '').trim()
  const englishFirst = String(w.firstNameEnglish || '').trim()
  const englishLast = String(w.lastNameEnglish || '').trim()
  const applicantName = hebrewFirst && hebrewLast
    ? `${hebrewFirst} ${hebrewLast}`
    : (hebrewFirst || hebrewLast || (
      englishFirst && englishLast ? `${englishFirst} ${englishLast}` : 'בקשה חדשה'
    ))
  const guestCanSubmit = validateForTranslation(allFormValues).size === 0
  const logicalWarnings = detectLogicalWarnings(allFormValues)
  const warningsConfirmed = logicalWarningsConfirmed(allFormValues, logicalWarnings)
  const warningsBlockSubmit = logicalWarnings.length > 0 && !warningsConfirmed && guestCanSubmit
  const reviewMissingFields = missingFieldsInReviewText(translateUi.text)
  const guestSectionsDone = sectionNav.filter((section) => sectionStatusById[section.id] === 'complete').length
  const guestSectionTotal = sectionNav.length
  const guestProgressPct = guestSectionTotal ? Math.round((guestSectionsDone / guestSectionTotal) * 100) : 0
  const displayTitle = guestMode ? (applicantName === 'בקשה חדשה' ? 'השאלון שלי' : applicantName) : applicantName
  const unverifiedDocuments = pendingDocumentCount(allFormValues.ocrReviews)
  const readiness = readinessCopy({
    missing: completeness.missingFields.length,
    unverified: unverifiedDocuments,
  })
  const submitBusy = asyncFlow.phase === 'working' || translateUi.loading || translateUi.phase === 'running'
  const submitLabel = primarySubmitLabel({ guest: guestMode, mode: returnMode, busy: submitBusy })
  const changedPathList = useMemo(() => {
    if ((returnMode !== 'correction' && returnMode !== 'refusal') || baselineVersion < 0) return []
    if (!submissionBaselineRef.current) return []
    const { data } = serializeFormValuesForJson(allFormValues)
    return changedFieldPaths(submissionBaselineRef.current, comparableSnapshot(data))
  }, [returnMode, allFormValues, baselineVersion])
  const changedLookup = useMemo(() => {
    const paths = new Set(changedPathList)
    return (name) => paths.has(name)
  }, [changedPathList])
  const saveDisabled = submitBusy || (!guestMode && (!String(w.firstName || '').trim() || !String(w.lastName || '').trim()))
  const missingFieldItems = completeness.missingFields.map((item) => {
    const root = String(item.field || '').split('.')[0]
    const sectionId = FIELD_SECTION[root] || ''
    const section = sectionNav.find((entry) => entry.id === sectionId)?.label || 'שדות נוספים'
    const raw = String(item.label || '').trim()
    return {
      field: item.field,
      section,
      label: raw && raw !== item.field ? raw : 'שדה שחסר למלא',
    }
  })

  function runMissingPlan(plan) {
    applyMissingFieldsPlan(plan, {
      setOpen: setMissingViewOpen,
      setFocus: setMissingFocusField,
      expandSecurity: () => setSecuritySectionOpen(true),
      clearMarks: () => clearMissingFieldMarks(document),
      jump: (field) => {
        window.setTimeout(() => {
          const jumped = applyMissingFieldJump(document, field)
          if (!jumped.found && plan.expandSecurity) {
            scrollElementIntoView(document.getElementById('section-security'), { block: 'start' })
          }
        }, plan.expandSecurity ? 120 : 30)
      },
    })
  }

  function showMissingField(field) {
    const target = field || completeness.missingFields[0]?.field || ''
    if (!target) return
    runMissingPlan(planMissingFieldJump({ field: target }))
  }

  function toggleMissingFields() {
    runMissingPlan(planMissingFieldsToggle({
      open: missingViewOpen,
      missingFields: completeness.missingFields,
    }))
  }

  function scrollToPendingDocument(reviews) {
    const key = firstPendingDocumentKey(reviews)
    const target = key ? document.getElementById(`document-check-${key}`) : null
    if (target) {
      scrollElementIntoView(target, { block: 'center', mark: true, focus: true })
      return
    }
    scrollElementIntoView(document.getElementById('section-personal'), { block: 'start' })
  }

  function closeMissingFields() {
    if (!missingViewOpen) return
    runMissingPlan(planMissingFieldsToggle({
      open: true,
      missingFields: completeness.missingFields,
    }))
  }

  function onMissingIndicatorClick() {
    const plan = readinessClickPlan({
      open: missingViewOpen,
      missingFields: completeness.missingFields,
      unverified: unverifiedDocuments,
      warningsBlock: warningsBlockSubmit,
    })
    if (plan.kind === 'missing') {
      runMissingPlan(plan)
      return
    }
    if (plan.kind === 'warnings') {
      scrollToLogicalWarnings()
      return
    }
    if (plan.kind === 'document') scrollToPendingDocument(allFormValues.ocrReviews)
  }

  const submitGuestForm = async () => {
    const missing = validateForTranslation(getValues())
    setErrorsRevealed(true)
    if (missing.size > 0) {
      setAsyncFlow({
        phase: 'error',
        message: 'אי אפשר לשלוח עדיין. השדות החסרים מסומנים באדום. אפשר לשמור ולהמשיך אחר כך.',
      })
      const firstField = [...missing][0]
      showMissingField(firstField)
      return false
    }
    if (pendingDocumentCount(getValues('ocrReviews')) > 0) {
      setAsyncFlow({
        phase: 'error',
        message: 'יש לאשר את פרטי המסמכים לפני השליחה.',
      })
      scrollToPendingDocument(getValues('ocrReviews'))
      return false
    }
    if (unconfirmedLogicalWarnings(getValues()).length) {
      scrollToLogicalWarnings()
      return false
    }
    const staged = stageSubmission()
    const previousExecution = executionRef.current
    recordExecution()
    const ok = await onSaveDraft()
    if (!ok) {
      staged.rollback()
      executionRef.current = previousExecution
      setSubmittedAt(previousExecution?.submittedAt ? new Date(previousExecution.submittedAt) : null)
      syncPendingSubmit()
      return false
    }
    staged.commit()
    return true
  }

  async function startNewSubmission() {
    if (newSubmissionBusy) return
    const formKey = formUUIDRef.current || storageFormId
    setNewSubmissionBusy(true)
    try {
      let stamp = new Date().toISOString()
      if (!guestMode) {
        const saved = await resetApplicantSteps(formKey)
        stamp = saved.roundStartedAt || stamp
      }
      roundStartedAtRef.current = stamp
      translationRef.current = null
      setTranslationReady(false)
      stopTranslatePoll()
      translateDismissedRef.current = true
      rememberedTranslateJobRef.current = ''
      translationAwaitingRef.current = null
      pendingFillAfterTranslationRef.current = false
      officialFillSentRef.current = false
      setTranslateUi({
        open: false,
        text: '',
        loading: false,
        error: '',
        attachmentLabels: [],
        pdfBase64: '',
        phase: '',
        issues: [],
        warnings: [],
        jobId: '',
        pdfUrl: '',
        fileName: '',
        pdfStatus: '',
        mondayUpload: '',
        mondayUploadError: '',
        detail: '',
      })
      signupStatusAtRef.current = stamp
      setSignupStatus('')
      setSignupDetail('')
      paymentStatusAtRef.current = stamp
      setPaymentStatus('')
      setPaymentDetail('')
      applyApplicantStatus('draft', stamp, '')
      setReturnMode('edit')
      setSubmittedPdfMonday({ status: '', itemId: '', message: '' })
      setGrokFillNote('')
      setGrokFillFailed(false)
      try {
        await clearTranslationCache(storageFormId)
      } catch {
        /* the saved form no longer carries the translation */
      }
      await onSaveDraft({ quiet: true })
    } catch (error) {
      setAsyncFlow({ phase: 'error', message: error?.message || 'לא הצלחנו לפתוח הגשה חדשה.' })
    } finally {
      setNewSubmissionBusy(false)
    }
  }

  function finishLeave(allowed) {
    setLeavePromptOpen(false)
    const resolve = leaveResolverRef.current
    leaveResolverRef.current = null
    if (resolve) resolve(allowed)
  }

  async function submitAndLeave() {
    try {
      const ok = guestMode ? await submitGuestForm() : await handleSubmitForAutofill()
      finishLeave(Boolean(ok))
    } catch {
      finishLeave(false)
    }
  }

  const statusLabel = saveStatusLabel({
    phase: savePhase,
    savedAt: savedAtDate,
    submittedAt,
    pendingSubmit,
  })

  return (
    <GuestModeContext.Provider value={guestMode}>
    <ChangedFieldsContext.Provider value={changedLookup}>
    <div dir="rtl" className="bg-paper pb-20 font-sans text-right">
      <ErrorNotice message={activeFailure?.message || ''} onClose={() => activeFailure?.dismiss()} />
      <LoadingOverlay
        message={
          mondayUi.uploading ? 'מעלה PDF…' :
          mondayUi.searching ? 'מחפש את הכרטיס…' :
          asyncFlow.phase === 'working' ? (asyncFlow.message || 'שומר…') :
          null
        }
      />
      <div ref={formBarRef} data-form-sticky className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
        <div dir="rtl" className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="max-w-[20rem] truncate text-xl font-bold text-ink">{displayTitle}</h1>
            {!guestMode && (
              <PerformingAgentTag email={initialBlob?.performingAgentEmail} label={initialBlob?.performingAgentLabel} />
            )}
            {!guestMode && initialBlob?.createdSource && (
              <span className="text-[11px] text-slate-500">
                מקור: {initialBlob.createdSource === 'monday' ? 'Monday' : 'פורטל'}
                {initialBlob.performingAgentSource ? ` · שיוך: ${initialBlob.performingAgentSource}` : ''}
              </span>
            )}
            {!guestMode && linkedToParent && (
              <span className="max-w-[14rem] truncate rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-900">
                מקושר אל {parentLinkName || 'טופס אחר'}
              </span>
            )}
            {statusLabel ? (
              <span className="self-center text-xs text-slate-500" role="status">{statusLabel}</span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {missingFieldItems.length > 0 && (
              <button
                type="button"
                onClick={toggleMissingFields}
                aria-expanded={missingViewOpen}
                aria-controls="missing-fields-list"
                className="text-sm font-semibold text-amber-800 underline decoration-amber-300 underline-offset-2"
              >
                {missingFieldsButtonLabel(missingViewOpen)}
              </button>
            )}
            <button
              type="button"
              onClick={() => void onSaveDraft()}
              disabled={
                asyncFlow.phase === 'working' ||
                translateUi.loading ||
                (!guestMode && (!String(w.firstName || '').trim() || !String(w.lastName || '').trim()))
              }
              title={
                !guestMode && (!String(w.firstName || '').trim() || !String(w.lastName || '').trim())
                  ? 'יש למלא שם פרטי ושם משפחה כדי לשמור'
                  : undefined
              }
              className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold leading-none text-slate-700 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
            >
              {guestMode ? 'שמירה' : 'שמור טיוטה'}
            </button>
            {officialSubmissions(submissions).length > 0 && (
              <button
                type="button"
                onClick={() => setPreviousSubmissionsOpen(true)}
                className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold leading-none text-slate-700 hover:bg-paper"
              >
                הגשות קודמות
              </button>
            )}
            {officialSubmissions(submissions).length > 0 && (
              <button
                type="button"
                disabled={newSubmissionBusy}
                onClick={() => { void startNewSubmission() }}
                className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold leading-none text-slate-700 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
              >
                {newSubmissionBusy ? 'פותח…' : 'הגשה חדשה (המידע לא ימחק)'}
              </button>
            )}
            {!guestMode && onExitToHome && !exitInShell && (
              <button
                type="button"
                onClick={() => { void onExitToHome() }}
                className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold leading-none text-slate-700 hover:bg-paper"
              >
                לרשימה
              </button>
            )}
          </div>
        </div>
        {!guestMode && familyMembers.length > 1 && (
          <div className="flex flex-wrap gap-1 px-4 pb-2 md:px-6">
            {familyMembers.map((member) => {
              const current = member.pathname === initialBlobKey || member.formId === formUUID
              return (
                <button
                  key={member.pathname}
                  type="button"
                  disabled={current}
                  onClick={() => onOpenFamilyMember?.(member.pathname)}
                  className={`max-w-[10rem] truncate rounded-full px-2 py-0.5 text-xs font-medium ${
                    current
                      ? 'bg-indigo-600 text-white'
                      : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                  }`}
                >
                  {member.displayName || member.formId}
                </button>
              )
            })}
          </div>
        )}
        {logicalWarnings.length > 0 && !warningsConfirmed && (
          <div id="logical-warnings" role="status" className="border-t border-amber-300 bg-amber-50 px-4 py-3 text-right md:px-6">
            <p className="text-sm font-semibold text-amber-950">נמצאו אי-התאמות בתאריכים. אפשר להמשיך רק אחרי אישור.</p>
            <ul className="mt-2 max-h-36 list-disc space-y-1 overflow-y-auto pr-5 text-sm text-amber-950">
              {logicalWarnings.map((warning) => (
                <li key={warning.code}>{warning.message}</li>
              ))}
            </ul>
            <label className="mt-3 flex items-start gap-2 text-sm font-semibold text-amber-950">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 rounded border-amber-400"
                checked={warningsConfirmed}
                onChange={(event) => confirmLogicalWarnings(event.target.checked)}
              />
              <span>אני מאשר/ת שבדקתי את הפרטים והם נכונים</span>
            </label>
          </div>
        )}
        {(pendingSubmit || (!pendingSubmit && submittedAt)) && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2 md:px-6 ${
              pendingSubmit ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'
            }`}
          >
            {pendingSubmit ? (
              <>
                <p className="text-sm text-amber-950">השינויים נשמרו ועדיין לא נשלחו לביצוע</p>
                {returnMode !== 'choose' && (
                  <button
                    type="button"
                    onClick={() => { void (guestMode ? submitGuestForm() : handleSubmitForAutofill()) }}
                    disabled={savePhase === 'saving' || asyncFlow.phase === 'working' || translateUi.loading || translateUi.phase === 'running' || warningsBlockSubmit}
                    className="rounded-lg bg-brand px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    שלח לביצוע עכשיו
                  </button>
                )}
              </>
            ) : (
              <p className="text-sm font-semibold text-emerald-900">{statusLabel}</p>
            )}
          </div>
        )}
      </div>

      {!guestMode && (
        <div className="border-b border-line bg-slate-50/90 px-4 py-2.5 md:px-6">
          <FlowPipeline
            variant="header"
            record={flowRecord}
            hasTranslation={hasTranslation}
            activeStage={translateUi.loading || translateUi.phase === 'running' ? 'translation' : ''}
            onRerunStage={(stageId) => { void handleRerunStage(stageId) }}
            rerunning={rerunBusy}
            config={flowStages}
            staff
          />
        </div>
      )}

      <div className={`space-y-2 px-4 md:px-6 ${guestMode ? 'pt-3' : 'pt-2 lg:hidden'}`}>
          {guestMode && (
            <div>
              <p className="text-xs font-medium text-slate-600">הושלמו {guestSectionsDone} מתוך {guestSectionTotal} חלקים</p>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${guestProgressPct}%` }} />
              </div>
            </div>
          )}
          {guestMode && submissions.length === 0 && (
            <div className="overflow-x-auto rounded-2xl border border-line bg-white p-3">
              <ClientJourney step={1} compact />
            </div>
          )}
          {guestMode && (
            <p className="hidden text-sm leading-6 text-slate-600 lg:block">
              מלאו את השאלון בעברית. העלו צילום של הדרכון ושל שאר המסמכים, ואשרו את הפרטים שזוהו. הפרטים נשמרים אוטומטית. השליחה נפתחת כששדות החובה מלאים והמסמכים אושרו.
            </p>
          )}
          <div data-section-chips className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
            {sectionNav.map((section) => {
              const status = sectionStatusById[section.id]
              const active = section.id === activeSectionId
              return (
                <button
                  key={section.id}
                  type="button"
                  data-section-chip={section.id}
                  onClick={() => scrollToFormSection(section.id)}
                  aria-current={active ? 'true' : undefined}
                  aria-label={`${section.label}, ${SECTION_STATUS_TEXT[status] || ''}`}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-medium ${
                    active ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line bg-white text-slate-700'
                  }`}
                >
                  <SectionStatusMark status={status} />
                  {section.label}
                </button>
              )
            })}
          </div>
        </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_11rem] lg:items-start lg:gap-3 lg:px-3">
      <div className="mx-auto mt-4 w-full min-w-0 max-w-4xl rounded-2xl border border-line bg-white shadow-sm">
        <form
          onSubmit={(event) => {
            event.preventDefault()
          }}
          onBlur={rememberTouchedField}
          onInput={noteQuestionnaireActivity}
          onChange={noteQuestionnaireActivity}
          onPointerDown={noteQuestionnaireActivity}
          onDrop={noteQuestionnaireActivity}
          className="jvisa-form space-y-10 p-4 pb-8 sm:p-8"
        >

          <section id="section-personal" className="space-y-4">
            <h2 className="text-2xl font-bold border-b pb-2 text-ink">שם הלקוח ומידע אישי</h2>
            {guestMode && (
              <p className="text-sm leading-6 text-slate-600 lg:hidden">
                מלאו את הפרטים כפי שהם מופיעים בדרכון. העלו צילום של הדרכון, והמערכת תזהה ממנו את השם באנגלית, תאריך הלידה ומספר הדרכון. בדקו שהשדות נכונים לפני שממשיכים.
              </p>
            )}
            <input type="hidden" {...register('parentId')} />
            <div className="space-y-6">

              {/* ── כרטיס 1: דרכון ── */}
              <div className="space-y-4 bg-paper p-4 rounded-xl border border-line">
                <h3 className="font-bold text-lg">פרטי דרכון / מסמך נסיעה</h3>

                {/* OCR slot */}
                <div className="space-y-2 rounded-lg border border-line bg-white p-3">
                  <p className="font-semibold text-ink">צילום דרכון</p>
                  {passportOcr.status === 'loading' && <p className="text-sm text-brand">מזהה פרטי דרכון מהקובץ…</p>}
                  {passportOcr.status === 'idle' && passportOcr.message && <p className="text-sm text-green-700">{passportOcr.message}</p>}
                  <DocumentFileSlot
                    variant="passport"
                    label="העלאת צילום דרכון"
                    name="passportScan"
                    register={register}
                    setValue={setValue}
                    getFieldError={getFieldError}
                    watchedValue={passportScanWatch}
                    accept="image/*,application/pdf"
                    onFilePicked={(f) => pickUploadedDocument('passportScan', f, runPassportOcrFromFile)}
                    onFileRemoved={() => { void removeUploadedDocument('passportScan') }}
                  />
                  {renderDocumentCheck('passport')}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Passport/Travel Document Type */}
                  <FormSelect register={register} getFieldError={getFieldError} label="סוג דרכון / מסמך נסיעה" name="passportType" options={['REGULAR', 'OFFICIAL', 'DIPLOMATIC', 'LAISSEZ-PASSER', 'OTHER']} />

                  {/* Passport/Travel Document Number */}
                  <div id="field-passportId" className="flex flex-col">
                    <label className="font-semibold mb-1 text-slate-700">מספר דרכון / מסמך נסיעה <span className="text-red-500">*</span></label>
                    <input
                      type="text"
                      autoComplete="off"
                      {...register('passportId')}
                      className={`rounded-xl p-2 focus:ring-brand focus:border-brand font-mono w-full border ${translationErrors.has('passportId') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                      dir="ltr"
                      placeholder="למשל 201381722"
                    />
                    {translationErrors.has('passportId') && <span className="text-red-500 text-sm mt-1">שדה חובה</span>}
                  </div>

                  {/* Passport Book Number (optional) */}
                  <div className="flex flex-col">
                    <label className="font-semibold mb-1 text-slate-700">מספר ספר דרכון</label>
                    <div className="flex items-center gap-3">
                      <input
                        type="text"
                        autoComplete="off"
                        {...register('passportBookNumber')}
                        disabled={watch('passportBookNumberDoesNotApply')}
                        className="rounded-xl p-2 border border-slate-200 font-mono flex-1 disabled:bg-slate-100 disabled:text-slate-500"
                        dir="ltr"
                      />
                      <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                        <input type="checkbox" {...register('passportBookNumberDoesNotApply')} className="rounded-xl" />
                        לא רלוונטי
                      </label>
                    </div>
                  </div>

                  {/* Country/Authority that Issued */}
                  <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה / רשות שהנפיקה את הדרכון" name="passportIssuingCountry" hint="ממולא אוטומטית מצילום הדרכון" />

                  {/* Where was it issued — sub-section */}
                  <div className="md:col-span-2">
                    <p className="font-semibold text-slate-700 mb-2">היכן הונפק הדרכון?</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-brand-soft rounded-xl p-3 border border-brand/15">
                      <FormInput register={register} getFieldError={getFieldError} label="עיר" name="passportIssuingCity" hint="לדוגמה: Jerusalem" />
                      <div className="flex flex-col mb-4">
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-semibold text-slate-700">מחוז<OptionalBadge /></label>
                          <label className="flex items-center gap-1 text-sm text-slate-500 cursor-pointer">
                            <input type="checkbox" {...register('passportIssuingStateNA')} className="rounded-xl"
                              onChange={e => { register('passportIssuingStateNA').onChange(e); if (e.target.checked) setValue('passportIssuingState', '') }} />
                            לא רלוונטי
                          </label>
                        </div>
                        <input
                          type="text"
                          {...register('passportIssuingState')}
                          disabled={watch('passportIssuingStateNA')}
                          className="rounded-xl p-2 border border-slate-200 disabled:bg-slate-100 disabled:text-slate-500"
                          placeholder="מחוז"
                          dir="ltr"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Issuance Date */}
                  <DateSelectInput label="תאריך הנפקת דרכון" name="passportIssueDate" hint="ממולא אוטומטית מצילום הדרכון" register={register} getFieldError={getFieldError} translationErrors={translationErrors} setValue={setValue} watch={watch} />

                  {/* Expiration Date + No Expiration checkbox */}
                  <div className="flex flex-col gap-1">
                    <DateSelectInput label="תאריך פקיעת דרכון" name="passportExpirationDate" hint="ממולא אוטומטית מצילום הדרכון" register={register} getFieldError={getFieldError} translationErrors={translationErrors} setValue={setValue} watch={watch} />
                  </div>

                  {/* ── Lost / Stolen Passport ── */}
                  <div className="border-t border-line pt-4 space-y-3">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="האם אי פעם אבד או נגנב לכם דרכון?" name="passportLostOrStolen" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                    {w.passportLostOrStolen === 'yes' && (
                      <div className="space-y-4">
                        {lostPassportFields.map((field, i) => (
                          <div key={field.id} className="bg-white border border-line rounded-xl p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-slate-700">דרכון אבוד / גנוב #{i + 1}</span>
                              {lostPassportFields.length > 1 && (
                                <button type="button" onClick={() => removeLostPassport(i)} className="text-red-500 text-sm hover:underline">הסר</button>
                              )}
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="font-semibold text-sm text-slate-700">מספר דרכון / מסמך נסיעה <span className="text-red-500">*</span></label>
                              <div className="flex items-center gap-3">
                                <input type="text" {...register(`lostPassports.${i}.number`)}
                                  disabled={watch(`lostPassports.${i}.numberDoNotKnow`)}
                                  className={`rounded-xl p-2 border font-mono flex-1 disabled:bg-slate-100 disabled:text-slate-500 ${translationErrors.has(`lostPassports.${i}.number`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                                  dir="ltr" />
                                <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                                  <input type="checkbox" {...register(`lostPassports.${i}.numberDoNotKnow`)} className="rounded-xl" />
                                  לא ידוע
                                </label>
                              </div>
                              {translationErrors.has(`lostPassports.${i}.number`) && <span className="text-red-500 text-xs">שדה חובה</span>}
                            </div>
                            <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה / רשות שהנפיקה" name={`lostPassports.${i}.country`} />
                            <FormInput register={register} getFieldError={getFieldError} label="הסבר" name={`lostPassports.${i}.explain`} type="textarea" />
                          </div>
                        ))}
                        <button type="button"
                          onClick={() => appendLostPassport({ number: '', numberDoNotKnow: false, country: '', explain: '' })}
                          className="text-brand text-sm hover:underline">
                          + הוסף דרכון נוסף
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ── כרטיס 2: פרטים אישיים ── */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-paper p-4 rounded-xl border border-line">
                <h3 className="col-span-full font-bold text-lg">פרטים אישיים</h3>
                <FormInput register={register} getFieldError={getFieldError} label="שם פרטי (עברית)" name="firstName" dir="auto" />
                <FormInput register={register} getFieldError={getFieldError} label="שם משפחה (עברית)" name="lastName" dir="auto" />
                <FormInput register={register} getFieldError={getFieldError} label="שם פרטי באנגלית (מהדרכון)" name="firstNameEnglish" hint="ממולא אוטומטית מצילום הדרכון; לא מחליף את השם בעברית" />
                <FormInput register={register} getFieldError={getFieldError} label="שם משפחה באנגלית (מהדרכון)" name="lastNameEnglish" hint="ממולא אוטומטית מצילום הדרכון; לא מחליף את השם בעברית" />
                <div className="col-span-full mb-0">
                  <div className="-mb-4">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="האם היה לכם שם קודם?" name="hadPreviousName" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  </div>
                  {w.hadPreviousName === 'yes' && (
                    <div className="mt-2 space-y-2">
                      {previousNameFields.map((field, i) => (
                        <div key={field.id} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end pr-2 border-r-2 border-brand/20">
                          <FormInput register={register} getFieldError={getFieldError} label="שם פרטי קודם" name={`previousNames.${i}.given`} />
                          <FormInput register={register} getFieldError={getFieldError} label="שם משפחה קודם" name={`previousNames.${i}.surname`} />
                          {previousNameFields.length > 1 && (
                            <button type="button" onClick={() => removePreviousName(i)} className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium">הסר ✕</button>
                          )}
                        </div>
                      ))}
                      <button type="button" onClick={() => appendPreviousName({ given: '', surname: '' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                        <span aria-hidden className="text-lg leading-none">+</span>
                        הוסף שם קודם
                      </button>
                    </div>
                  )}
                </div>
                <div className="col-span-full mb-0">
                  <div className="-mb-4">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="האם יש לכם טלקוד המייצג את שמכם?" name="hasTelecode" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  </div>
                  {w.hasTelecode === 'yes' && (
                    <div className="mt-2 space-y-2">
                      {telecodeFields.map((field, i) => (
                        <div key={field.id} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end pr-2 border-r-2 border-brand/20">
                          <FormInput register={register} getFieldError={getFieldError} label="טלקוד שם פרטי" name={`telecodes.${i}.given`} />
                          <FormInput register={register} getFieldError={getFieldError} label="טלקוד שם משפחה" name={`telecodes.${i}.surname`} />
                          {telecodeFields.length > 1 && (
                            <button type="button" onClick={() => removeTelecode(i)} className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium">הסר ✕</button>
                          )}
                        </div>
                      ))}
                      <button type="button" onClick={() => appendTelecode({ given: '', surname: '' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                        <span aria-hidden className="text-lg leading-none">+</span>
                        הוסף טלקוד
                      </button>
                    </div>
                  )}
                </div>
                <FormRadioGroup register={register} getFieldError={getFieldError} label="מין" name="sex" options={[{ label: 'זכר', value: 'male' }, { label: 'נקבה', value: 'female' }]} />

                <DateSelectInput
                  label="תאריך לידה"
                  nameDay="birthDateDay" nameMonth="birthDateMonth" nameYear="birthDateYear"
                  register={register} getFieldError={getFieldError} translationErrors={translationErrors}
                />
                <FormInput register={register} getFieldError={getFieldError} label="עיר לידה" name="birthCity" />
                <FormInput register={register} getFieldError={getFieldError} label="מחוז / מדינת לידה" name="birthState" optional hint="אם אין — השאירו ריק" />
                <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינת לידה (מהדרכון)" name="birthCountry" hint="ממולא אוטומטית מצילום הדרכון" />
              </div>

              {/* ── כרטיס 2: אזרחות ולאום ── */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-paper p-4 rounded-xl border border-line">
                <h3 className="col-span-full font-bold text-lg">אזרחות ולאום</h3>

                <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="לאום / אזרחות עיקרית (מהדרכון)" name="nationality" hint="ממולא אוטומטית מצילום הדרכון" />
                <FormInput register={register} getFieldError={getFieldError} label="מספר תעודת זהות" name="idNumber" hint="ממולא אוטומטית מצילום הדרכון אם מופיע" naGate watch={watch} setValue={setValue} />

                {/* Extra nationality */}
                <div className="col-span-full mb-0">
                  <div className="-mb-4">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="האם אתם מחזיקים או החזקתם בעבר באזרחות נוספת?" name="hasForeignCitizenship" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  </div>
                  {w.hasForeignCitizenship === 'yes' && (
                    <div className="mt-2 space-y-4">
                      {foreignNationalityFields.map((field, i) => (
                        <div key={field.id} className="pr-3 border-r-2 border-brand/20 space-y-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label={`מדינה ${i + 1}`} name={`foreignNationalities.${i}.country`} />
                          </div>
                          <div className="-mb-2">
                            <FormRadioGroup register={register} getFieldError={getFieldError} label="האם יש לכם דרכון זר לאזרחות זו?" name={`foreignNationalities.${i}.hasForeignPassport`} options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                          </div>
                          {watch(`foreignNationalities.${i}.hasForeignPassport`) === 'yes' && (
                            <FormInput register={register} getFieldError={getFieldError} label="מספר דרכון" name={`foreignNationalities.${i}.id`} />
                          )}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1">
                              <DocumentFileSlot
                                label="צילום תעודה (לא חובה)"
                                name={`foreignNationalities.${i}.scan`}
                                register={register}
                                setValue={setValue}
                                getFieldError={getFieldError}
                                watchedValue={w.foreignNationalities?.[i]?.scan}
                                accept="image/*,application/pdf"
                                onFilePicked={(f) => {
                                  const fieldName = `foreignNationalities.${i}.scan`
                                  removedDocumentFieldsRef.current.delete(fieldName)
                                  const epoch = bumpDocumentEpoch(fieldName)
                                  void runForeignPassportOcrFromFile(f, i, epoch)
                                }}
                                onFileRemoved={() => { void removeUploadedDocument(`foreignNationalities.${i}.scan`) }}
                              />
                              {renderDocumentCheck(`foreignPassport_${i}`)}
                              {foreignPassportOcr[i]?.status === 'loading' && (
                                <p className="text-sm text-brand mt-1">מזהה מספר דרכון מהצילום…</p>
                              )}
                              {foreignPassportOcr[i]?.status === 'idle' && foreignPassportOcr[i]?.message && (
                                <p className="text-sm text-green-700 mt-1">{foreignPassportOcr[i].message}</p>
                              )}
                            </div>
                            {foreignNationalityFields.length > 1 && (
                              <button type="button" onClick={() => removeForeignNationality(i)} className="mt-1 text-sm text-red-500 hover:text-red-700 font-medium whitespace-nowrap">הסר ✕</button>
                            )}
                          </div>
                        </div>
                      ))}
                      <button type="button" onClick={() => appendForeignNationality({ country: '', hasForeignPassport: 'no', id: '' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                        <span aria-hidden className="text-lg leading-none">+</span>
                        הוסף אזרחות נוספת
                      </button>
                    </div>
                  )}
                </div>

                {/* Permanent residency elsewhere */}
                <div className="col-span-full mb-0">
                  <div className="-mb-4">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="האם אתם תושבי קבע במדינה שאינה מדינת הלאום שלכם?" name="isPermanentResidentElsewhere" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  </div>
                  {w.isPermanentResidentElsewhere === 'yes' && (
                    <div className="mt-2 space-y-2">
                      {permanentResidencyFields.map((field, i) => (
                        <div key={field.id} className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-end pr-2 border-r-2 border-brand/20">
                          <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label={`מדינת מגורי קבע ${i + 1}`} name={`permanentResidencies.${i}.country`} />
                          {permanentResidencyFields.length > 1 && (
                            <button type="button" onClick={() => removePermanentResidency(i)} className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium">הסר ✕</button>
                          )}
                        </div>
                      ))}
                      <button type="button" onClick={() => appendPermanentResidency({ country: '' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                        <span aria-hidden className="text-lg leading-none">+</span>
                        הוסף מדינה
                      </button>
                    </div>
                  )}
                </div>

                <div className="col-span-full space-y-2">
                  <FormRadioGroup register={register} getFieldError={getFieldError} label="האם יש לכם מספר ביטוח לאומי אמריקאי?" name="hasSocialSecurityNumber" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  {w.hasSocialSecurityNumber === 'yes' && (
                    <div className="space-y-3 border-r-2 border-brand/20 pr-3">
                      <DocumentFileSlot
                        label="צילום כרטיס Social Security"
                        name="socialSecurityScan"
                        register={register}
                        setValue={setValue}
                        getFieldError={getFieldError}
                        watchedValue={socialSecurityScanWatch}
                        accept="image/*,application/pdf"
                        onFilePicked={(f) => pickUploadedDocument('socialSecurityScan', f, runSocialSecurityOcrFromFile)}
                        onFileRemoved={() => { void removeUploadedDocument('socialSecurityScan') }}
                      />
                      {socialSecurityOcr.status === 'loading' && <p className="text-sm text-brand">מזהים את המספר מהכרטיס…</p>}
                      {socialSecurityOcr.status === 'error' && <p className="text-sm text-red-600">{socialSecurityOcr.message}</p>}
                      {renderDocumentCheck('socialSecurity')}
                      <FormInput register={register} getFieldError={getFieldError} label="מספר Social Security" name="socialSecurityNumber" hint="לדוגמה: 123-45-6789" />
                    </div>
                  )}
                </div>
                <div className="col-span-full space-y-2">
                  <FormRadioGroup register={register} getFieldError={getFieldError} label="האם יש לכם מספר זיהוי משלם מס אמריקאי?" name="hasTaxpayerID" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  {w.hasTaxpayerID === 'yes' && (
                    <div className="pr-3 border-r-2 border-brand/20">
                      <FormInput register={register} getFieldError={getFieldError} label="מספר ITIN" name="taxpayerIDNumber" hint="לדוגמה: 912-34-5678" />
                    </div>
                  )}
                </div>

                <div className="col-span-full">
                  <FormSelect register={register} getFieldError={getFieldError} label="סטטוס משפחתי" name="maritalStatus" options={MARITAL_STATUS_OPTIONS} />
                </div>

                {(w.maritalStatus === 'גרוש' || w.maritalStatus === 'פרוד') && (
                  <div className="col-span-full space-y-4">
                    <h3 className="font-bold text-ink text-base">מידע משפחתי: בן/בת זוג לשעבר</h3>
                    <div className="flex items-center gap-3">
                      <label className="font-semibold text-sm text-slate-700 whitespace-nowrap">מספר בני/בנות זוג לשעבר:</label>
                      <input type="number" min="1" {...register('numberOfFormerSpouses')}
                        className={`rounded-xl p-2 border w-20 ${translationErrors.has('numberOfFormerSpouses') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`} />
                      {translationErrors.has('numberOfFormerSpouses') && <span className="text-red-500 text-xs">שדה חובה</span>}
                    </div>

                    {formerSpouseFields.map((field, i) => (
                      <div key={field.id} className="border border-brand/20 bg-brand-soft rounded-lg p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="font-semibold text-sm text-slate-700">בן/בת זוג לשעבר #{i + 1}</p>
                          {formerSpouseFields.length > 1 && (
                            <button type="button" onClick={() => removeFormerSpouse(i)} className="text-sm text-red-500 hover:underline">הסר</button>
                          )}
                        </div>

                        <FormInput register={register} getFieldError={getFieldError} label="שם משפחה" name={`formerSpouses.${i}.surnames`} />
                        <FormInput register={register} getFieldError={getFieldError} label="שם פרטי" name={`formerSpouses.${i}.givenNames`} />

                        <DateSelectInput label="תאריך לידה" name={`formerSpouses.${i}.birthDate`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />

                        <FormInput register={register} getFieldError={getFieldError} label="אזרחות / לאום" name={`formerSpouses.${i}.nationality`} hint="לדוגמה: ISRAEL" />

                        {/* Place of Birth */}
                        <div className="bg-white rounded-xl border border-line p-3 space-y-2">
                          <p className="font-semibold text-xs text-slate-600 uppercase tracking-wide">עיר ומדינת לידה</p>
                          <div className="flex flex-col gap-1">
                            <label className="font-semibold text-sm text-slate-700">עיר</label>
                            <div className="flex items-center gap-3">
                              <input type="text" {...register(`formerSpouses.${i}.birthCity`)}
                                disabled={watch(`formerSpouses.${i}.birthCityDoNotKnow`)}
                                className={`rounded-xl p-2 border flex-1 disabled:bg-slate-100 disabled:text-slate-500 ${translationErrors.has(`formerSpouses.${i}.birthCity`) || cityTooLongMessage(watch(`formerSpouses.${i}.birthCity`)) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                                dir="ltr" />
                              <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                                <input type="checkbox" {...register(`formerSpouses.${i}.birthCityDoNotKnow`)} className="rounded-xl" />
                                לא ידוע
                              </label>
                            </div>
                            {cityTooLongMessage(watch(`formerSpouses.${i}.birthCity`)) && (
                              <span className="text-red-500 text-sm">{cityTooLongMessage(watch(`formerSpouses.${i}.birthCity`))}</span>
                            )}
                          </div>
                          <CountrySelect
                            register={register}
                            setValue={setValue}
                            watch={watch}
                            getFieldError={getFieldError}
                            label="מדינת לידה"
                            name={`formerSpouses.${i}.birthCountry`}
                          />
                        </div>

                        <DateSelectInput label="תאריך נישואין" name={`formerSpouses.${i}.marriageDate`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                        <DateSelectInput label="תאריך סיום הנישואין" name={`formerSpouses.${i}.marriageEndDate`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />

                        <div className="flex flex-col gap-1">
                          <label className="font-semibold text-sm text-slate-700">כיצד הסתיימו הנישואין {translationErrors.has(`formerSpouses.${i}.howEnded`) && <span className="text-red-500">*</span>}</label>
                          <textarea {...register(`formerSpouses.${i}.howEnded`)} rows={3}
                            className={`rounded-xl p-2 border w-full ${translationErrors.has(`formerSpouses.${i}.howEnded`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`} />
                        </div>

                        <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה שבה הסתיימו הנישואין" name={`formerSpouses.${i}.terminationCountry`} />
                      </div>
                    ))}

                    <button type="button"
                      onClick={() => appendFormerSpouse({ surnames: '', givenNames: '', nationality: '', birthCity: '', birthCityDoNotKnow: false, birthCountry: '', birthCountryNA: false, marriageDate: '', marriageEndDate: '', howEnded: 'Divorce Settlement', terminationCountry: 'Israel' })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                      <span aria-hidden className="text-lg leading-none">+</span>
                      הוסף בן/בת זוג לשעבר
                    </button>
                  </div>
                )}

                {w.maritalStatus === 'אלמן' && (
                  <div className="col-span-full border border-brand/20 bg-brand-soft rounded-lg p-4 space-y-3">
                    <h3 className="font-bold text-ink text-base">פרטי בן הזוג שנפטר</h3>
                    <FormInput register={register} getFieldError={getFieldError} label="שם משפחה" name="deceasedSpouseSurname" />
                    <FormInput register={register} getFieldError={getFieldError} label="שם פרטי" name="deceasedSpouseGivenName" />
                    <DateSelectInput label="תאריך לידה" name="deceasedSpouseBirthDate" register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                    <FormInput register={register} getFieldError={getFieldError} label="אזרחות" name="deceasedSpouseCitizenship" />
                    <FormInput register={register} getFieldError={getFieldError} label="עיר לידה" name="deceasedSpouseBirthCity" />
                    <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינת לידה" name="deceasedSpouseBirthCountry" />
                  </div>
                )}

                {showsCurrentSpouse(w.maritalStatus) && (
                  <div className="col-span-full border border-brand/20 bg-brand-soft rounded-lg p-4 space-y-4">
                    <h3 className="font-bold text-ink text-base">מידע משפחתי: בן/בת זוג נוכחי/ת</h3>
                    <p className="text-xs text-slate-500">הערה: הזן/י מידע על בן/בת הזוג הנוכחי/ת.</p>

                    {/* Spouse's Full Name */}
                    <div className="space-y-3">
                      <p className="font-semibold text-sm text-slate-700">שם מלא של בן/בת הזוג (כולל שם נעורים)</p>
                      <FormInput register={register} getFieldError={getFieldError} label="שם משפחה" name="spouseSurnames" />
                      <FormInput register={register} getFieldError={getFieldError} label="שם פרטי" name="spouseGivenNames" />
                    </div>

                    {/* Date of Birth */}
                    <DateSelectInput
                      label="תאריך לידה"
                      nameDay="spouseBirthDateDay" nameMonth="spouseBirthDateMonth" nameYear="spouseBirthDateYear"
                      register={register} getFieldError={getFieldError}
                    />

                    {/* Nationality */}
                    <FormInput register={register} getFieldError={getFieldError} label="אזרחות / לאום" name="spouseNationality" hint="לדוגמה: ISRAEL" />

                    {/* Place of Birth */}
                    <div className="bg-white rounded-xl border border-line p-3 space-y-3">
                      <p className="font-semibold text-sm text-slate-700">עיר ומדינת לידה</p>
                      <div className="flex flex-col gap-1">
                        <label className="font-semibold text-sm text-slate-700">עיר <span className="text-red-500">*</span></label>
                        <div className="flex items-center gap-3">
                          <input type="text" {...register('spouseBirthCity')}
                            disabled={watch('spouseBirthCityDoNotKnow')}
                            className={`rounded-xl p-2 border flex-1 disabled:bg-slate-100 disabled:text-slate-500 ${translationErrors.has('spouseBirthCity') || cityTooLongMessage(watch('spouseBirthCity')) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`} dir="ltr" />
                          <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                            <input type="checkbox" {...register('spouseBirthCityDoNotKnow')} className="rounded-xl" />
                            לא יודע
                          </label>
                        </div>
                        {translationErrors.has('spouseBirthCity') && <span className="text-red-500 text-xs">שדה חובה</span>}
                        {cityTooLongMessage(watch('spouseBirthCity')) && (
                          <span className="text-red-500 text-sm">{cityTooLongMessage(watch('spouseBirthCity'))}</span>
                        )}
                      </div>
                      <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה" name="spouseBirthCountry" />
                    </div>

                    {/* Spouse's Address */}
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">כתובת בן/בת הזוג <span className="text-red-500">*</span></label>
                      <select
                        {...register('spouseAddressType')}
                        className={`rounded-xl p-2 border w-full ${translationErrors.has('spouseAddressType') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                      >
                        <option value="">- בחר/י -</option>
                        <option value="SAME AS HOME ADDRESS">כתובת הבית</option>
                        <option value="SAME AS MAILING ADDRESS">כתובת הדואר</option>
                        <option value="SAME AS U.S. CONTACT ADDRESS">כתובת איש הקשר בארה״ב</option>
                        <option value="DO NOT KNOW">לא ידוע</option>
                        <option value="OTHER (SPECIFY ADDRESS)">כתובת אחרת (פרט/י)</option>
                      </select>
                      {translationErrors.has('spouseAddressType') && <span className="text-red-500 text-xs">שדה חובה</span>}
                    </div>

                    {/* Other address fields — only when OTHER selected */}
                    {w.spouseAddressType === 'OTHER (SPECIFY ADDRESS)' && (
                      <div className="bg-white rounded-xl border border-line p-3 space-y-3">
                        <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 1)" name="spouseAddressStreet" hint="ללא תיבת דואר" />
                        <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 2)" name="spouseAddressStreet2" optional />
                        <FormInput register={register} getFieldError={getFieldError} label="עיר" name="spouseAddressCity" />
                        <div className="flex flex-col gap-1">
                          <label className="font-semibold text-sm text-slate-700">מחוז</label>
                          <div className="flex items-center gap-3">
                            <input type="text" {...register('spouseAddressState')} disabled={watch('spouseAddressStateDoesNotApply')}
                              className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                            <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                              <input type="checkbox" {...register('spouseAddressStateDoesNotApply')} className="rounded-xl" />
                              לא רלוונטי
                            </label>
                          </div>
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="font-semibold text-sm text-slate-700">מיקוד</label>
                          <div className="flex items-center gap-3">
                            <input type="text" autoComplete="postal-code" inputMode="numeric" {...register('spouseAddressZip')} disabled={watch('spouseAddressZipDoesNotApply')}
                              className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                            <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                              <input type="checkbox" {...register('spouseAddressZipDoesNotApply')} className="rounded-xl" />
                              לא רלוונטי
                            </label>
                          </div>
                        </div>
                        <FormInput register={register} getFieldError={getFieldError} label="מדינה" name="spouseAddressCountry" hint="לדוגמה: ISRAEL" />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ── כרטיס 3: כתובת מגורים ── */}
              <div id="section-address" className="space-y-4 bg-paper p-4 rounded-xl border border-line">
                <SectionCopyHeader
                  as="h3"
                  title="כתובת מגורים נוכחית"
                  sectionId="address"
                  setValue={setValue}
                  excludePathname={loadedBlobKeyRef.current}
                  excludeFormId={formUUIDRef.current || storageFormId}
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <FormInput register={register} getFieldError={getFieldError} label="רחוב" name="addressStreet" hint="לדוגמה: 12 Herzl St" />
                  </div>
                  <div className="md:col-span-2">
                    <FormInput register={register} getFieldError={getFieldError} label="שורת כתובת שנייה" name="addressStreet2" hint="דירה, בניין וכו׳" optional />
                  </div>
                  <FormInput register={register} getFieldError={getFieldError} label="עיר" name="addressCity" />
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">מחוז<OptionalBadge /></label>
                    <input
                      {...register('addressState')}
                      placeholder="לדוגמה: Tel Aviv District"
                      dir="ltr"
                      className={`w-full rounded-xl p-2 border text-sm ${fieldTooLongMessage('addressState', watch('addressState')) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                    />
                    {fieldTooLongMessage('addressState', watch('addressState')) && (
                      <span className="text-red-500 text-sm">{fieldTooLongMessage('addressState', watch('addressState'))}</span>
                    )}
                  </div>
                  <div id="field-addressZip">
                    <label className="block text-sm font-medium text-slate-700 mb-1">מיקוד</label>
                    <input
                      {...register('addressZip')}
                      autoComplete="postal-code"
                      inputMode="numeric"
                      placeholder="לדוגמה: 6473214"
                      dir="ltr"
                      className={`w-full rounded-xl p-2 border text-sm ${fieldTooLongMessage('addressZip', watch('addressZip')) || translationErrors.has('addressZip') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                    />
                    {fieldTooLongMessage('addressZip', watch('addressZip')) && (
                      <span className="text-red-500 text-sm">{fieldTooLongMessage('addressZip', watch('addressZip'))}</span>
                    )}
                    {translationErrors.has('addressZip') && !fieldTooLongMessage('addressZip', watch('addressZip')) && (
                      <span className="text-red-500 text-sm">יש למלא מיקוד</span>
                    )}
                    <AddressLookupHint hints={addressLookupHints} name="addressZip" />
                  </div>
                  <div>
                    <FormInput register={register} getFieldError={getFieldError} label="מדינה / ארץ" name="addressCountry" hint="לדוגמה: Israel" />
                  </div>
                </div>

                {/* Mailing Address */}
                <div className="pt-2 border-t border-line">
                  <FormRadioGroup register={register} getFieldError={getFieldError} label="כתובת הדואר זהה לכתובת המגורים?" name="mailingAddressSame" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
                  {w.mailingAddressSame === 'no' && (
                    <div className="mt-3 space-y-4 bg-white p-4 rounded-xl border border-line">
                      <h4 className="font-semibold text-slate-700 text-sm">כתובת דואר</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                          <FormInput register={register} getFieldError={getFieldError} label="רחוב" name="mailingStreet" />
                        </div>
                        <div className="md:col-span-2">
                          <FormInput register={register} getFieldError={getFieldError} label="שורת כתובת שנייה" name="mailingStreet2" optional />
                        </div>
                        <FormInput register={register} getFieldError={getFieldError} label="עיר" name="mailingCity" />
                        <div>
                          <label className="block text-sm font-medium text-slate-700 mb-1">מחוז<OptionalBadge /></label>
                          <input
                            {...register('mailingState')}
                            placeholder="מחוז"
                            dir="ltr"
                            className="w-full rounded-xl p-2 border border-slate-200 text-sm"
                          />
                        </div>
                        <div id="field-mailingZip">
                          <label className="block text-sm font-medium text-slate-700 mb-1">מיקוד</label>
                          <input
                            {...register('mailingZip')}
                            autoComplete="postal-code"
                            inputMode="numeric"
                            placeholder="לדוגמה: 10001"
                            dir="ltr"
                            className={`w-full rounded-xl p-2 border text-sm ${translationErrors.has('mailingZip') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                          />
                          {translationErrors.has('mailingZip') && (
                            <span className="text-red-500 text-sm">יש למלא מיקוד דואר</span>
                          )}
                          <AddressLookupHint hints={addressLookupHints} name="mailingZip" />
                        </div>
                        <FormInput register={register} getFieldError={getFieldError} label="מדינה / ארץ" name="mailingCountry" hint="לדוגמה: Israel" />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* ── כרטיס 4: טלפון ואימייל ── */}
              <div id="section-contact" className="space-y-4 bg-paper p-4 rounded-xl border border-line">
                <SectionCopyHeader
                  as="h3"
                  title="טלפון ואימייל"
                  sectionId="contact"
                  setValue={setValue}
                  excludePathname={loadedBlobKeyRef.current}
                  excludeFormId={formUUIDRef.current || storageFormId}
                />

                {/* Primary Phone */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">טלפון ראשי</label>
                  <div className="flex gap-2 items-start" dir="ltr">
                    <div className="flex flex-col shrink-0">
                      <select
                        {...register('phoneCountryCode')}
                        autoComplete="tel-country-code"
                        className={`rounded-xl p-2 focus:ring-brand focus:border-brand border h-[42px] ${getFieldError('phoneCountryCode') ? 'border-red-400 bg-red-50' : 'border-slate-200 bg-white'}`}
                        dir="ltr"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={`${c.flag}-${c.code}`} value={c.code}>
                            {c.flag} +{c.code} {c.name}
                          </option>
                        ))}
                      </select>
                      {getFieldError('phoneCountryCode') && <span className="text-red-500 text-sm mt-1">{getFieldError('phoneCountryCode')?.message || 'שגיאה'}</span>}
                    </div>
                    <div className="flex flex-col flex-1">
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        {...digitsOnlyRegister(register, 'phoneNumber', { stripTrunkZero: true })}
                        className={`rounded-xl p-2 focus:ring-brand focus:border-brand border ${getFieldError('phoneNumber') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                        placeholder="543344505"
                        dir="ltr"
                      />
                      {getFieldError('phoneNumber') && <span className="text-red-500 text-sm mt-1">{getFieldError('phoneNumber')?.message || 'שגיאה'}</span>}
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 mt-1">מספר ללא 0 בהתחלה</span>
                </div>

                {/* Secondary Phone */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">טלפון משני<OptionalBadge /></label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    {...digitsOnlyRegister(register, 'secondaryPhone')}
                    placeholder="לדוגמה: 0523344505"
                    dir="ltr"
                    className="w-full rounded-xl p-2 border border-slate-200 text-sm"
                  />
                </div>

                {/* Work Phone */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">טלפון עבודה<OptionalBadge /></label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    {...digitsOnlyRegister(register, 'workPhone')}
                    placeholder="לדוגמה: 0523344505"
                    dir="ltr"
                    className="w-full rounded-xl p-2 border border-slate-200 text-sm"
                  />
                </div>

                {/* Other Phones (5 years) */}
                <div>
                  <FormRadioGroup register={register} getFieldError={getFieldError} label="האם השתמשתם במספרי טלפון אחרים ב-5 השנים האחרונות?" name="otherPhonesLastFiveYears" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  {w.otherPhonesLastFiveYears === 'yes' && (
                    <div className="mt-2 space-y-2 border-r-2 border-brand/20 pr-3">
                      {otherPhoneFields.map((field, index) => (
                        <div key={field.id} className="flex gap-2 items-center">
                          <input
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel"
                            {...digitsOnlyRegister(register, `otherPhones.${index}.number`)}
                            placeholder="מספר טלפון"
                            dir="ltr"
                            className="flex-1 rounded-xl p-2 border border-slate-200 text-sm"
                          />
                          {otherPhoneFields.length > 1 && (
                            <button type="button" onClick={() => removeOtherPhone(index)} className="text-sm text-red-500 hover:text-red-700">הסר ✕</button>
                          )}
                        </div>
                      ))}
                      <button type="button" onClick={() => appendOtherPhone({ number: '' })} className="text-sm text-brand hover:text-brand-dark font-medium">+ הוסף מספר</button>
                    </div>
                  )}
                </div>

                {/* Email */}
                <FormInput register={register} getFieldError={getFieldError} label="כתובת אימייל" name="email" type="email" />

                {/* Other Emails (5 years) */}
                <div>
                  <FormRadioGroup register={register} getFieldError={getFieldError} label="האם השתמשתם בכתובות אימייל אחרות ב-5 השנים האחרונות?" name="otherEmailsLastFiveYears" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  {w.otherEmailsLastFiveYears === 'yes' && (
                    <div className="mt-2 space-y-2 border-r-2 border-brand/20 pr-3">
                      {otherEmailFields.map((field, index) => {
                        const emailPath = `otherEmails.${index}.address`
                        const emailTooLong = fieldTooLongMessage(emailPath, watch(emailPath))
                        return (
                        <div key={field.id} className="flex flex-col gap-1">
                          <div className="flex gap-2 items-center">
                            <input
                              {...register(emailPath)}
                              placeholder="כתובת אימייל"
                              dir="ltr"
                              type="email"
                              inputMode="email"
                              autoComplete="email"
                              className={`flex-1 rounded-xl p-2 border text-sm ${emailTooLong ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                            />
                            {otherEmailFields.length > 1 && (
                              <button type="button" onClick={() => removeOtherEmail(index)} className="text-sm text-red-500 hover:text-red-700">הסר ✕</button>
                            )}
                          </div>
                          {emailTooLong && <span className="text-red-500 text-sm">{emailTooLong}</span>}
                        </div>
                        )
                      })}
                      <button type="button" onClick={() => appendOtherEmail({ address: '' })} className="text-sm text-brand hover:text-brand-dark font-medium">+ הוסף אימייל</button>
                    </div>
                  )}
                </div>
              </div>

            </div>
          </section>

          <section id="section-travel" className="space-y-4">
            <SectionCopyHeader
              title={<>תכנון נסיעה לארה&quot;ב</>}
              sectionId="travel"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />
            <div className="grid grid-cols-1 gap-4">
              <FormSelect register={register} getFieldError={getFieldError} label="מטרת הנסיעה / סוג הויזה" name="visaClass" options={['B1/B2 — תיירות ועסקים', 'F1/M1 — ויזת סטודנט']} />

              <FormRadioGroup register={register} getFieldError={getFieldError} label="האם יש לכם תוכניות נסיעה ספציפיות?" name="specificTravelPlans" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />

              {/* ── YES: specific plans ── */}
              {w.specificTravelPlans === 'yes' && (
                <div className="space-y-4 pr-3 border-r-2 border-brand/20">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <DateSelectInput label="תאריך הגעה לארה״ב" name="plannedArrivalDate" register={register} getFieldError={getFieldError} translationErrors={translationErrors} setValue={setValue} watch={watch} />
                    <FormInput register={register} getFieldError={getFieldError} label="טיסת הגעה (אם ידוע)" name="arrivalFlight" hint="לדוגמה: LY007" optional naGate watch={watch} setValue={setValue} />
                    <FormInput register={register} getFieldError={getFieldError} label="עיר הגעה בארה״ב" name="arrivalCity" hint="לדוגמה: New York" />
                    <DateSelectInput label="תאריך עזיבה מארה״ב" name="departureDateUS" register={register} getFieldError={getFieldError} translationErrors={translationErrors} setValue={setValue} watch={watch} />
                    <FormInput register={register} getFieldError={getFieldError} label="טיסת יציאה (אם ידוע)" name="departureFlight" hint="לדוגמה: LY008" optional naGate watch={watch} setValue={setValue} />
                    <FormInput register={register} getFieldError={getFieldError} label="עיר יציאה מארה״ב" name="departureCity" hint="לדוגמה: New York" />
                  </div>

                  {/* Locations to visit — repeated */}
                  <div>
                    <p className="font-semibold text-slate-700 mb-2">מקומות לביקור בארה״ב</p>
                    <div className="space-y-2">
                      {locationFields.map((field, i) => (
                        <div key={field.id} className="flex gap-2 items-center">
                          <div className="flex-1">
                            <FormInput register={register} getFieldError={getFieldError} label={`מיקום ${i + 1}`} name={`locationsToVisit.${i}.location`} hint="לדוגמה: Miami, FL" />
                          </div>
                          {locationFields.length > 1 && (
                            <button type="button" onClick={() => removeLocation(i)} className="mt-6 text-sm text-red-500 hover:text-red-700 font-medium whitespace-nowrap">הסר ✕</button>
                          )}
                        </div>
                      ))}
                    </div>
                    <button type="button" onClick={() => appendLocation({ location: '' })}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                      <span aria-hidden className="text-lg leading-none">+</span>
                      הוסף מיקום
                    </button>
                  </div>

                  {/* Accommodation address */}
                  <AccommodationBlock
                    register={register} watch={watch} setValue={setValue}
                    getFieldError={getFieldError} translationErrors={translationErrors}
                    hasExact={w.hasExactAccommodationAddress}
                    cityPreset={w.accommodationCityPreset}
                    excludePathname={loadedBlobKeyRef.current}
                    excludeFormId={formUUIDRef.current || storageFormId}
                    onStreetBlur={rewriteIntakeInBrowser ? () => repairPackedUsAddress('stay') : undefined}
                    fillHotelsStreet={rewriteIntakeInBrowser}
                  />
                </div>
              )}

              {/* ── NO: no specific plans ── */}
              {w.specificTravelPlans === 'no' && (
                <div className="space-y-4 pr-3 border-r-2 border-brand/20">
                  <DateSelectInput label="תאריך הגעה משוערת לארה״ב" name="plannedArrivalDate" register={register} getFieldError={getFieldError} translationErrors={translationErrors} setValue={setValue} watch={watch} />
                  <div>
                    <label className="font-semibold text-slate-700 mb-1 block">משך השהייה המתוכננת</label>
                    <div className="flex gap-2 items-center">
                      <input
                        type="number"
                        min="1"
                        {...register('plannedStayValue')}
                        className={`rounded-xl p-2 border w-24 ${translationErrors.has('plannedStayValue') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                        placeholder="מספר"
                      />
                      <select
                        {...register('plannedStayUnit')}
                        className={`rounded-xl p-2 border ${translationErrors.has('plannedStayUnit') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                      >
                        <option value="">— בחרו יחידה —</option>
                        <option value="YEAR(S)">שנים</option>
                        <option value="MONTH(S)">חודשים</option>
                        <option value="WEEK(S)">שבועות</option>
                        <option value="DAY(S)">ימים</option>
                        <option value="LESS THAN 24 HOURS">פחות מ-24 שעות</option>
                      </select>
                    </div>
                    {(translationErrors.has('plannedStayValue') || translationErrors.has('plannedStayUnit')) && (
                      <span className="text-red-500 text-sm mt-1 block">שדה חובה</span>
                    )}
                  </div>

                  {/* Accommodation address — required even without specific plans */}
                  <AccommodationBlock
                    register={register} watch={watch} setValue={setValue}
                    getFieldError={getFieldError} translationErrors={translationErrors}
                    hasExact={w.hasExactAccommodationAddress}
                    cityPreset={w.accommodationCityPreset}
                    excludePathname={loadedBlobKeyRef.current}
                    excludeFormId={formUUIDRef.current || storageFormId}
                    onStreetBlur={rewriteIntakeInBrowser ? () => repairPackedUsAddress('stay') : undefined}
                    fillHotelsStreet={rewriteIntakeInBrowser}
                  />
                </div>
              )}

              {/* ── Person/Entity Paying ── */}
              <div className="space-y-3">
                <label className="font-semibold text-slate-700 block">מי משלם את הנסיעה?</label>
                <select
                  {...register('tripPayerType')}
                  className={`rounded-xl p-2 border w-full max-w-xs ${translationErrors.has('tripPayerType') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                >
                  <option value="SELF">עצמי</option>
                  <option value="OTHER_PERSON">אדם אחר</option>
                  <option value="PRESENT_EMPLOYER">מעסיק נוכחי</option>
                  <option value="EMPLOYER_IN_US">מעסיק בארה״ב</option>
                  <option value="OTHER_COMPANY_ORGANIZATION">חברה / ארגון אחר</option>
                </select>

                {w.tripPayerType === 'OTHER_PERSON' && (
                  <div className="border border-brand/20 rounded-lg p-4 bg-brand-soft space-y-3">
                    <p className="text-sm font-semibold text-brand-dark">פרטי המשלם</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <FormInput register={register} getFieldError={getFieldError} label="שם משפחה" name="tripPayerSurname" />
                      <FormInput register={register} getFieldError={getFieldError} label="שם פרטי" name="tripPayerGivenName" />
                      <FormInput register={register} getFieldError={getFieldError} label="מספר טלפון" name="tripPayerPhone" type="tel" digitsOnly />
                      <FormInput register={register} getFieldError={getFieldError} label="דואר אלקטרוני" name="tripPayerEmail" type="email" optional naGate watch={watch} setValue={setValue} />
                      <div className="flex flex-col gap-1">
                        <label className="font-semibold text-sm text-slate-700">קרבה למבקש</label>
                        <select {...register('tripPayerRelationship')} className="rounded-xl p-2 border border-slate-200 bg-white">
                          <option value="">בחר...</option>
                          <option value="CHILD">ילד/ה</option>
                          <option value="PARENT">הורה</option>
                          <option value="SPOUSE">בן/בת זוג</option>
                          <option value="OTHER RELATIVE">קרוב משפחה אחר</option>
                          <option value="FRIEND">חבר/ה</option>
                          <option value="OTHER">אחר</option>
                        </select>
                      </div>
                    </div>
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="האם כתובת המשלם זהה לכתובת הבית או הדואר שלכם?" name="tripPayerSameAddress" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
                    {w.tripPayerSameAddress === 'no' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב (שורה 1)" name="tripPayerAddressStreet1" />
                        <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב (שורה 2)" name="tripPayerAddressStreet2" optional />
                        <FormInput register={register} getFieldError={getFieldError} label="עיר" name="tripPayerAddressCity" />
                        <FormInput register={register} getFieldError={getFieldError} label="מדינה / פרובינציה" name="tripPayerAddressState" optional naGate watch={watch} setValue={setValue} />
                        <FormInput register={register} getFieldError={getFieldError} label="מיקוד" name="tripPayerAddressZip" optional naGate watch={watch} setValue={setValue} />
                        <FormInput register={register} getFieldError={getFieldError} label="מדינה (ארץ)" name="tripPayerAddressCountry" hint="לדוגמה: Israel" />
                      </div>
                    )}
                  </div>
                )}

                {isCompanyTripPayer(w.tripPayerType) && (
                  <div className="border border-brand/20 rounded-lg p-4 bg-brand-soft space-y-3">
                    <p className="text-sm font-semibold text-brand-dark">פרטי החברה / הארגון המממן</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <FormInput register={register} getFieldError={getFieldError} label="שם החברה / הארגון" name="tripPayerOrgName" />
                      <FormInput register={register} getFieldError={getFieldError} label="מספר טלפון" name="tripPayerPhone" type="tel" digitsOnly />
                      <FormInput register={register} getFieldError={getFieldError} label="קרבה / זיקה למבקש" name="tripPayerOrgRelationship" />
                    </div>
                    <p className="text-sm font-semibold text-slate-700 mt-2">כתובת החברה / הארגון</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב (שורה 1)" name="tripPayerAddressStreet1" />
                      <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב (שורה 2)" name="tripPayerAddressStreet2" optional />
                      <FormInput register={register} getFieldError={getFieldError} label="עיר" name="tripPayerAddressCity" />
                      <FormInput register={register} getFieldError={getFieldError} label="מדינה / פרובינציה" name="tripPayerAddressState" optional naGate watch={watch} setValue={setValue} />
                      <FormInput register={register} getFieldError={getFieldError} label="מיקוד" name="tripPayerAddressZip" optional naGate watch={watch} setValue={setValue} />
                      <FormInput register={register} getFieldError={getFieldError} label="מדינה (ארץ)" name="tripPayerAddressCountry" hint="לדוגמה: Israel" />
                    </div>
                  </div>
                )}
              </div>

              <FormRadioGroup register={register} getFieldError={getFieldError} label="האם יש אנשים נוספים הנוסעים איתכם?" name="travelingWithOthers" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
              {w.travelingWithOthers === 'yes' && (
                <div className="pr-3 border-r-2 border-brand/20 space-y-4">
                  <FormRadioGroup register={register} getFieldError={getFieldError} label="האם אתם נוסעים כחלק מקבוצה או ארגון?" name="travelingAsGroup" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />

                  {w.travelingAsGroup === 'yes' && (
                    <FormInput register={register} getFieldError={getFieldError} label="שם הקבוצה / הארגון" name="travelGroupName" hint="לדוגמה: Israel Tourism Group" maxLength={75} />
                  )}

                  {w.travelingAsGroup === 'no' && (
                    <div className="space-y-3">
                      {travelCompanionFields.map((field, index) => (
                        <div
                          key={field.id}
                          className="grid grid-cols-1 md:grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end border-b border-line pb-3 last:border-b-0 last:pb-0"
                        >
                          <FormInput register={register} getFieldError={getFieldError} label="שם משפחה" name={`travelCompanions.${index}.surname`} />
                          <FormInput register={register} getFieldError={getFieldError} label="שם פרטי" name={`travelCompanions.${index}.givenName`} />
                          <div className="flex flex-col gap-1">
                            <label className="font-semibold text-sm text-slate-700">קרבה</label>
                            <select
                              {...register(`travelCompanions.${index}.relationship`)}
                              className={`rounded-xl p-2 border bg-white ${getFieldError(`travelCompanions.${index}.relationship`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                            >
                              <option value="">בחר...</option>
                              <option value="PARENT">הורה</option>
                              <option value="SPOUSE">בן/בת זוג</option>
                              <option value="CHILD">ילד/ה</option>
                              <option value="OTHER RELATIVE">קרוב משפחה אחר</option>
                              <option value="FRIEND">חבר/ה</option>
                              <option value="BUSINESS ASSOCIATE">שותף עסקי</option>
                              <option value="OTHER">אחר</option>
                            </select>
                            {getFieldError(`travelCompanions.${index}.relationship`) && (
                              <span className="text-red-500 text-xs">שדה חובה</span>
                            )}
                          </div>
                          {travelCompanionFields.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeTravelCompanion(index)}
                              className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium"
                            >
                              הסר ✕
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => appendTravelCompanion({ surname: '', givenName: '', relationship: '' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft"
                      >
                        <span aria-hidden className="text-lg leading-none">+</span>
                        הוסף נוסע
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          <section id="section-prior-visits" className="space-y-4">
            <SectionCopyHeader
              title={<>ביקורים קודמים בארה&quot;ב</>}
              sectionId="priorVisits"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />
            <div className="grid grid-cols-1 gap-4">

              {/* ── 1. Visited the US before? ── */}
              <FormRadioGroup register={register} getFieldError={getFieldError} label="האם אי פעם ביקרתם בארה״ב?" name="visitedUSBefore" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
              {w.visitedUSBefore === 'yes' && (
                <div className="space-y-3 rounded-lg border-r-4 border-brand bg-paper p-4">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-slate-700">ביקורים קודמים (עד 5 אחרונים) — תאריך הגעה + אורך שהייה</label>
                    {previousVisitFields.length < 5 && (
                    <button
                      type="button"
                      onClick={() => appendPreviousVisit({ arrivalDate: '', stayValue: '', stayUnit: '' })}
                      className="inline-flex items-center gap-1 rounded-xl border border-brand bg-white px-3 py-1.5 text-sm font-semibold text-brand-dark hover:bg-brand-soft"
                    >
                      + הוסף ביקור
                    </button>
                    )}
                  </div>
                  {translationErrors.has('previousUSVisits') && (
                    <span className="text-red-500 text-sm">נדרש לפחות ביקור אחד</span>
                  )}
                  <div className="space-y-3">
                    {previousVisitFields.map((field, index) => (
                      <div key={field.id} className="grid grid-cols-1 sm:grid-cols-[1fr_100px_130px_auto] gap-2 items-end bg-white border border-line rounded-lg p-3">
                        <DateSelectInput
                          label="תאריך הגעה"
                          name={`previousUSVisits.${index}.arrivalDate`}
                          register={register} getFieldError={getFieldError} translationErrors={translationErrors}
                          setValue={setValue} watch={watch}
                          className="flex flex-col"
                        />
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">כמות</label>
                          <input
                            {...register(`previousUSVisits.${index}.stayValue`)}
                            placeholder="מספר"
                            dir="ltr"
                            className={`w-full rounded-xl p-2 border text-sm ${getFieldError(`previousUSVisits.${index}.stayValue`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                          />
                          {getFieldError(`previousUSVisits.${index}.stayValue`) && (
                            <span className="text-red-500 text-xs mt-0.5 block">שדה חובה</span>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">יחידה</label>
                          <select
                            {...register(`previousUSVisits.${index}.stayUnit`)}
                            className={`w-full rounded-xl p-2 border text-sm bg-white ${getFieldError(`previousUSVisits.${index}.stayUnit`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                            dir="ltr"
                          >
                            <option value="">-- יחידה --</option>
                            <option value="LESS THAN 24 HOURS">פחות מ-24 שעות</option>
                            <option value="DAYS">ימים</option>
                            <option value="WEEKS">שבועות</option>
                            <option value="MONTHS">חודשים</option>
                            <option value="YEARS">שנים</option>
                          </select>
                          {getFieldError(`previousUSVisits.${index}.stayUnit`) && (
                            <span className="text-red-500 text-xs mt-0.5 block">שדה חובה</span>
                          )}
                        </div>
                        {previousVisitFields.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removePreviousVisit(index)}
                            className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium"
                          >
                            הסר ✕
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {i94Enabled && (i94State.status === 'loading' || i94State.status === 'error' || i94State.data || i94RunStatus === 'finished_failure') && (
                <details className="rounded-lg border border-slate-200 bg-slate-50/90">
                  <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-brand-dark [&::-webkit-details-marker]:hidden">
                    הצג מידע שיובא מ-I-94
                  </summary>
                  <div className="space-y-3 px-4 pb-4">
                    {i94State.status === 'loading' && (
                      <p className="text-sm text-brand">הבדיקה רצה ברקע. הביקורים הקודמים יתמלאו כשהיא מסתיימת.</p>
                    )}
                    {(i94State.status === 'error' || i94RunStatus === 'finished_failure') && (
                      <p className="text-sm text-red-700">{i94State.error || i94RunDetail || 'בדיקת I-94 נכשלה'}</p>
                    )}
                    {i94State.data && (
                      <div className="overflow-x-auto">
                        {!i94State.data.success && <p className="text-sm text-amber-800">לא הוחזרה היסטוריה.</p>}
                        {i94State.data.history?.length > 0 ? (
                          <table className="min-w-full text-sm border border-line bg-white rounded-xl">
                            <thead>
                              <tr className="bg-slate-100 text-right">
                                <th className="p-2 border-b">תאריך</th>
                                <th className="p-2 border-b">סוג</th>
                                <th className="p-2 border-b">מיקום</th>
                              </tr>
                            </thead>
                            <tbody>
                              {i94State.data.history.map((row, i) => (
                                <tr key={`${row.date}-${i}`} className="border-b border-line">
                                  <td className="p-2 font-mono" dir="ltr">{row.date}</td>
                                  <td className="p-2">{row.type}</td>
                                  <td className="p-2">{row.location}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          i94State.data.success && <p className="text-sm text-slate-600">אין רשומות היסטוריה.</p>
                        )}
                      </div>
                    )}
                  </div>
                </details>
              )}

              {/* ── 2. US Driver's License ── */}
              <div className="rounded-lg border border-line bg-white p-3 space-y-3">
                <div className="flex flex-col xl:flex-row gap-4 xl:items-start xl:gap-6">
                  <div className="shrink-0 xl:min-w-[260px]">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="היה לכם רישיון נהיגה אמריקאי?" name="hasUSDriversLicense" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  </div>
                  {w.hasUSDriversLicense === 'yes' && (
                    <div className="flex-1 min-w-0 space-y-4 rounded-lg border-r-4 border-brand bg-paper p-4">
                      <div className="space-y-2 rounded-lg border border-line bg-white p-3">
                        <p className="text-xs text-slate-600">
                          העלו צילום של הרישיון. נזהה את המספר ואת המדינה, ותתבקשו לאשר את הפרטים.
                        </p>
                        {usLicenseOcr.status === 'loading' && <p className="text-sm text-brand">מזהה פרטי רישיון מהקובץ…</p>}
                        {usLicenseOcr.status === 'idle' && usLicenseOcr.message && <p className="text-sm text-green-700">{usLicenseOcr.message}</p>}
                        <DocumentFileSlot
                          label="רישיון נהיגה אמריקאי (צילום / PDF)"
                          name="americanLicenseScan"
                          register={register}
                          setValue={setValue}
                          getFieldError={getFieldError}
                          watchedValue={americanLicenseScanWatch}
                          accept="image/*,application/pdf"
                          onFilePicked={(f) => pickUploadedDocument('americanLicenseScan', f, runUsLicenseOcrFromFile)}
                          onFileRemoved={() => { void removeUploadedDocument('americanLicenseScan') }}
                        />
                        {renderDocumentCheck('usLicense')}
                      </div>
                      <div className="space-y-3">
                        {usDriversLicenseFields.map((field, index) => (
                          <div key={field.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end bg-white border border-line rounded-lg p-3">
                            <div>
                              <label className="block text-xs font-medium text-slate-600 mb-1">מספר רישיון</label>
                              <input
                                {...register(`usDriversLicenses.${index}.number`)}
                                placeholder="License Number"
                                dir="ltr"
                                disabled={!!watch(`usDriversLicenses.${index}.numberDoNotKnow`)}
                                className={`w-full rounded-xl p-2 border text-sm ${translationErrors.has(`usDriversLicenses.${index}.number`) ? 'border-red-400 bg-red-50' : 'border-slate-200'} disabled:bg-slate-100 disabled:text-slate-500`}
                              />
                              <label className="inline-flex items-center gap-1.5 mt-1 text-xs text-slate-600 cursor-pointer">
                                <input type="checkbox" {...register(`usDriversLicenses.${index}.numberDoNotKnow`)} className="rounded-xl" />
                                Does Not Know
                              </label>
                              {translationErrors.has(`usDriversLicenses.${index}.number`) && (
                                <span className="text-red-500 text-xs block">שדה חובה</span>
                              )}
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-slate-600 mb-1">מדינה</label>
                              <input
                                {...register(`usDriversLicenses.${index}.state`)}
                                placeholder="e.g. CA, NY"
                                dir="ltr"
                                className={`w-full rounded-xl p-2 border text-sm ${translationErrors.has(`usDriversLicenses.${index}.state`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                              />
                              {translationErrors.has(`usDriversLicenses.${index}.state`) && (
                                <span className="text-red-500 text-xs block">שדה חובה</span>
                              )}
                            </div>
                            {usDriversLicenseFields.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeUSDriversLicense(index)}
                                className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium"
                              >
                                הסר ✕
                              </button>
                            )}
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => appendUSDriversLicense({ number: '', numberDoNotKnow: false, state: '' })}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft"
                        >
                          <span aria-hidden className="text-lg leading-none">+</span>
                          הוסף רישיון
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* ── 3. Previous US Visa ── */}
              <div className="rounded-lg border border-line bg-white p-3 space-y-3">
                <div className="flex flex-col xl:flex-row gap-4 xl:items-start xl:gap-6">
                  <div className="shrink-0 xl:min-w-[280px]">
                    <FormRadioGroup register={register} getFieldError={getFieldError} label="היה לכם בעבר ויזה לארה״ב?" name="hadUSVisa" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                  </div>
                  {w.hadUSVisa === 'yes' && (
                    <div className="flex-1 min-w-0 space-y-4 rounded-lg border-r-4 border-brand bg-paper p-4">
                      <div className="space-y-2 rounded-lg border border-line bg-white p-3">
                        <p className="text-xs text-slate-600">
                          העלו צילום של הוויזה. נזהה את מספר הוויזה ואת תאריך ההנפקה, ותתבקשו לאשר את הפרטים.
                        </p>
                        {previousVisaOcr.status === 'loading' && <p className="text-sm text-brand">מזהה תאריכים מהקובץ…</p>}
                        {previousVisaOcr.status === 'idle' && previousVisaOcr.message && <p className="text-sm text-green-700">{previousVisaOcr.message}</p>}
                        <DocumentFileSlot
                          label="ויזה קודמת במידה ויש (צילום / PDF)"
                          name="existingVisaScan"
                          register={register}
                          setValue={setValue}
                          getFieldError={getFieldError}
                          watchedValue={existingVisaScanWatch}
                          accept="image/*,application/pdf"
                          onFilePicked={(f) => pickUploadedDocument('existingVisaScan', f, runPreviousVisaOcrFromFile)}
                          onFileRemoved={() => { void removeUploadedDocument('existingVisaScan') }}
                        />
                        {renderDocumentCheck('previousUsVisa')}
                      </div>
                      <div>
                        <FormInput
                          register={register}
                          getFieldError={getFieldError}
                          label="מספר הויזה"
                          name="visaNumber"
                          hint="מספר אדום על מדבקת הויזה, לדוגמה: Y0000000000"
                          disabled={!!w.visaNumberDoNotKnow}
                        />
                        <label className="inline-flex items-center gap-1.5 mt-1 text-xs text-slate-600 cursor-pointer">
                          <input type="checkbox" {...register('visaNumberDoNotKnow')} className="rounded-xl" />
                          Does Not Know
                        </label>
                      </div>
                      <DateSelectInput label="תאריך הנפקת הויזה האחרונה" name="lastVisaIssueDate" hint="ניתן למלא אוטומטית מצילום הויזה" register={register} getFieldError={getFieldError} translationErrors={translationErrors} setValue={setValue} watch={watch} />
                      <FormRadioGroup register={register} getFieldError={getFieldError} label="האם מבקשים אותו סוג ויזה כמו הפעם הקודמת?" name="sameVisaType" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
                      <FormRadioGroup register={register} getFieldError={getFieldError} label="האם הויזה הקודמת שלכם הונפקה בישראל?" name="visaIssuedInIsrael" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
                      <FormRadioGroup register={register} getFieldError={getFieldError} label="האם עברת טביעות אצבעות של 10 אצבעות בארה״ב?" name="tenPrinted" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                      <div>
                        <FormRadioGroup register={register} getFieldError={getFieldError} label="האם הויזה שלכם בוטלה או נשללה?" name="visaWasCancelled" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                        {w.visaWasCancelled === 'yes' && (
                          <div className="mt-2">
                            <FormInput register={register} getFieldError={getFieldError} label="הסבר לביטול/שלילת הויזה" name="visaWasCancelledExplanation" type="textarea" />
                          </div>
                        )}
                      </div>
                      <div>
                        <FormRadioGroup register={register} getFieldError={getFieldError} label="האם הויזה שלכם לארה״ב אי פעם אבדה או נגנבה?" name="visaLostOrStolen" options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                        {w.visaLostOrStolen === 'yes' && (
                          <div className="mt-2 space-y-3 rounded-lg border-r-4 border-amber-400 bg-amber-50 p-3">
                            <FormInput register={register} getFieldError={getFieldError} label="שנת האובדן / גניבה" name="visaLostOrStolenYear" hint="לדוגמה: 2018" />
                            <FormInput register={register} getFieldError={getFieldError} label="הסבר על האובדן / גניבה" name="visaLostOrStolenExplanation" type="textarea" />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* ── 4. Refused / Denied ── */}
              <div>
                <FormRadioGroup
                  register={register}
                  getFieldError={getFieldError}
                  label="האם אי פעם נדחתם לוויזה לארה״ב, סורבתם כניסה, או משכתם בקשה בנמל הכניסה?"
                  name="refusedOrDeniedUS"
                  options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
                />
                {w.refusedOrDeniedUS === 'yes' && (
                  <div className="mt-2 rounded-lg border-r-4 border-red-400 bg-red-50 p-3">
                    {returnMode === 'refusal' && !String(w.refusedOrDeniedExplanation || '').trim() && (
                      <p className="mb-2 text-sm font-medium leading-6 text-amber-900">
                        עדכנו את הסבר הסירוב: מתי, איפה ולמה נדחתה הבקשה.
                      </p>
                    )}
                    <FormInput register={register} getFieldError={getFieldError} label="הסבר — מתי, איפה, ומדוע" name="refusedOrDeniedExplanation" type="textarea" />
                  </div>
                )}
              </div>

              {/* ── 5. Immigrant petition ── */}
              <div>
                <FormRadioGroup
                  register={register}
                  getFieldError={getFieldError}
                  label="האם הוגשה בעבר בקשת הגירה עבורכם?"
                  name="immigrantPetition"
                  options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
                />
                {w.immigrantPetition === 'yes' && (
                  <div className="mt-2 rounded-lg border-r-4 border-brand bg-brand-soft p-3">
                    <FormInput register={register} getFieldError={getFieldError} label="הסבר — מי הגיש, מתי, ומה הסטטוס" name="immigrantPetitionExplanation" type="textarea" />
                  </div>
                )}
              </div>

            </div>
          </section>

          <section id="section-us-contact" className="space-y-4">
            <SectionCopyHeader
              title={<>איש קשר בארה&quot;ב</>}
              sectionId="usContact"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />
            <FormRadioGroup
              register={register}
              getFieldError={getFieldError}
              label="האם יש לכם איש קשר בארה״ב?"
              name="hasUSContact"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]}
            />
            {w.hasUSContact === 'yes' && (
              <>
                <p className="text-sm text-slate-600">
                  חובה להזין פרטים מלאים של איש קשר או שם ארגון בארה״ב, וכן כתובת ומספר טלפון.
                  בטופס DS-160 זה אחד מהשניים: אם ממלאים ארגון בלבד (למשל שם המלון) יש לסמן לא ידוע ליד איש הקשר — אסור להשאיר את השמות ריקים. אם ממלאים שם אדם בלבד, סמנו לא ידוע ליד שם הארגון.
                </p>
                <div className="space-y-4 bg-paper p-4 rounded-xl border border-line">

                {/* Contact Person */}
                <div id="field-contactSurnames" className={`bg-white rounded-xl border p-4 space-y-3 ${contactSurnamesError || contactGivenNamesError ? 'border-red-400 bg-red-50' : 'border-line'}`}>
                  <p className="font-semibold text-ink">איש קשר <span className="text-slate-500 font-normal text-sm">(נדרש אחד מבין איש קשר או ארגון)</span></p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">שם משפחה</label>
                      <input
                        type="text"
                        {...register('contactSurnames')}
                        disabled={watch('contactNameDoNotKnow')}
                        className="rounded-xl p-2 border border-slate-200 w-full disabled:bg-slate-100 disabled:text-slate-500"
                        dir="ltr"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">שם פרטי</label>
                      <input
                        type="text"
                        {...register('contactGivenNames')}
                        disabled={watch('contactNameDoNotKnow')}
                        className="rounded-xl p-2 border border-slate-200 w-full disabled:bg-slate-100 disabled:text-slate-500"
                        dir="ltr"
                      />
                    </div>
                  </div>
                  {(contactSurnamesError || contactGivenNamesError) && (
                    <span className="text-red-500 text-xs">יש להזין שם משפחה ושם פרטי, או להזין שם ארגון</span>
                  )}
                  <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input type="checkbox" {...register('contactNameDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                    <span className="text-slate-500">(חובה אם יש ארגון ואין אדם)</span>
                  </label>
                </div>

                {/* Organization Name */}
                <div id="field-contactOrganization" className={`bg-white rounded-xl border p-4 space-y-2 ${contactOrganizationError ? 'border-red-400 bg-red-50' : 'border-line'}`}>
                  <div className="flex flex-col gap-1">
                    <label className="font-semibold text-sm text-slate-700">שם ארגון <span className="text-slate-500 font-normal text-sm">(נדרש אחד מבין איש קשר או ארגון)</span></label>
                    <input
                      type="text"
                      {...register('contactOrganization')}
                      disabled={watch('contactOrganizationDoNotKnow')}
                      className="rounded-xl p-2 border border-slate-200 w-full disabled:bg-slate-100 disabled:text-slate-500"
                      dir="ltr"
                    />
                    {contactOrganizationError && <span className="text-red-500 text-xs">יש להזין שם ארגון, או פרטים מלאים של איש קשר</span>}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input type="checkbox" {...register('contactOrganizationDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                    <span className="text-slate-500">(חובה אם יש אדם ואין ארגון)</span>
                  </label>
                </div>

                {/* Relationship */}
                <div className="flex flex-col gap-1">
                  <label className="font-semibold text-sm text-slate-700">קשר אליך</label>
                  <select {...register('contactRelationship')} className="rounded-xl p-2 border border-slate-200 bg-white">
                    <option value="">בחר...</option>
                    <option value="RELATIVE">קרוב משפחה</option>
                    <option value="SPOUSE">בן/בת זוג</option>
                    <option value="FRIEND">חבר/ה</option>
                    <option value="BUSINESS ASSOCIATE">שותף עסקי</option>
                    <option value="EMPLOYER">מעסיק</option>
                    <option value="SCHOOL OFFICIAL">נציג מוסד לימודי</option>
                    <option value="OTHER">אחר</option>
                  </select>
                </div>

                {/* Address & Phone */}
                <div className="bg-white rounded-xl border border-line p-4 space-y-3">
                  <p className="font-semibold text-slate-700 text-sm">כתובת וטלפון של איש הקשר</p>
                  <div className="grid grid-cols-1 gap-3">
                    <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב — שורה 1" name="contactStreet" hint="לדוגמה: 123 Main St" onBlur={rewriteIntakeInBrowser ? () => repairPackedUsAddress('contact') : undefined} />
                    <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב — שורה 2" name="contactStreet2" optional />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <FormInput register={register} getFieldError={getFieldError} label="עיר" name="contactCity" hint="לדוגמה: Miami" />
                      <FormSelect register={register} getFieldError={getFieldError} label="מדינה" name="contactState" options={['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC','AS','GU','MP','PR','VI']} />
                    </div>
                    <FormInput register={register} getFieldError={getFieldError} label="מיקוד, אם ידוע" name="contactZip" hint="לדוגמה: 33101 או 33101-5678" optional naGate watch={watch} setValue={setValue} />
                    <FormInput register={register} getFieldError={getFieldError} label="טלפון" name="contactPhone" hint="לדוגמה: 5555555555" type="tel" digitsOnly />
                    {/* Email + Does Not Apply */}
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">אימייל</label>
                      <input
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        {...register('contactEmail')}
                        disabled={watch('contactEmailDoesNotApply')}
                        className="rounded-xl p-2 border border-slate-200 w-full disabled:bg-slate-100 disabled:text-slate-500"
                        dir="ltr"
                        placeholder="emailaddress@example.com"
                      />
                      <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer mt-1 self-end">
                        <input type="checkbox" {...register('contactEmailDoesNotApply')} className="rounded-xl" />
                        לא רלוונטי
                      </label>
                    </div>
                  </div>
                </div>
                </div>
              </>
            )}
            {w.hasUSContact === 'no' && (
              <div className="space-y-3 bg-paper p-4 rounded-xl border border-line">
                <p className="text-sm text-slate-600">
                  פרטי המלון ימולאו אוטומטית לפי העיר והמדינה שהוזנו בתכנון הנסיעה.
                </p>
                {rewriteIntakeInBrowser && <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    ['שם ארגון', 'contactOrganization'],
                    ['כתובת רחוב — שורה 1', 'contactStreet'],
                    ['עיר', 'contactCity'],
                    ['מדינה', 'contactState'],
                    ['טלפון', 'contactPhone'],
                  ].map(([label, name]) => (
                    <div key={name} className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">{label}</label>
                      <input
                        type="text"
                        {...register(name)}
                        readOnly
                        className={`rounded-xl p-2 border bg-slate-100 ${isCityFieldName(name) && cityTooLongMessage(watch(name)) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                        dir="ltr"
                      />
                      {isCityFieldName(name) && cityTooLongMessage(watch(name)) && (
                        <span className="text-red-500 text-sm">{cityTooLongMessage(watch(name))}</span>
                      )}
                    </div>
                  ))}
                </div>}
              </div>
            )}
          </section>

          <section id="section-family" className="space-y-6">
            <SectionCopyHeader
              title="מידע משפחתי: קרובים"
              sectionId="family"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />
            <p className="text-sm text-slate-600 bg-brand-soft border border-brand/15 rounded-xl p-3">
              הערה: מסרו מידע על ההורים הביולוגיים. אם אומצתם, מסרו מידע על ההורים המאמצים.
            </p>

            {/* ── Father ── */}
            <div className="space-y-4 bg-paper p-4 rounded-xl border border-line">
              <h3 className="font-bold text-lg">שם מלא ותאריך לידה — אב</h3>

              {/* Surnames */}
              <div className="flex flex-col gap-1">
                <label className="font-semibold text-sm text-slate-700">שם משפחה</label>
                <div className="flex items-center gap-3">
                  <input type="text" {...register('fatherSurnames')} disabled={watch('fatherSurnamesDoNotKnow')}
                    className={`rounded-xl p-2 border flex-1 disabled:bg-slate-100 disabled:text-slate-500 ${translationErrors.has('fatherSurnames') || fieldTooLongMessage('fatherSurnames', watch('fatherSurnames')) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                    dir="ltr" placeholder="e.g., Hernandez Garcia" />
                  <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                    <input type="checkbox" {...register('fatherSurnamesDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                  </label>
                </div>
                {fieldTooLongMessage('fatherSurnames', watch('fatherSurnames')) && (
                  <span className="text-red-500 text-sm">{fieldTooLongMessage('fatherSurnames', watch('fatherSurnames'))}</span>
                )}
                {translationErrors.has('fatherSurnames') && <span className="text-red-500 text-xs">נדרש שם פרטי או שם משפחה</span>}
              </div>

              {/* Given Names */}
              <div className="flex flex-col gap-1">
                <label className="font-semibold text-sm text-slate-700">שם פרטי</label>
                <div className="flex items-center gap-3">
                  <input type="text" {...register('fatherGivenNames')} disabled={watch('fatherGivenNamesDoNotKnow')}
                    className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500"
                    dir="ltr" placeholder="e.g., Juan Miguel" />
                  <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                    <input type="checkbox" {...register('fatherGivenNamesDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                  </label>
                </div>
              </div>

              {/* Date of Birth */}
              <div className="flex flex-col gap-1">
                <div className="flex items-end gap-4 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <DateSelectInput label="תאריך לידה" name="fatherBirthDate" optional register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                  </div>
                  <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer pb-1">
                    <input type="checkbox" {...register('fatherBirthDateDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                  </label>
                </div>
              </div>

              {/* Is father in the U.S.? */}
              <FormRadioGroup register={register} getFieldError={getFieldError} label="האם האב שלכם נמצא בארה״ב?" name="fatherInUS" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
              {w.fatherInUS === 'yes' && (
                <div className="pr-4 border-r-4 border-brand">
                  <FormSelect register={register} getFieldError={getFieldError} label="מעמד האב" name="fatherUSStatus"
                    options={[
                      { value: 'U.S. CITIZEN', label: 'אזרח אמריקאי' },
                      { value: 'U.S. LEGAL PERMANENT RESIDENT (LPR)', label: 'תושב קבע חוקי' },
                      { value: 'NONIMMIGRANT', label: 'שאינו מהגר' },
                      { value: 'OTHER/I DON\'T KNOW', label: 'אחר / לא יודע' },
                    ]} />
                </div>
              )}
            </div>

            {/* ── Mother ── */}
            <div className="space-y-4 bg-paper p-4 rounded-xl border border-line">
              <h3 className="font-bold text-lg">שם מלא ותאריך לידה — אם</h3>

              {/* Surnames */}
              <div className="flex flex-col gap-1">
                <label className="font-semibold text-sm text-slate-700">שם משפחה</label>
                <div className="flex items-center gap-3">
                  <input type="text" {...register('motherSurnames')} disabled={watch('motherSurnamesDoNotKnow')}
                    className={`rounded-xl p-2 border flex-1 disabled:bg-slate-100 disabled:text-slate-500 ${translationErrors.has('motherSurnames') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                    dir="ltr" placeholder="e.g., Hernandez Garcia" />
                  <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                    <input type="checkbox" {...register('motherSurnamesDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                  </label>
                </div>
                {translationErrors.has('motherSurnames') && <span className="text-red-500 text-xs">נדרש שם פרטי או שם משפחה</span>}
              </div>

              {/* Given Names */}
              <div className="flex flex-col gap-1">
                <label className="font-semibold text-sm text-slate-700">שם פרטי</label>
                <div className="flex items-center gap-3">
                  <input type="text" {...register('motherGivenNames')} disabled={watch('motherGivenNamesDoNotKnow')}
                    className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500"
                    dir="ltr" placeholder="e.g., Juanita Miguel" />
                  <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                    <input type="checkbox" {...register('motherGivenNamesDoNotKnow')} className="rounded-xl" />
                    לא ידוע
                  </label>
                </div>
              </div>

              {/* Date of Birth */}
              <div className="flex items-end gap-4 flex-wrap">
                <div className="flex-1 min-w-0">
                  <DateSelectInput label="תאריך לידה" name="motherBirthDate" optional register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                </div>
                <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer pb-1">
                  <input type="checkbox" {...register('motherBirthDateDoNotKnow')} className="rounded-xl" />
                  לא ידוע
                </label>
              </div>

              {/* Is mother in the U.S.? */}
              <FormRadioGroup register={register} getFieldError={getFieldError} label="האם האם שלכם נמצאת בארה״ב?" name="motherInUS" options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
              {w.motherInUS === 'yes' && (
                <div className="pr-4 border-r-4 border-brand">
                  <FormSelect register={register} getFieldError={getFieldError} label="מעמד האם" name="motherUSStatus"
                    options={[
                      { value: 'U.S. CITIZEN', label: 'אזרח אמריקאי' },
                      { value: 'U.S. LEGAL PERMANENT RESIDENT (LPR)', label: 'תושב קבע חוקי' },
                      { value: 'NONIMMIGRANT', label: 'שאינו מהגר' },
                      { value: 'OTHER/I DON\'T KNOW', label: 'אחר / לא יודע' },
                    ]} />
                </div>
              )}
            </div>

            {/* ── Q1: Immediate relatives (not parents) ── */}
            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם יש לכם קרובי משפחה מדרגה ראשונה (לא כולל הורים) בארה״ב?"
              name="hasCloseRelativesInUS"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />

            {w.hasCloseRelativesInUS === 'yes' && (
              <div className="space-y-4 pl-2 border-r-4 border-brand pr-4">
                <p className="text-sm text-slate-600">מסרו את הפרטים הבאים:</p>
                {translationErrors.has('spouseRelationshipConflict') && (
                  <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700">
                    קרוב/ת משפחה בארה״ב סומן/ה כבן/בת זוג, אך השם אינו תואם לפרטי בן/בת הזוג.
                    יש לתקן את סוג הקרבה או את פרטי בן/בת הזוג לפני התרגום.
                  </div>
                )}
                {usRelativeFields.map((field, index) => (
                  <div key={field.id} className="bg-paper border border-line rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-700">קרוב/ה #{index + 1}</span>
                      {usRelativeFields.length > 1 && (
                        <button type="button" onClick={() => removeUSRelative(index)} className="text-red-500 text-sm hover:underline">הסר</button>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">שם משפחה {translationErrors.has(`usRelatives.${index}.surnames`) && <span className="text-red-500">*</span>}</label>
                      <input type="text" {...register(`usRelatives.${index}.surnames`)}
                        className={`rounded-xl p-2 border w-full ${translationErrors.has(`usRelatives.${index}.surnames`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                        dir="ltr" />
                      {translationErrors.has(`usRelatives.${index}.surnames`) && <span className="text-red-500 text-xs">נדרש לפחות שם אחד</span>}
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">שם פרטי</label>
                      <input type="text" {...register(`usRelatives.${index}.givenNames`)}
                        className="rounded-xl p-2 border border-slate-200 w-full" dir="ltr" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">קשר אליך</label>
                      <select
                        {...register(`usRelatives.${index}.relationship`)}
                        className={`rounded-xl p-2 border bg-white ${getFieldError(`usRelatives.${index}.relationship`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                      >
                        <option value="">בחר...</option>
                        <option value="SPOUSE">בן/בת זוג</option>
                        <option value="FIANCÉ/FIANCÉE">ארוס/ה</option>
                        <option value="CHILD">ילד/ה</option>
                        <option value="SIBLING">אח/ות</option>
                        <option value="PARENT">הורה</option>
                        <option value="OTHER RELATIVE">קרוב משפחה אחר</option>
                      </select>
                      {getFieldError(`usRelatives.${index}.relationship`) && (
                        <span className="text-red-500 text-xs">שדה חובה</span>
                      )}
                    </div>
                    <FormSelect register={register} getFieldError={getFieldError} label="מעמד הקרוב" name={`usRelatives.${index}.status`}
                      options={['- SELECT ONE -', 'U.S. CITIZEN', 'U.S. LEGAL PERMANENT RESIDENT (LPR)', 'NONIMMIGRANT', 'OTHER/I DON\'T KNOW']} />
                  </div>
                ))}
                <button type="button"
                  onClick={() => appendUSRelative({ surnames: '', givenNames: '', relationship: '', status: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                  <span aria-hidden className="text-lg leading-none">+</span>
                  הוסף קרוב
                </button>
              </div>
            )}

            {/* ── Q2: Any other relatives — only shown if Q1 is NO ── */}
            {w.hasCloseRelativesInUS === 'no' && (
              <FormRadioGroup register={register} getFieldError={getFieldError}
                label="האם יש לכם קרובים נוספים בארה״ב?"
                name="hasOtherRelativesInUS"
                options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            )}
          </section>

          <section id="section-employment" className="space-y-4">
            <SectionCopyHeader
              title="תעסוקה / השכלה / הכשרה נוכחית"
              sectionId="employment"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
              onCopied={(_meta, values) => {
                const v = String(values?.currentOccupation || '')
                setOccupationCategory(WORK_OCCUPATIONS.includes(v) ? '__WORKING__' : (v || ''))
              }}
            />
            <p className="text-sm text-slate-600 bg-brand-soft border border-brand/15 rounded-xl p-3">
              הערה: מסרו מידע על התעסוקה או הלימודים שלכם הנוכחיים.
            </p>
            <div className="space-y-3 mb-4">
              {/* Level 1 — primary category */}
              <div className="flex flex-col">
                <label className="font-semibold mb-1 text-slate-700">
                  עיסוק עיקרי <span className="text-red-500" aria-hidden="true">*</span>
                </label>
                <select
                  required
                  aria-required="true"
                  value={occupationCategory}
                  onChange={(e) => {
                    const v = e.target.value
                    setOccupationCategory(v)
                    if (v !== '__WORKING__') {
                      setValue('currentOccupation', v, { shouldDirty: true, shouldValidate: true })
                    } else {
                      setValue('currentOccupation', '', { shouldDirty: true })
                    }
                  }}
                  className={`rounded-xl p-2 border ${getFieldError('currentOccupation') && occupationCategory !== '__WORKING__' ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                >
                  <option value="">בחר...</option>
                  <option value="STUDENT">סטודנט/ית</option>
                  <option value="__WORKING__">עובד/ת</option>
                  <option value="NOT EMPLOYED">לא מועסק/ת</option>
                  <option value="RETIRED">פנסיה</option>
                  <option value="HOMEMAKER">עקר/עקרת בית</option>
                </select>
              </div>

              {/* Level 2 — specific work field (only when עובד/ת) */}
              {occupationCategory === '__WORKING__' && (
                <div className="flex flex-col pr-4 border-r-4 border-brand/40">
                  <label className="font-semibold mb-1 text-slate-700 text-sm">
                    תחום עיסוק <span className="text-red-500" aria-hidden="true">*</span>
                  </label>
                  <select
                    required
                    aria-required="true"
                    {...register('currentOccupation')}
                    className={`rounded-xl p-2 border ${getFieldError('currentOccupation') ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                  >
                    <option value="">בחרו תחום...</option>
                    <option value="AGRICULTURE">חקלאות</option>
                    <option value="ARTIST/PERFORMER">אמן / מבצע</option>
                    <option value="BUSINESS">עסקים</option>
                    <option value="COMMUNICATIONS">תקשורת</option>
                    <option value="COMPUTER SCIENCE">מדעי המחשב</option>
                    <option value="CULINARY/FOOD SERVICES">קולינריה / שירותי מזון</option>
                    <option value="EDUCATION">חינוך</option>
                    <option value="ENGINEERING">הנדסה</option>
                    <option value="GOVERNMENT">ממשלה / שירות ציבורי</option>
                    <option value="LEGAL PROFESSION">משפטים</option>
                    <option value="MEDICAL/HEALTH">רפואה / בריאות</option>
                    <option value="MILITARY">צבא</option>
                    <option value="NATURAL SCIENCE">מדעי הטבע</option>
                    <option value="PHYSICAL SCIENCES">מדעים פיזיקליים</option>
                    <option value="RELIGIOUS VOCATION">עיסוק דתי</option>
                    <option value="RESEARCH">מחקר</option>
                    <option value="SOCIAL SCIENCE">מדעי החברה</option>
                    <option value="OTHER">אחר</option>
                  </select>
                  {getFieldError('currentOccupation') && <span className="text-red-500 text-sm mt-1">שדה חובה</span>}
                </div>
              )}
              {getFieldError('currentOccupation') && occupationCategory !== '__WORKING__' && (
                <span className="text-red-500 text-sm">שדה חובה</span>
              )}
            </div>

            {/* Employed occupations → employer details */}
            {['AGRICULTURE','ARTIST/PERFORMER','BUSINESS','COMMUNICATIONS','COMPUTER SCIENCE','CULINARY/FOOD SERVICES','EDUCATION','ENGINEERING','GOVERNMENT','LEGAL PROFESSION','MEDICAL/HEALTH','MILITARY','NATURAL SCIENCE','PHYSICAL SCIENCES','RELIGIOUS VOCATION','RESEARCH','SOCIAL SCIENCE','OTHER'].includes(w.currentOccupation) && (
              <div className="space-y-4 bg-paper p-4 rounded-xl border border-line">
                <FormInput register={register} getFieldError={getFieldError} label="שם המעסיק / מוסד הלימודים" name="employerName" />

                {/* Address sub-section */}
                <div className="bg-white rounded-xl border border-line p-3 space-y-3">
                  <p className="text-sm font-semibold text-slate-600">כתובת המעסיק / מוסד הלימודים:</p>
                  <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 1)" name="employerStreet" hint="ביישוב בלי שם רחוב אפשר להשאיר ריק — העיר תשמש ככתובת." />
                  <AddressLookupHint hints={addressLookupHints} name="employerStreet" />
                  <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 2)" name="employerStreet2" optional />
                  <FormInput register={register} getFieldError={getFieldError} label="עיר" name="employerCity" />
                  <div className="flex flex-col gap-1">
                    <label className="font-semibold text-sm text-slate-700">מחוז</label>
                    <div className="flex items-center gap-3">
                      <input type="text" {...register('employerState')} disabled={watch('employerStateDoesNotApply')}
                        className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                      <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                        <input type="checkbox" {...register('employerStateDoesNotApply')} className="rounded-xl" />
                        לא רלוונטי
                      </label>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="font-semibold text-sm text-slate-700">מיקוד</label>
                    <div className="flex items-center gap-3">
                      <input type="text" autoComplete="postal-code" inputMode="numeric" {...register('employerZip')} disabled={watch('employerZipDoesNotApply')}
                        className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                      <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                        <input type="checkbox" {...register('employerZipDoesNotApply')} className="rounded-xl" />
                        לא רלוונטי
                      </label>
                    </div>
                    <AddressLookupHint hints={addressLookupHints} name="employerZip" />
                  </div>
                  <FormInput register={register} getFieldError={getFieldError} label="טלפון" name="employerPhone" type="tel" digitsOnly />
                  <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה" name="employerCountry" />
                </div>

                <FormInput register={register} getFieldError={getFieldError} label="תפקיד / כותרת משרה" name="jobTitle" />

                <DateSelectInput label="תאריך תחילת עבודה" name="employmentStartDate" register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />

                {/* Monthly Income + Does Not Apply */}
                <div className="flex flex-col gap-1">
                  <label className="font-semibold text-sm text-slate-700">הכנסה חודשית במטבע מקומי</label>
                  <div className="flex items-center gap-3">
                    <CommaMoneyInput
                      name="monthlySalaryGross"
                      register={register}
                      control={control}
                      setValue={setValue}
                      disabled={watch('monthlySalaryDoesNotApply')}
                      className={`rounded-xl p-2 border flex-1 disabled:bg-slate-100 disabled:text-slate-500 ${fieldTooLongMessage('monthlySalaryGross', watch('monthlySalaryGross')) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                    />
                    <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                      <input type="checkbox" {...register('monthlySalaryDoesNotApply')} className="rounded-xl" />
                      לא רלוונטי
                    </label>
                  </div>
                  {fieldTooLongMessage('monthlySalaryGross', watch('monthlySalaryGross')) && (
                    <span className="text-red-500 text-sm">{fieldTooLongMessage('monthlySalaryGross', watch('monthlySalaryGross'))}</span>
                  )}
                </div>

                <FormInput register={register} getFieldError={getFieldError} label="תיאור קצר של התפקידים:" name="jobDuties" type="textarea" />
              </div>
            )}

            {/* STUDENT */}
            {w.currentOccupation === 'STUDENT' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-paper p-4 rounded-xl border border-line">
                <h3 className="col-span-full font-bold text-lg">פרטי לימודים נוכחיים</h3>
                <div className="col-span-full">
                  <FormRadioGroup register={register} getFieldError={getFieldError}
                    label="סוג הלימודים הנוכחיים"
                    name="studentLevel"
                    options={[{ label: 'תלמיד/ת תיכון', value: 'high_school' }, { label: 'לימודים על-תיכוניים', value: 'post_secondary' }]} />
                </div>
                <FormInput register={register} getFieldError={getFieldError} label="שם מוסד הלימודים" name="studentInstitutionName" />
                <FormInput register={register} getFieldError={getFieldError} label="תחום לימוד / תואר" name="studentDegree" />
                <DateSelectInput label="תאריך תחילת לימודים" name="studentStartDate" register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                <FormInput register={register} getFieldError={getFieldError} label="טלפון המוסד" name="studentInstitutionPhone" type="tel" digitsOnly />
                <FormInput register={register} getFieldError={getFieldError} label="כתובת רחוב המוסד" name="studentInstitutionStreet" hint="ביישוב בלי שם רחוב אפשר להשאיר ריק — העיר תשמש ככתובת." />
                <AddressLookupHint hints={addressLookupHints} name="studentInstitutionStreet" />
                <FormInput register={register} getFieldError={getFieldError} label="עיר" name="studentInstitutionCity" />
                <FormInput register={register} control={control} getFieldError={getFieldError} label="הכנסה חודשית" name="studentMonthlyIncome" optional naGate money watch={watch} setValue={setValue} />
              </div>
            )}

            {/* NOT EMPLOYED */}
            {w.currentOccupation === 'NOT EMPLOYED' && (
              <div className="bg-paper p-4 rounded-xl border border-line">
                <FormInput register={register} getFieldError={getFieldError} label="סיבת אי-העסקה" name="unemploymentReason" type="textarea" optional naGate watch={watch} setValue={setValue} />
              </div>
            )}

            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם עבדתם בעבר ב-5 השנים האחרונות?"
              name="workedAnotherJobLast5Years"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />

            {w.workedAnotherJobLast5Years === 'yes' && (
              <div className="space-y-4">
                {previousEmploymentFields.map((field, i) => (
                  <div key={field.id} className="bg-paper border border-line rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-700">פרטי מעסיק / תפקיד קודם:</p>
                      {previousEmploymentFields.length > 1 && (
                        <button type="button" onClick={() => removePreviousEmployment(i)} className="text-red-500 text-sm hover:underline">הסר</button>
                      )}
                    </div>

                    <FormInput register={register} getFieldError={getFieldError} label="שם המעסיק" name={`previousEmployments.${i}.employerName`} />

                    {/* Address */}
                    <div className="bg-white rounded-xl border border-line p-3 space-y-3">
                      <p className="text-xs text-slate-500">אם ידוע לך השדה, מלא אותו. ביישוב בלי שם רחוב אפשר להשאיר את הרחוב ריק — העיר תשמש ככתובת.</p>
                      <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 1)" name={`previousEmployments.${i}.street`} />
                      <AddressLookupHint hints={addressLookupHints} name={`previousEmployments.${i}.street`} />
                      <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 2)" name={`previousEmployments.${i}.street2`} optional />
                      <FormInput register={register} getFieldError={getFieldError} label="עיר" name={`previousEmployments.${i}.city`} />
                      <div className="flex flex-col gap-1">
                        <label className="font-semibold text-sm text-slate-700">מחוז</label>
                        <div className="flex items-center gap-3">
                          <input type="text" {...register(`previousEmployments.${i}.state`)} disabled={watch(`previousEmployments.${i}.stateDoesNotApply`)}
                            className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                          <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                            <input type="checkbox" {...register(`previousEmployments.${i}.stateDoesNotApply`)} className="rounded-xl" />
                            לא רלוונטי
                          </label>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="font-semibold text-sm text-slate-700">מיקוד</label>
                        <div className="flex items-center gap-3">
                          <input type="text" autoComplete="postal-code" inputMode="numeric" {...register(`previousEmployments.${i}.zip`)} disabled={watch(`previousEmployments.${i}.zipDoesNotApply`)}
                            className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                          <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                            <input type="checkbox" {...register(`previousEmployments.${i}.zipDoesNotApply`)} className="rounded-xl" />
                            לא רלוונטי
                          </label>
                        </div>
                        <AddressLookupHint hints={addressLookupHints} name={`previousEmployments.${i}.zip`} />
                      </div>
                      <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה" name={`previousEmployments.${i}.country`} />
                      <FormInput register={register} getFieldError={getFieldError} label="טלפון" name={`previousEmployments.${i}.phone`} type="tel" digitsOnly />
                    </div>

                    <FormInput register={register} getFieldError={getFieldError} label="תפקיד" name={`previousEmployments.${i}.jobTitle`} />

                    {/* Supervisor Surnames */}
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">שם משפחה של הממונה</label>
                      <div className="flex items-center gap-3">
                        <input type="text" {...register(`previousEmployments.${i}.supervisorSurnames`)}
                          disabled={watch(`previousEmployments.${i}.supervisorSurnamesDoNotKnow`)}
                          className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                        <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                          <input type="checkbox" {...register(`previousEmployments.${i}.supervisorSurnamesDoNotKnow`)} className="rounded-xl" />
                          לא ידוע
                        </label>
                      </div>
                    </div>

                    {/* Supervisor Given Names */}
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">שם פרטי של הממונה</label>
                      <div className="flex items-center gap-3">
                        <input type="text" {...register(`previousEmployments.${i}.supervisorGivenNames`)}
                          disabled={watch(`previousEmployments.${i}.supervisorGivenNamesDoNotKnow`)}
                          className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                        <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                          <input type="checkbox" {...register(`previousEmployments.${i}.supervisorGivenNamesDoNotKnow`)} className="rounded-xl" />
                          לא ידוע
                        </label>
                      </div>
                    </div>

                    <DateSelectInput label="תאריך תחילת העסקה" name={`previousEmployments.${i}.dateFrom`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                    <DateSelectInput label="תאריך סיום העסקה" name={`previousEmployments.${i}.dateTo`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                    <FormInput register={register} getFieldError={getFieldError} label="תיאור קצר של התפקידים:" name={`previousEmployments.${i}.duties`} type="textarea" />
                  </div>
                ))}
                <button type="button"
                  onClick={() => appendPreviousEmployment({ employerName: '', street: '', street2: '', city: '', state: '', stateDoesNotApply: true, zip: '', zipDoesNotApply: true, country: 'Israel', phone: '', jobTitle: '', supervisorSurnames: '', supervisorSurnamesDoNotKnow: false, supervisorGivenNames: '', supervisorGivenNamesDoNotKnow: false, dateFrom: '', dateTo: '', duties: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                  <span aria-hidden className="text-lg leading-none">+</span>
                  הוסף מעסיק קודם נוסף
                </button>
              </div>
            )}
          </section>

          <section id="section-education" className="space-y-4">
            <SectionCopyHeader
              title="השכלה"
              sectionId="education"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />

            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם למדתם בעבר במוסד חינוכי ברמת תיכון ומעלה?"
              name="hasEducation"
              note={w.currentOccupation === 'STUDENT' && w.studentLevel === 'high_school'
                ? 'בית הספר שבו אתם לומדים עכשיו כבר מולא בעיסוק, ואין לו תאריך סיום. אל תסמנו אותו כאן. אם אין בית ספר קודם שסיימתם, סמנו לא.'
                : 'רק מוסדות שכבר סיימתם. לימודים נוכחיים מולאים בעיסוק, בלי תאריך סיום.'}
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />

            {w.hasEducation === 'yes' && (
              <div className="space-y-4">
                <p className="text-sm text-slate-600">מסרו מידע על מוסדות הלימוד בהם למדתם.</p>
                {educationRecordFields.map((field, i) => (
                  <div key={field.id} className="bg-paper border border-line rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-slate-700">מוסד #{i + 1}</span>
                      {educationRecordFields.length > 1 && (
                        <button type="button" onClick={() => removeEducationRecord(i)} className="text-red-500 text-sm hover:underline">הסר</button>
                      )}
                    </div>

                    <FormInput register={register} getFieldError={getFieldError} label="שם המוסד" name={`educationRecords.${i}.institutionName`} />

                    {/* Address */}
                    <div className="bg-white rounded-xl border border-line p-3 space-y-3">
                      <p className="text-xs text-slate-500">אם ידוע לך השדה, מלא אותו. ביישוב בלי שם רחוב אפשר להשאיר את הרחוב ריק — העיר תשמש ככתובת.</p>
                      <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 1)" name={`educationRecords.${i}.street`} />
                      <AddressLookupHint hints={addressLookupHints} name={`educationRecords.${i}.street`} />
                      <FormInput register={register} getFieldError={getFieldError} label="רחוב (שורה 2)" name={`educationRecords.${i}.street2`} optional />
                      <FormInput register={register} getFieldError={getFieldError} label="עיר" name={`educationRecords.${i}.city`} />
                      <div className="flex flex-col gap-1">
                        <label className="font-semibold text-sm text-slate-700">מחוז</label>
                        <div className="flex items-center gap-3">
                          <input type="text" {...register(`educationRecords.${i}.state`)} disabled={watch(`educationRecords.${i}.stateDoesNotApply`)}
                            className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                          <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                            <input type="checkbox" {...register(`educationRecords.${i}.stateDoesNotApply`)} className="rounded-xl" />
                            לא רלוונטי
                          </label>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="font-semibold text-sm text-slate-700">מיקוד</label>
                        <div className="flex items-center gap-3">
                          <input type="text" autoComplete="postal-code" inputMode="numeric" {...register(`educationRecords.${i}.zip`)} disabled={watch(`educationRecords.${i}.zipDoesNotApply`)}
                            className="rounded-xl p-2 border border-slate-200 flex-1 disabled:bg-slate-100 disabled:text-slate-500" dir="ltr" />
                          <label className="flex items-center gap-1 text-sm text-slate-600 whitespace-nowrap cursor-pointer">
                            <input type="checkbox" {...register(`educationRecords.${i}.zipDoesNotApply`)} className="rounded-xl" />
                            לא רלוונטי
                          </label>
                        </div>
                        <AddressLookupHint hints={addressLookupHints} name={`educationRecords.${i}.zip`} />
                      </div>
                      <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה" name={`educationRecords.${i}.country`} />
                    </div>

                    <FormInput register={register} getFieldError={getFieldError} label="תחום לימוד" name={`educationRecords.${i}.courseOfStudy`} />
                    <DateSelectInput label="תאריך תחילת לימודים" name={`educationRecords.${i}.dateFrom`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                    <DateSelectInput label="תאריך סיום לימודים" name={`educationRecords.${i}.dateTo`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                  </div>
                ))}
                <button type="button"
                  onClick={() => appendEducationRecord({ institutionName: '', street: '', street2: '', city: '', state: '', stateDoesNotApply: true, zip: '', zipDoesNotApply: false, country: '', courseOfStudy: '', dateFrom: '', dateTo: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                  <span aria-hidden className="text-lg leading-none">+</span>
                  הוסף מוסד
                </button>
              </div>
            )}

            {/* Q: Clan or Tribe */}
            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם אתם שייכים לשבט?"
              name="hasClanOrTribe"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            {w.hasClanOrTribe === 'yes' && (
              <div className="pl-2 border-r-4 border-brand pr-4">
                <FormInput register={register} getFieldError={getFieldError} label="שם השבט" name="clanOrTribeName" />
              </div>
            )}

            {/* Languages — repeatable */}
            <div className={`space-y-2 ${translationErrors.has('languagesList.0.name') ? 'rounded-xl bg-red-50 p-2' : ''}`}>
              <p className="font-semibold text-sm text-slate-700">שפות שאתם דוברים <span className="text-red-500">*</span></p>
              {languagesListFields.map((field, i) => (
                <div key={field.id} className="flex items-center gap-3 bg-paper border border-line rounded-xl p-3">
                  <div className="flex flex-col gap-1 flex-1">
                    <SearchableSelect
                      label="שפה" name={`languagesList.${i}.name`} options={LANGUAGES_BILINGUAL}
                      register={register} setValue={setValue} watch={watch}
                      getFieldError={() => translationErrors.has(`languagesList.${i}.name`) || (i === 0 && translationErrors.has('languagesList.0.name')) ? { message: '' } : null}
                      placeholder="חפש שפה..."
                    />
                  </div>
                  {languagesListFields.length > 1 && (
                    <button type="button" onClick={() => removeLanguage(i)} className="text-red-500 text-sm hover:underline mt-5">הסר</button>
                  )}
                </div>
              ))}
              {translationErrors.has('languagesList.0.name') && <span className="text-red-500 text-xs">יש לפרט לפחות שפה אחת</span>}
              <button type="button" onClick={() => appendLanguage({ name: '' })}
                className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                <span aria-hidden className="text-lg leading-none">+</span>
                הוסף שפה
              </button>
            </div>

            {/* Q: Countries visited last 5 years — repeatable */}
            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם ביקרתם במדינות או אזורים כלשהם ב-5 השנים האחרונות?"
              name="visitedAbroadLast5Years"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            {w.visitedAbroadLast5Years === 'yes' && (
              <div className="space-y-2 pl-2 border-r-4 border-brand pr-4">
                <p className="text-sm text-slate-600">רשימת מדינות שביקרתם בהן</p>
                {countriesVisitedFields.map((field, i) => (
                  <div key={field.id} className="flex items-end gap-3 bg-paper border border-line rounded-xl p-3">
                    <div className="flex flex-col gap-1 flex-1">
                      <SearchableSelect
                        label="מדינה" name={`countriesVisited.${i}.country`} options={COUNTRIES_BILINGUAL}
                        register={register} setValue={setValue} watch={watch}
                        getFieldError={() => translationErrors.has(`countriesVisited.${i}.country`) || (i === 0 && translationErrors.has('countriesVisited.0.country')) ? { message: '' } : null}
                        placeholder="חפש מדינה בעברית..."
                      />
                    </div>
                    {countriesVisitedFields.length > 1 && (
                      <button type="button" onClick={() => removeCountryVisited(i)} className="text-red-500 text-sm hover:underline pb-2">הסר</button>
                    )}
                  </div>
                ))}
                <button type="button" onClick={() => appendCountryVisited({ country: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                  <span aria-hidden className="text-lg leading-none">+</span>
                  הוסף מדינה
                </button>
              </div>
            )}

            {/* Q: Organizations — repeatable, name only */}
            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם השתייכתם, תרמתם או עבדתם עבור ארגון מקצועי, חברתי או צדקה?"
              name="hasOrganizations"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            {w.hasOrganizations === 'yes' && (
              <div className="space-y-2 pl-2 border-r-4 border-brand pr-4">
                <p className="text-sm text-slate-600">רשימת ארגונים</p>
                {organizationFields.map((field, i) => {
                  const orgPath = `organizations.${i}.name`
                  const orgTooLong = fieldTooLongMessage(orgPath, watch(orgPath))
                  return (
                  <div key={field.id} className="flex items-end gap-3 bg-paper border border-line rounded-xl p-3">
                    <div className="flex flex-col gap-1 flex-1">
                      <label className="font-semibold text-sm text-slate-700">שם הארגון {translationErrors.has(orgPath) && <span className="text-red-500">*</span>}</label>
                      <input type="text" {...register(orgPath)}
                        className={`rounded-xl p-2 border w-full ${translationErrors.has(orgPath) || orgTooLong ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                        dir="ltr" />
                      {orgTooLong && <span className="text-red-500 text-sm">{orgTooLong}</span>}
                    </div>
                    {organizationFields.length > 1 && (
                      <button type="button" onClick={() => removeOrganization(i)} className="text-red-500 text-sm hover:underline pb-2">הסר</button>
                    )}
                  </div>
                  )
                })}
                <button type="button" onClick={() => appendOrganization({ name: '', type: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                  <span aria-hidden className="text-lg leading-none">+</span>
                  הוסף ארגון
                </button>
              </div>
            )}

            {/* Q: Specialized skills */}
            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם יש לכם כישורים מיוחדים כגון נשק חם, חומרי נפץ, גרעין, ביולוגיה או כימיה?"
              name="hasSpecializedSkills"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            {w.hasSpecializedSkills === 'yes' && (
              <div className="pl-2 border-r-4 border-brand pr-4">
                <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="specializedSkillsDescription" type="textarea" />
              </div>
            )}

            {/* Q: Military service — repeatable */}
            <div id="section-military" className="scroll-mt-24">
              {guestMode && (
                <p className="mb-3 text-sm leading-6 text-slate-600">
                  אם שירתתם בצבא, ציינו את התפקיד והתאריכים. אם לא, סמנו שלא.
                </p>
              )}
              <FormRadioGroup register={register} getFieldError={getFieldError}
                label="האם שירתתם בצבא?"
                name="servedInMilitary"
                options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            </div>
            {w.servedInMilitary === 'yes' && (
              <div className="space-y-4 pl-2 border-r-4 border-brand pr-4">
                <p className="text-sm text-slate-600">מסרו את פרטי השירות:</p>
                {militaryServiceFields.map((field, i) => (
                  <div key={field.id} className="bg-paper border border-line rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm text-slate-700">שירות #{i + 1}</span>
                      {militaryServiceFields.length > 1 && (
                        <button type="button" onClick={() => removeMilitaryService(i)} className="text-red-500 text-sm hover:underline">הסר</button>
                      )}
                    </div>
                    <CountrySelect register={register} setValue={setValue} watch={watch} getFieldError={getFieldError} label="מדינה" name={`militaryService.${i}.country`} />
                    <FormInput register={register} getFieldError={getFieldError} label="חיל / זרוע" name={`militaryService.${i}.branch`} />
                    <div className="flex flex-col gap-1">
                      <label className="font-semibold text-sm text-slate-700">דרגה</label>
                      <select {...register(`militaryService.${i}.rank`)} className="rounded-xl p-2 border border-slate-200 bg-white" dir="ltr">
                        <option value="">-- בחרו דרגה --</option>
                        {IDF_RANKS.map((r) => (
                          <option key={r.en} value={r.en}>{r.en} ({r.he})</option>
                        ))}
                      </select>
                    </div>
                    <FormInput register={register} getFieldError={getFieldError} label="התמחות צבאית" name={`militaryService.${i}.specialty`} naGate watch={watch} setValue={setValue} />
                    <DateSelectInput label="תאריך תחילת שירות" name={`militaryService.${i}.dateFrom`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                    <DateSelectInput label="תאריך סיום שירות" name={`militaryService.${i}.dateTo`} register={register} getFieldError={getFieldError} setValue={setValue} watch={watch} />
                  </div>
                ))}
                <button type="button"
                  onClick={() => appendMilitaryService({ country: '', branch: '', rank: '', specialty: '', specialtyNA: false, dateFrom: '', dateTo: '' })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft">
                  <span aria-hidden className="text-lg leading-none">+</span>
                  הוסף שירות
                </button>
              </div>
            )}

            {/* Q: Paramilitary */}
            <FormRadioGroup register={register} getFieldError={getFieldError}
              label="האם שירתתם, הייתם חברים, או הייתם מעורבים ביחידה פרא-צבאית, קבוצת מורדים, או ארגון חמוש?"
              name="hasParamilitary"
              options={[{ label: 'כן', value: 'yes' }, { label: 'לא', value: 'no' }]} />
            {w.hasParamilitary === 'yes' && (
              <div className="pl-2 border-r-4 border-brand pr-4">
                <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="paramilitaryExplanation" type="textarea" />
              </div>
            )}
          </section>

          {/* Security and Background — collapsible */}
          <section id="section-security" className="space-y-4">
            <SectionCopyHeader
              title="ביטחון ורקע"
              sectionId="security"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
              onCopied={() => setSecuritySectionOpen(true)}
            />
            <p className="text-sm text-slate-600 bg-paper border border-line rounded-xl p-3">
              יש למסור את פרטי הביטחון והרקע הבאים. ייתכן שלא תונפק ויזה למי שנכלל בקטגוריות המוגדרות בחוק כבלתי קביל לארצות הברית. תשובת "כן" אינה שוללת אוטומטית את הזכאות לוויזה, אך אם התשובה היא "כן" ייתכן שתידרש התייצבות אישית בפני פקיד קונסולרי.
            </p>

            {/* Priority questions — shown in Hebrew outside the toggle */}
            <div className="space-y-4 border border-orange-200 bg-orange-50 rounded-lg p-4">
              <p className="text-sm font-semibold text-orange-800">שאלות חשובות — יש לענות עליהן</p>
              <div className="bg-white border border-line rounded-lg p-4 space-y-3">
                <FormRadioGroup register={register} getFieldError={getFieldError}
                  label="האם הורשעתם בפשע כלשהו או נעצרתם אי פעם, אפילו אם קיבלתם חנינה, מחיקה או הקלה דומה?"
                  name="arrestedOrConvicted"
                  options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                {w.arrestedOrConvicted === 'yes' && (
                  <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="arrestedOrConvictedExplanation" type="textarea" />
                )}
              </div>
              <div className="bg-white border border-line rounded-lg p-4 space-y-3">
                <FormRadioGroup register={register} getFieldError={getFieldError}
                  label="האם שהיתם בארצות הברית ללא אישור חוקי, או הפרתם תנאי ויזה?"
                  name="illegalStayInUS"
                  options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                {w.illegalStayInUS === 'yes' && (
                  <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="illegalStayInUSExplanation" type="textarea" />
                )}
              </div>
            </div>

            {/* Toggle */}
            <div className="flex items-center gap-6 flex-wrap bg-amber-50 border border-amber-200 rounded-lg p-4">
              <span className="font-semibold text-slate-700 text-sm">האם אחת מהשאלות הבאות מתאימה לכם?</span>
              <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-700">
                <input
                  type="radio"
                  name="securitySectionToggle"
                  checked={!securitySectionOpen}
                  onChange={() => setSecuritySectionOpen(false)}
                  className="accent-green-600 w-4 h-4"
                />
                לא — התשובה לכל השאלות היא "לא"
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-700">
                <input
                  type="radio"
                  name="securitySectionToggle"
                  checked={securitySectionOpen}
                  onChange={() => setSecuritySectionOpen(true)}
                  className="accent-red-600 w-4 h-4"
                />
                כן — ברצוננו למלא את שאלות האבטחה
              </label>
            </div>

            {securitySectionOpen && (
              <div className="space-y-8">
                {/* Part 1 */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-slate-700 text-base border-b pb-1">חלק 1 — רפואה ובריאות</h3>
                  <div className="space-y-4">
                    <div className="bg-paper border border-line rounded-lg p-4 space-y-3">
                      <FormRadioGroup
                        register={register}
                        getFieldError={getFieldError}
                        label='האם יש לכם מחלה מדבקת בעלת חשיבות לבריאות הציבור? (כולל שחין רך, זיבה, גרנולומה מפשעתית, צרעת מדבקת, לימפוגרנולומה ונראום, עגבת בשלב מדבק, שחפת פעילה, ומחלות נוספות כפי שנקבעו על ידי משרד הבריאות ושירותי האנוש של ארצות הברית.)'
                        name="communicableDisease"
                        options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
                      />
                      {w.communicableDisease === 'yes' && (
                        <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="communicableDiseaseExplanation" type="textarea" />
                      )}
                    </div>
                    <div className="bg-paper border border-line rounded-lg p-4 space-y-3">
                      <FormRadioGroup
                        register={register}
                        getFieldError={getFieldError}
                        label="האם יש לכם הפרעה נפשית או גופנית המהווה, או העלולה להוות, איום על הבטיחות או הרווחה שלכם או של אחרים?"
                        name="mentalDisorder"
                        options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
                      />
                      {w.mentalDisorder === 'yes' && (
                        <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="mentalDisorderExplanation" type="textarea" />
                      )}
                    </div>
                    <div className="bg-paper border border-line rounded-lg p-4 space-y-3">
                      <FormRadioGroup
                        register={register}
                        getFieldError={getFieldError}
                        label="האם אתם מכורים לסמים, או שהייתם מכורים לסמים בעבר?"
                        name="drugAbuser"
                        options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
                      />
                      {w.drugAbuser === 'yes' && (
                        <FormInput register={register} getFieldError={getFieldError} label="הסבר" name="drugAbuserExplanation" type="textarea" />
                      )}
                    </div>
                  </div>
                </div>

                {/* Part 2 */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-slate-700 text-base border-b pb-1">חלק 2 — עבירות פליליות</h3>
                  <div className="space-y-4">
                    {[
                      { name: 'violatedControlledSubstances', expl: 'violatedControlledSubstancesExplanation', watch: w.violatedControlledSubstances, label: 'האם הפרתם אי פעם, או השתתפתם בקשירת קשר להפר, חוק כלשהו הנוגע לחומרים מפוקחים?' },
                      { name: 'engagedInProstitution', expl: 'engagedInProstitutionExplanation', watch: w.engagedInProstitution, label: 'האם אתם מגיעים לארצות הברית כדי לעסוק בזנות או בפעילות בלתי חוקית למטרות רווח, או שעסקתם בזנות או בסרסרות ב-10 השנים האחרונות?' },
                      { name: 'moneyLaundering', expl: 'moneyLaunderingExplanation', watch: w.moneyLaundering, label: 'האם הייתם מעורבים אי פעם בהלבנת הון, או שאתם מבקשים לעסוק בכך?' },
                      { name: 'humanTrafficking', expl: 'humanTraffickingExplanation', watch: w.humanTrafficking, label: 'האם ביצעתם אי פעם, או קשרתם קשר לבצע, עבירת סחר בבני אדם בארצות הברית או מחוצה לה?' },
                      { name: 'aidedHumanTrafficking', expl: 'aidedHumanTraffickingExplanation', watch: w.aidedHumanTrafficking, label: 'האם סייעתם ביודעין, עודדתם, עזרתם או שיתפתם פעולה עם אדם שביצע, או שקשר קשר לבצע, עבירת סחר חמורה בבני אדם בארצות הברית או מחוצה לה?' },
                      { name: 'spouseOfTrafficker', expl: 'spouseOfTraffickerExplanation', watch: w.spouseOfTrafficker, label: 'האם אתם בני או בנות הזוג, או הבנים או הבנות, של אדם שביצע או קשר קשר לבצע עבירת סחר בבני אדם, והאם בחמש השנים האחרונות נהניתם ביודעין מפעילות הסחר?' },
                    ].map(q => (
                      <div key={q.name} className="bg-paper border border-line rounded-lg p-4 space-y-3">
                        <FormRadioGroup register={register} getFieldError={getFieldError} label={q.label} name={q.name} options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                        {q.watch === 'yes' && (
                          <FormInput register={register} getFieldError={getFieldError} label="הסבר" name={q.expl} type="textarea" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Part 3 */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-slate-700 text-base border-b pb-1">חלק 3 — ביטחון וזכויות אדם</h3>
                  <div className="space-y-4">
                    {[
                      { name: 'espionage', expl: 'espionageExplanation', watch: w.espionage, label: 'האם אתם מבקשים לעסוק בריגול, חבלה, הפרות של פיקוח על יצוא, או כל פעילות בלתי חוקית אחרת בעת שהותכם בארצות הברית?' },
                      { name: 'terroristActivities', expl: 'terroristActivitiesExplanation', watch: w.terroristActivities, label: 'האם אתם מבקשים לעסוק בפעילות טרור בעת שהותכם בארצות הברית, או שעסקתם אי פעם בפעילות טרור?' },
                      { name: 'supportedTerrorists', expl: 'supportedTerroristsExplanation', watch: w.supportedTerrorists, label: 'האם סיפקתם אי פעם, או שאתם מתכוונים לספק, סיוע כספי או תמיכה אחרת למחבלים או לארגוני טרור?' },
                      { name: 'terroristMember', expl: 'terroristMemberExplanation', watch: w.terroristMember, label: 'האם אתם חברים או נציגים של ארגון טרור?' },
                      { name: 'spouseOfTerrorist', expl: 'spouseOfTerroristExplanation', watch: w.spouseOfTerrorist, label: 'האם אתם בני או בנות הזוג, או הבנים או הבנות, של אדם שעסק בפעילות טרור, לרבות מתן סיוע כספי או תמיכה אחרת למחבלים או לארגוני טרור, בחמש השנים האחרונות?' },
                      { name: 'genocide', expl: 'genocideExplanation', watch: w.genocide, label: 'האם הוריתם, הסיתם, ביצעתם, סייעתם או השתתפתם בדרך אחרת ברצח עם?' },
                      { name: 'torture', expl: 'tortureExplanation', watch: w.torture, label: 'האם ביצעתם, הוריתם, הסיתם, סייעתם או השתתפתם בדרך אחרת בעינויים?' },
                      { name: 'extrajudicialKillings', expl: 'extrajudicialKillingsExplanation', watch: w.extrajudicialKillings, label: 'האם ביצעתם, הוריתם, הסיתם, סייעתם או השתתפתם בדרך אחרת בהריגות ללא משפט, הריגות פוליטיות, או מעשי אלימות אחרים?' },
                      { name: 'childSoldiers', expl: 'childSoldiersExplanation', watch: w.childSoldiers, label: 'האם עסקתם אי פעם בגיוס או בשימוש בילדים-חיילים?' },
                      { name: 'religiousFreedomViolations', expl: 'religiousFreedomViolationsExplanation', watch: w.religiousFreedomViolations, label: 'האם, בעת ששירתתם כעובדי מדינה, הייתם אחראים או ביצעתם באופן ישיר הפרות חמורות במיוחד של חופש הדת?' },
                      { name: 'populationControls', expl: 'populationControlsExplanation', watch: w.populationControls, label: 'האם הייתם מעורבים באופן ישיר בקביעה או באכיפה של פיקוח על אוכלוסין שכפה על אישה הפלה בניגוד לבחירתה, או עיקור של גבר או אישה בניגוד לרצונם?' },
                      { name: 'organTransplantation', expl: 'organTransplantationExplanation', watch: w.organTransplantation, label: 'האם הייתם מעורבים באופן ישיר בהשתלת איברים או רקמות אנושיות בכפייה?' },
                    ].map(q => (
                      <div key={q.name} className="bg-paper border border-line rounded-lg p-4 space-y-3">
                        <FormRadioGroup register={register} getFieldError={getFieldError} label={q.label} name={q.name} options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                        {q.watch === 'yes' && (
                          <FormInput register={register} getFieldError={getFieldError} label="הסבר" name={q.expl} type="textarea" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Part 4 */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-slate-700 text-base border-b pb-1">חלק 4 — הפרות הגירה</h3>
                  <div className="space-y-4">
                    {[
                      { name: 'immigrationFraud', expl: 'immigrationFraudExplanation', watch: w.immigrationFraud, label: 'האם ביקשתם אי פעם להשיג, או לסייע לאחרים להשיג, ויזה, כניסה לארצות הברית, או הטבת הגירה אחרת, באמצעות מרמה, מצג שווא מכוון, או אמצעים בלתי חוקיים אחרים?' },
                      { name: 'deportedFromCountry', expl: 'deportedFromCountryExplanation', watch: w.deportedFromCountry, label: 'האם הורחקתם או גורשתם אי פעם ממדינה כלשהי?' },
                    ].map(q => (
                      <div key={q.name} className="bg-paper border border-line rounded-lg p-4 space-y-3">
                        <FormRadioGroup register={register} getFieldError={getFieldError} label={q.label} name={q.name} options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                        {q.watch === 'yes' && (
                          <FormInput register={register} getFieldError={getFieldError} label="הסבר" name={q.expl} type="textarea" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Part 5 */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-slate-700 text-base border-b pb-1">חלק 5 — אחר</h3>
                  <div className="space-y-4">
                    {[
                      { name: 'withheldCustody', expl: 'withheldCustodyExplanation', watch: w.withheldCustody, label: 'האם מנעתם אי פעם משמורת על ילד אזרח ארצות הברית, מחוץ לארצות הברית, מאדם שקיבל משמורת חוקית מבית משפט אמריקאי?' },
                      { name: 'votedIllegally', expl: 'votedIllegallyExplanation', watch: w.votedIllegally, label: 'האם הצבעתם בארצות הברית בניגוד לחוק או לתקנה?' },
                      { name: 'renouncedCitizenship', expl: 'renouncedCitizenshipExplanation', watch: w.renouncedCitizenship, label: 'האם ויתרתם אי פעם על אזרחות ארצות הברית כדי להימנע מתשלום מסים?' },
                    ].map(q => (
                      <div key={q.name} className="bg-paper border border-line rounded-lg p-4 space-y-3">
                        <FormRadioGroup register={register} getFieldError={getFieldError} label={q.label} name={q.name} options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]} />
                        {q.watch === 'yes' && (
                          <FormInput register={register} getFieldError={getFieldError} label="הסבר" name={q.expl} type="textarea" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section id="section-social" className="space-y-4">
            <SectionCopyHeader
              title="רשתות חברתיות"
              sectionId="social"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />
            <p className="text-sm text-slate-600">
              בחרו את פלטפורמות המדיה החברתית בהן השתמשתם במהלך 5 השנים האחרונות והזינו את שם המשתמש שלכם. אל תמסרו סיסמאות.
            </p>
            <FormRadioGroup
              register={register}
              getFieldError={getFieldError}
              label="האם השתמשתם ברשתות חברתיות במהלך 5 השנים האחרונות?"
              name="hasSocialMedia"
              options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
            />
            {w.hasSocialMedia === 'yes' && (
              <div className="space-y-3">
              {socialMediaAccountFields.map((field, index) => (
                <div key={field.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end bg-paper border border-line rounded-lg p-3">
                  <div id={`field-socialMediaAccounts.${index}.platform`}>
                    <label className="block text-xs font-medium text-slate-600 mb-1">פלטפורמה</label>
                    <select
                      {...register(`socialMediaAccounts.${index}.platform`)}
                      className={`w-full rounded-xl p-2 border text-sm bg-white ${getFieldError(`socialMediaAccounts.${index}.platform`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                      dir="ltr"
                    >
                      <option value="">-- בחרו --</option>
                      {CEAC_SOCIAL_PLATFORMS.map((platform) => (
                        <option key={platform} value={platform}>{platform}</option>
                      ))}
                    </select>
                    {getFieldError(`socialMediaAccounts.${index}.platform`) && <span className="text-red-500 text-xs">שדה חובה</span>}
                  </div>
                  <div id={`field-socialMediaAccounts.${index}.identifier`}>
                    <label className="block text-xs font-medium text-slate-600 mb-1">שם משתמש</label>
                    <input
                      {...register(`socialMediaAccounts.${index}.identifier`)}
                      placeholder="@username"
                      dir="ltr"
                      className={`w-full rounded-xl p-2 border text-sm ${getFieldError(`socialMediaAccounts.${index}.identifier`) ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}
                    />
                    {getFieldError(`socialMediaAccounts.${index}.identifier`) && (
                      <span className="text-red-500 text-xs">{getFieldError(`socialMediaAccounts.${index}.identifier`)?.message || 'שדה חובה'}</span>
                    )}
                  </div>
                  {socialMediaAccountFields.length > 1 && (
                    <button type="button" onClick={() => removeSocialMediaAccount(index)} className="pb-1 text-sm text-red-500 hover:text-red-700 font-medium">הסר ✕</button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => appendSocialMediaAccount({ platform: '', identifier: '' })}
                className="inline-flex items-center gap-1.5 rounded-xl border border-brand bg-white px-3 py-2 text-sm font-semibold text-brand-dark hover:bg-brand-soft"
              >
                <span aria-hidden className="text-lg leading-none">+</span>
                הוסף פלטפורמה
              </button>
              </div>
            )}

            {/* Websites / Other Apps */}
            <div className="pt-2 border-t border-line">
              <FormRadioGroup
                register={register}
                getFieldError={getFieldError}
                label="האם ברצונכם לספק מידע על הנוכחות שלכם באתרים אחרים / אפליקציות (יצירה ושיתוף תוכן) ב-5 השנים האחרונות?"
                name="hasWebsiteContent"
                options={[{ label: 'לא', value: 'no' }, { label: 'כן', value: 'yes' }]}
              />
              {w.hasWebsiteContent === 'yes' && (
                <div className="mt-2 space-y-2 border-r-2 border-brand/20 pr-3">
                  {websiteContentFields.map((field, index) => (
                    <div key={field.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-center">
                      <input
                        {...register(`websiteContentList.${index}.platform`)}
                        placeholder="שם הפלטפורמה"
                        dir="ltr"
                        className="rounded-xl p-2 border border-slate-200 text-sm"
                      />
                      <input
                        {...register(`websiteContentList.${index}.identifier`)}
                        placeholder="שם משתמש / מזהה"
                        dir="ltr"
                        className="rounded-xl p-2 border border-slate-200 text-sm"
                      />
                      {websiteContentFields.length > 1 && (
                        <button type="button" onClick={() => removeWebsiteContent(index)} className="text-sm text-red-500 hover:text-red-700">הסר ✕</button>
                      )}
                    </div>
                  ))}
                  <button type="button" onClick={() => appendWebsiteContent({ platform: '', identifier: '' })} className="text-sm text-brand hover:text-brand-dark font-medium">+ הוסף פלטפורמה</button>
                </div>
              )}
            </div>
          </section>

          <section id="section-interview" className="space-y-4">
            <SectionCopyHeader
              title="מיקום ראיון"
              sectionId="interview"
              setValue={setValue}
              excludePathname={loadedBlobKeyRef.current}
              excludeFormId={formUUIDRef.current || storageFormId}
            />
            <FormRadioGroup register={register} getFieldError={getFieldError} label="היכן תרצו להתראיין?" name="interviewLocation" options={[
              { label: 'הירקון 71, תל אביב', value: 'tel_aviv' },
              { label: 'דוד פלוסר 14, ירושלים', value: 'jerusalem' },
            ]} />
          </section>


          {import.meta.env.VITE_EXTRA_DOCS === 'true' && (
          <section className="space-y-4">
            <h2 className="text-2xl font-bold border-b pb-2 text-ink">{guestMode ? 'מסמכים נוספים' : 'מסמכים נוספים (לא מתוכננים בטופס)'}</h2>
            <p className="text-sm text-slate-600">
              {guestMode
                ? 'אפשר להעלות כאן מסמכים שלא הופיעו בשאלות למעלה, למשל אישורים, מכתבים או צילומים נוספים.'
                : 'להעלאת מסמכים שלא מופיעים בשאלות למעלה (למשל אישורים, מכתבים, צילומים נוספים). הקבצים ייכללו בתרגום וב-PDF יחד עם שאר המסמכים.'}
            </p>
            <FormInput
              register={register}
              getFieldError={getFieldError}
              label="הערה קצרה על המסמכים האלה (אופציונלי)"
              name="extraDocumentsNote"
              type="textarea"
              placeholder="למשל: אישור עבודה, מכתב ממעסיק…"
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <DocumentFileSlot
                label="מסמך נוסף 1"
                name="extraDocumentScan1"
                register={register}
                setValue={setValue}
                getFieldError={getFieldError}
                watchedValue={extraDocumentScan1Watch}
                accept="image/*,application/pdf"
                onFilePicked={(f) => pickUploadedDocument('extraDocumentScan1', f)}
                onFileRemoved={() => { void removeUploadedDocument('extraDocumentScan1') }}
              />
              <DocumentFileSlot
                label="מסמך נוסף 2"
                name="extraDocumentScan2"
                register={register}
                setValue={setValue}
                getFieldError={getFieldError}
                watchedValue={extraDocumentScan2Watch}
                accept="image/*,application/pdf"
                onFilePicked={(f) => pickUploadedDocument('extraDocumentScan2', f)}
                onFileRemoved={() => { void removeUploadedDocument('extraDocumentScan2') }}
              />
              <DocumentFileSlot
                label="מסמך נוסף 3"
                name="extraDocumentScan3"
                register={register}
                setValue={setValue}
                getFieldError={getFieldError}
                watchedValue={extraDocumentScan3Watch}
                accept="image/*,application/pdf"
                onFilePicked={(f) => pickUploadedDocument('extraDocumentScan3', f)}
                onFileRemoved={() => { void removeUploadedDocument('extraDocumentScan3') }}
              />
            </div>
          </section>
          )}

          <section className="space-y-3">
            {!guestMode && <button
              type="button"
              disabled={!!linkedToParent || asyncFlow.phase === 'working' || translateUi.loading}
              title={linkedToParent ? 'טופס שמקושר לאחר לא יכול לקשר טופס חדש' : 'פתח טופס חדש שמקושר לטופס הזה'}
              onClick={() => onAddLinkedForm?.(formUUID, `${w.firstName || ''} ${w.lastName || ''}`.trim())}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50 px-4 py-8 text-base font-semibold text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-xl font-bold leading-none text-white" aria-hidden>+</span>
              קשר טופס חדש
            </button>}
          </section>

          {!guestMode && submittedPdfs.length > 0 && (
            <section id="section-ds160-pdfs" className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/60 p-4">
              <h2 className="text-xl font-bold text-ink">קבצי DS-160 שהוגשו</h2>
              <p className="text-sm text-slate-600">
                דף האישור והטופס המלא שנשמרו ל-S3 אחרי מילוי CEAC. אפשר להוריד אותם מכאן.
              </p>
              {submittedPdfMonday.status === 'uploading' ? (
                <p className="text-sm text-slate-500">מעלה את הקבצים…</p>
              ) : null}
              {submittedPdfMonday.status === 'uploaded' ? (
                <p className="text-sm text-green-700">הקבצים הועלו.</p>
              ) : null}
              {submittedPdfMonday.status === 'not_found' ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-red-600">
                  <span>לא נמצא הכרטיס — הקבצים לא הועלו.</span>
                  <button
                    type="button"
                    className="rounded-xl border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-white"
                    onClick={() => {
                      mondayPdfAttemptRef.current = ''
                      setMondayPdfRetry((n) => n + 1)
                    }}
                  >
                    נסה שוב
                  </button>
                </div>
              ) : null}
              {submittedPdfMonday.status === 'error' ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-red-600">
                  <span>{submittedPdfMonday.message || 'ההעלאה נכשלה'}</span>
                  <button
                    type="button"
                    className="rounded-xl border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-white"
                    onClick={() => {
                      mondayPdfAttemptRef.current = ''
                      setMondayPdfRetry((n) => n + 1)
                    }}
                  >
                    נסה שוב
                  </button>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {submittedPdfs.map((doc) => {
                  const copy = SUBMITTED_PDF_COPY[doc.field] || { title: doc.fileName, hint: '' }
                  const busy = downloadingPdfField === doc.field
                  const updated = formatFileUpdated(doc.lastModified)
                  return (
                    <div key={doc.field} className="inline-flex flex-col items-end gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDownloadSubmittedPdf(doc)}
                        className="inline-flex items-center gap-2 rounded-xl border border-teal-700 bg-white px-3 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                      >
                        {busy ? 'מוריד…' : `הורד ${copy.title}`}
                        {copy.hint ? <span className="text-xs font-normal text-slate-500" dir="ltr">{copy.hint}</span> : null}
                      </button>
                      {updated ? (
                        <span className="px-1 text-xs text-slate-500">
                          עודכן <span dir="ltr">{updated}</span>
                        </span>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          <div className="pt-6 border-t flex flex-col items-end gap-2">
            {translateUi.phase && !translateUi.open && (
              <TranslateJobPanel
                phase={translateUi.phase}
                issues={translateUi.issues}
                warnings={translateUi.warnings}
                detail={translateUi.detail || translateUi.error}
                pdfUrl={translateUi.pdfUrl}
                pdfStatus={translateUi.pdfStatus}
                mondayUpload={translateUi.mondayUpload}
                mondayUploadError={translateUi.mondayUploadError}
                busy={translateUi.loading}
                onRetry={isStageRetryable(flowStages, 'translation') ? () => { void handleTranslateToEnglish({ withSave: true, force: true }) } : undefined}
                onJumpToField={jumpToTranslateIssue}
                onRetryMonday={isStageRetryable(flowStages, 'monday') ? () => { void retryTranslationMonday() } : undefined}
                onOpenReview={translateUi.phase === 'valid' ? openTranslationReview : undefined}
              />
            )}
            {errorsRevealed && translationErrors.size > 0 && (
              <div
                className="w-full rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 text-right"
                dir="rtl"
                role="alert"
              >
                {(() => {
                  const overlongCount = [...translationErrors].filter((path) => fieldAtPathTooLong(allFormValues, path)).length
                  const revealedItems = [...translationErrors]
                    .filter((path) => !fieldAtPathTooLong(allFormValues, path))
                    .map((field) => missingFieldItems.find((item) => item.field === field) || {
                      field,
                      section: 'שדות נוספים',
                      label: 'שדה שחסר למלא',
                    })
                  return (
                    <>
                      {revealedItems.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={toggleMissingFields}
                            aria-expanded={missingViewOpen}
                            className="font-semibold underline decoration-red-300 underline-offset-2"
                          >
                            {missingFieldsButtonLabel(missingViewOpen)}
                          </button>
                          <p className="mt-1">יש למלא את השדות המסומנים באדום לפני השליחה.</p>
                          <div className="mt-2">
                            <MissingFieldsList
                              id="missing-fields-summary"
                              fields={revealedItems}
                              activeField={missingFocusField}
                              onJump={showMissingField}
                            />
                          </div>
                        </>
                      )}
                      {overlongCount > 0 && (
                        <span className="mt-2 block">
                          יש לקצר שדות שחורגים ממגבלת התווים של טופס DS-160. הם מסומנים באדום ולא ימשיכו לתרגום.
                        </span>
                      )}
                    </>
                  )
                })()}
              </div>
            )}
            {asyncFlow.phase === 'working' && (
              <p className="text-sm text-brand">שומר…</p>
            )}
            {asyncFlow.phase === 'idle' && asyncFlow.message && (
              <p className="text-sm text-green-700 max-w-xl text-right">{asyncFlow.message}</p>
            )}
          </div>
        </form>
      </div>
      <nav
        ref={sectionNavRef}
        style={{
          top: formBarHeight + 12,
          maxHeight: `calc(100dvh - 3rem - ${formBarHeight}px - 1.75rem)`,
        }}
        className="sticky z-30 mt-4 hidden w-full flex-col self-start overflow-hidden rounded-2xl border border-line bg-white shadow-sm lg:flex"
        dir="rtl"
        aria-label="ניווט סקשנים"
      >
        <div className="bg-ink px-3 py-2.5 text-white">
          <p className="text-xs font-semibold tracking-wide">ניווט בשאלון</p>
        </div>
        <div data-section-nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
          {sectionNav.map((section) => {
            const status = sectionStatusById[section.id]
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => scrollToFormSection(section.id)}
                aria-label={`${section.label}, ${SECTION_STATUS_TEXT[status] || ''}`}
                className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 py-2 text-right text-xs font-medium ${
                  section.id === activeSectionId
                    ? 'bg-brand-soft text-brand-dark'
                    : 'text-slate-700 hover:bg-brand-soft hover:text-brand-dark'
                }`}
                aria-current={section.id === activeSectionId ? 'true' : undefined}
              >
                <span className="min-w-0 truncate">{section.label}</span>
                <SectionStatusMark status={status} />
              </button>
            )
          })}
        </div>
      </nav>
      </div>

      {previousSubmissionsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="הגשות קודמות"
          onClick={() => setPreviousSubmissionsOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setPreviousSubmissionsOpen(false)
          }}
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto" onClick={(event) => event.stopPropagation()}>
            <div className="mb-2 flex justify-start">
              <button
                type="button"
                className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-paper"
                onClick={() => setPreviousSubmissionsOpen(false)}
              >
                סגירה
              </button>
            </div>
            <ReturningClientCard
              submissions={submissions}
              downloadingField={downloadingPdfField}
              onDownload={(doc) => { void handleDownloadSubmittedPdf(doc) }}
            />
          </div>
        </div>
      )}

      {leavePromptOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl bg-white p-6 shadow-2xl" dir="rtl">
            <h2 className="text-lg font-semibold text-ink">עדיין לא נשלח לביצוע</h2>
            <p className="text-sm leading-6 text-slate-600">השינויים נשמרו, אבל עדיין לא נשלחו לביצוע. להמשיך בלי לשלוח?</p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="rounded-xl bg-brand px-4 py-2.5 font-semibold text-white hover:bg-brand-dark"
                onClick={() => { void submitAndLeave() }}
              >
                שלח לביצוע
              </button>
              <button
                type="button"
                className="rounded-xl border border-line px-4 py-2.5 font-semibold text-slate-700 hover:bg-paper"
                onClick={() => finishLeave(true)}
              >
                המשך בלי לשלוח
              </button>
            </div>
          </div>
        </div>
      )}

      {showExitConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-6 shadow-2xl" dir="rtl">
            <h2 className="text-lg font-semibold text-ink">שינויים שלא נשמרו</h2>
            <p className="text-sm text-slate-600">יש שינויים שלא נשמרו בטופס. האם ברצונכם לשמור לפני היציאה?</p>
            <div className="flex flex-col gap-2">
              <button
                disabled={exitSaving}
                className="rounded-xl bg-brand px-4 py-2.5 font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                onClick={async () => {
                  setExitSaveError('')
                  setExitSaving(true)
                  const ok = await onSaveDraft()
                  setExitSaving(false)
                  if (ok) {
                    setShowExitConfirm(false)
                    onExitToHome()
                  } else {
                    const values = getValues()
                    if (!String(values.firstName || '').trim() || !String(values.lastName || '').trim()) {
                      setExitSaveError('יש למלא שם פרטי ושם משפחה בעברית כדי לשמור.')
                    } else {
                      setExitSaveError('השמירה נכשלה. נסה שוב או צא ללא שמירה.')
                    }
                  }
                }}
              >
                {exitSaving ? 'שומר…' : 'שמור וצא לרשימה'}
              </button>
              <button
                disabled={exitSaving}
                className="rounded-xl border border-line px-4 py-2.5 font-semibold text-slate-700 hover:bg-paper disabled:opacity-50"
                onClick={() => {
                  setShowExitConfirm(false)
                  setExitSaveError('')
                  onExitToHome()
                }}
              >
                צא ללא שמירה
              </button>
              <button
                disabled={exitSaving}
                className="px-4 py-2 text-sm text-slate-500 hover:text-slate-600 transition disabled:opacity-50"
                onClick={() => { setShowExitConfirm(false); setExitSaveError('') }}
              >
                ביטול — המשך עריכה
              </button>
            </div>
          </div>
        </div>
      )}

      {translateUi.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="translate-title"
        >
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" dir="rtl">
            <div className="space-y-3 border-b border-line px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-brand">{stageProgressLabel('translation', flowStages)}</p>
                  <h2 id="translate-title" className="text-lg font-semibold text-ink">
                    בדיקת התרגום
                  </h2>
                  <p className="text-xs text-slate-500">התשובות בעברית, מתורגמות לאנגלית</p>
                  {grokFillNote ? (
                    <p className={`mt-1 text-xs ${grokFillFailed ? 'text-red-700' : 'text-emerald-700'}`}>{grokFillNote}</p>
                  ) : null}
                </div>
                {translateUi.phase !== 'running' && (
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      className="rounded-lg border border-line px-3 py-1.5 text-sm text-slate-700 hover:bg-paper"
                      onClick={() => {
                        translateDismissedRef.current = true
                        resetMondayUi()
                        setGrokFillNote('')
                        setGrokFillFailed(false)
                        setTranslateUi((state) => ({ ...state, open: false }))
                      }}
                    >
                      חזרה לעריכה
                    </button>
                    {!translationReviewBlocksProgress(translateUi) && (
                      <button
                        type="button"
                        disabled={grokFillBusy || !String(translateUi.text || '').trim() || reviewMissingFields.length > 0}
                        className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
                        onClick={() => { void handlePreviewSubmit() }}
                      >
                        {grokFillBusy ? 'שולח…' : 'המשך למילוי הרשמי'}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <FlowPipeline record={flowRecord} hasTranslation focus="translation-review" config={flowStages} staff={!guestMode} />
              {reviewMissingFields.length > 0 && (
                <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-3 text-right text-sm text-red-800">
                  <p className="font-semibold">אי אפשר לשלוח למילוי DS-160 עד שיושלמו השדות החסרים:</p>
                  <ul className="mt-2 list-disc space-y-1 pr-5">
                    {reviewMissingFields.map((field, index) => (
                      <li key={`${field}-${index}`}>{field}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            {(translateUi.phase === 'running' || translateUi.phase === 'invalid' || translateUi.phase === 'error' || translateUi.phase === 'timeout') ? (
              <TranslateJobPanel
                phase={translateUi.phase}
                issues={translateUi.issues}
                warnings={translateUi.warnings}
                detail={translateUi.detail || translateUi.error}
                pdfUrl={translateUi.pdfUrl}
                pdfStatus={translateUi.pdfStatus}
                mondayUpload=""
                mondayUploadError=""
                busy={translateUi.loading}
                onRetry={isStageRetryable(flowStages, 'translation') ? () => { void handleTranslateToEnglish({ withSave: true, force: true }) } : undefined}
                onJumpToField={jumpToTranslateIssue}
                onRetryMonday={isStageRetryable(flowStages, 'monday') ? () => { void retryTranslationMonday() } : undefined}
                hideActions
              />
            ) : (
              <>
                {translateUi.phase === 'valid' && (
                  <TranslateJobPanel
                    phase="valid"
                    issues={translateUi.issues}
                    warnings={translateUi.warnings}
                    detail=""
                    pdfUrl={translateUi.pdfUrl}
                    mondayUpload=""
                    mondayUploadError=""
                    busy={translateUi.loading}
                    onRetry={isStageRetryable(flowStages, 'translation') ? () => { void handleTranslateToEnglish({ withSave: true, force: true }) } : undefined}
                    onJumpToField={jumpToTranslateIssue}
                    onRetryMonday={isStageRetryable(flowStages, 'monday') ? () => { void retryTranslationMonday() } : undefined}
                    hideActions
                  />
                )}
                {translateUi.attachmentLabels?.length > 0 && (
                  <p className="border-b px-4 pb-2 pt-3 text-right text-xs text-slate-600" dir="rtl">
                    מסמכים שנותחו: <span dir="ltr">{translateUi.attachmentLabels.join(', ')}</span>
                  </p>
                )}
                <div id="translation-review-text" className="p-4 overflow-y-auto text-sm text-ink font-sans text-left" dir="ltr">
                  {renderTranslatedText(translateUi.text)}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <SubmitActionBar
        mode={returnMode === 'choose' ? 'choose' : returnMode}
        saveLabel={guestMode ? 'שמירה' : 'שמור טיוטה'}
        saveDisabled={saveDisabled}
        onSave={() => { void onSaveDraft() }}
        primaryLabel={submitLabel}
        primaryDisabled={submitBusy || warningsBlockSubmit || unverifiedDocuments > 0 || (guestMode && !guestCanSubmit)}
        onPrimary={() => { if (guestMode) void submitGuestForm(); else void handleSubmitForAutofill() }}
        readiness={readiness}
        chooseHint="כדי להתחיל סבב חדש, בחרו «הגשה חדשה» ליד שמירת הטיוטה."
        missingFields={missingFieldItems}
        missingOpen={missingViewOpen}
        missingFocus={missingFocusField}
        onIndicatorClick={onMissingIndicatorClick}
        onMissingClose={closeMissingFields}
        onMissingJump={showMissingField}
      />
    </div>
    </ChangedFieldsContext.Provider>
    </GuestModeContext.Provider>
  )
}
