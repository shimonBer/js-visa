/**
 * Display-only map from the stored fill status onto the stages
 * applicants and agents actually move through. It does not write status.
 *
 * Which stages are on, and in what order, comes from the flow config.
 * I-94 stays unnumbered: it runs beside the questionnaire.
 */
import { FILL_STATUS_META, normalizeFillStatus, resolveShownFillStatus } from '../../lib/applicantFillStatus.js'
import {
  DEFAULT_FLOW_STAGES,
  getOrderedStages,
  getStageMode,
  isStageEnabled,
  isStageRetryable,
} from '../../lib/flowConfig.js'

const STAGE_COPY = {
  filling: {
    label: 'מילוי',
    title: 'מילוי השאלון',
    description: 'המבקש או הסוכן ממלאים את השאלון בעברית.',
  },
  i94: {
    label: 'בדיקת I-94',
    title: 'בדיקת I-94',
    description: 'רצה ברקע בזמן מילוי השאלון, בלי לחכות לה לפני שממשיכים.',
    background: true,
  },
  translation: {
    label: 'תרגום',
    title: 'תרגום לאנגלית',
    description: 'התשובות מתורגמות מעברית לאנגלית ונבדקות לפני השליחה.',
  },
  'ds-160': {
    label: 'מילוי רשמי',
    title: 'מילוי באתר הרשמי',
    description: 'הטופס DS-160 ממולא ומוגש באתר CEAC.',
  },
  monday: {
    label: 'Monday',
    title: 'שליחה',
    description: 'התוצאה נשמרת בכרטיס.',
  },
  signup: {
    label: 'הרשמה לשגרירות',
    title: 'הרשמה לשגרירות',
    description: 'פתיחת חשבון באתר הוויזה ומילוי פרטי המבקש.',
  },
  payment: {
    label: 'תשלום אגרה',
    title: 'תשלום אגרת הוויזה',
    description: 'תשלום אגרת ה-MRV אחרי אישור ידני של התשלום הספציפי.',
  },
}

function resolveConfig(config) {
  return getOrderedStages(config || DEFAULT_FLOW_STAGES)
}

function presentStage(id, config) {
  const copy = STAGE_COPY[id]
  return {
    id,
    label: copy.label,
    title: copy.title,
    description: copy.description,
    background: copy.background === true,
    disabled: !isStageEnabled(config, id),
    mode: getStageMode(config, id),
    retryable: isStageRetryable(config, id),
  }
}

export const FLOW_STAGE_DEFS = resolveConfig(DEFAULT_FLOW_STAGES).map((stage) => presentStage(stage.id, DEFAULT_FLOW_STAGES))

/** Stages shown in the pipeline. A switched-off stage stays out. */
export function visibleFlowStageDefs(config = DEFAULT_FLOW_STAGES) {
  const ordered = resolveConfig(config)
  return ordered.filter((stage) => isStageEnabled(ordered, stage.id)).map((stage) => presentStage(stage.id, ordered))
}

/** Stages the person moves through. The background I-94 check is not one of them. */
export function numberedFlowStageDefs(config = DEFAULT_FLOW_STAGES) {
  return visibleFlowStageDefs(config).filter((stage) => !stage.background)
}

const ACTIVE_COUNT_PHRASE = {
  1: 'שלב פעיל אחד',
  2: 'שני שלבים פעילים',
  3: 'שלושה שלבים פעילים',
  4: 'ארבעה שלבים פעילים',
  5: 'חמישה שלבים פעילים',
  6: 'שישה שלבים פעילים',
  7: 'שבעה שלבים פעילים',
}

export function activeStageCountPhrase(config = DEFAULT_FLOW_STAGES) {
  const count = numberedFlowStageDefs(config).length
  return ACTIVE_COUNT_PHRASE[count] || `${count} שלבים פעילים`
}

/** 1-based index among numbered stages, or null for a background/hidden stage. */
export function numberedStageIndex(stageId, config = DEFAULT_FLOW_STAGES) {
  const index = numberedFlowStageDefs(config).findIndex((stage) => stage.id === stageId)
  return index < 0 ? null : index + 1
}

export function stageProgressLabel(stageId, config = DEFAULT_FLOW_STAGES) {
  const index = numberedStageIndex(stageId, config)
  const total = numberedFlowStageDefs(config).length
  if (!index || !total) return ''
  return `שלב ${index} מתוך ${total}`
}

const LIVE_FILL = new Set([
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
])

/**
 * The stage that is running right now. A questionnaire that is only
 * waiting to be translated is not live. A translation job that has
 * started is.
 * @param {object} [record]
 * @returns {string[]}
 */
export function liveStageIds(record = {}, activeStage = '') {
  const ids = []
  if (LIVE_FILL.has(resolveShownFillStatus(record))) ids.push('ds-160')
  if (LIVE_FILL.has(normalizeFillStatus(record?.i94Status))) ids.push('i94')
  if (LIVE_FILL.has(normalizeFillStatus(record?.signupStatus))) ids.push('signup')
  if (LIVE_FILL.has(normalizeFillStatus(record?.paymentStatus))) ids.push('payment')
  if (record?.translationRunning === true) ids.push('translation')
  if (activeStage && !ids.includes(activeStage)) ids.push(activeStage)
  return ids
}

export function livePipelineStage(record = {}) {
  const ids = liveStageIds(record)
  if (ids.includes('ds-160')) return 'ds-160'
  if (ids.includes('signup')) return 'signup'
  if (ids.includes('payment')) return 'payment'
  if (ids.includes('i94')) return 'i94'
  if (ids.includes('translation')) return 'translation'
  return null
}

function missingCountOf(record) {
  if (record == null || record.missingCount == null || record.missingCount === '') return null
  const count = Number(record.missingCount)
  return Number.isFinite(count) ? count : null
}

/** The result was pushed to a Monday card. A linked card after CEAC counts; a card found earlier does not. */
function mondayWasSent(record, status) {
  if (status === 'sent_to_monday') return true
  if (status !== 'finished_success') return false
  const itemId = String(record?.mondayItemId || '').trim()
  const sentAt = String(record?.mondaySentAt || '').trim()
  const pdfKeys = String(record?.mondayDs160PdfKeys || '').trim()
  return Boolean(itemId || sentAt || pdfKeys)
}

const CREDENTIAL_DETAIL = /password|passwd|pwd|סיסמ|security\s*answers?|security\s*questions?|תשוב(?:ה|ות)\s*אבטח/i
const EXISTING_USER_SIGNUP = /personal details match a profile that already exists|already exists|already registered|המשתמש כבר קיים/i
export const EXISTING_USER_SIGNUP_LABEL = 'המשתמש כבר קיים'

/** True when embassy registration stopped because the applicant already has a profile. */
export function isExistingUserSignup(record = {}) {
  if (normalizeFillStatus(record?.signupStatus) !== 'finished_failure') return false
  return EXISTING_USER_SIGNUP.test(String(record?.signupDetail || ''))
}

/** Failure text staff may read. Credential dumps stay out of the portal. */
export function publicSignupDetail(detail) {
  const text = String(detail || '').trim().slice(0, 300)
  if (!text || CREDENTIAL_DETAIL.test(text)) return ''
  return text
}

/**
 * Visible embassy-registration failure. Empty unless the stage is still
 * finished_failure and a safe detail was stored.
 */
export function signupFailureNote(record = {}) {
  if (normalizeFillStatus(record?.signupStatus) !== 'finished_failure') return ''
  if (isExistingUserSignup(record)) return ''
  const detail = publicSignupDetail(record?.signupDetail)
  return detail ? `הרשמה לשגרירות נכשלה: ${detail}` : ''
}

function pipelineFailures(record) {
  const notes = []
  if (normalizeFillStatus(record?.i94Status) === 'finished_failure') {
    const detail = String(record?.i94Detail || '').trim()
    notes.push(detail ? `I-94 נכשל: ${detail}` : 'בדיקת I-94 נכשלה')
  }
  if (record?.translationFailed) {
    const detail = String(record?.translationDetail || '').trim()
    notes.push(detail ? `התרגום נכשל: ${detail}` : 'התרגום נכשל')
  }
  if (record?.mondayFailed) {
    const detail = String(record?.mondayDetail || '').trim()
    notes.push(detail ? `Monday נכשל: ${detail}` : 'השליחה ל-Monday נכשלה')
  }
  if (normalizeFillStatus(record?.signupStatus) === 'finished_failure' && !isExistingUserSignup(record)) {
    notes.push(signupFailureNote(record) || 'הרשמה לשגרירות נכשלה')
  }
  if (normalizeFillStatus(record?.paymentStatus) === 'finished_failure') {
    const detail = String(record?.paymentDetail || '').trim()
    notes.push(detail ? `תשלום האגרה נכשל: ${detail}` : 'תשלום האגרה נכשל')
  }
  return notes
}

/** Embassy registration follows signupStatus. Settled and fresh DS-160 rounds still map signup from that status. */
function applySignupState(stage, record) {
  if (stage.id !== 'signup') return stage
  const signupStatus = normalizeFillStatus(record?.signupStatus)
  if (signupStatus === 'finished_failure') {
    const failureDetail = publicSignupDetail(record?.signupDetail)
    if (isExistingUserSignup(record)) {
      return {
        ...stage,
        state: 'existing',
        failureDetail: failureDetail || EXISTING_USER_SIGNUP_LABEL,
        failureNote: EXISTING_USER_SIGNUP_LABEL,
      }
    }
    const failureNote = signupFailureNote(record)
    return failureDetail
      ? { ...stage, state: 'failed', failureDetail, failureNote }
      : { ...stage, state: 'failed' }
  }
  if (LIVE_FILL.has(signupStatus)) return { ...stage, state: 'current' }
  if (!stage.disabled && (signupStatus === 'finished_success' || signupStatus === 'sent_to_monday')) {
    return { ...stage, state: 'done' }
  }
  return stage
}

/** Fee payment follows paymentStatus. It does not start from a finished sign-up. */
function applyPaymentState(stage, record) {
  if (stage.id !== 'payment') return stage
  const paymentStatus = normalizeFillStatus(record?.paymentStatus)
  if (paymentStatus === 'finished_failure') return { ...stage, state: 'failed' }
  if (LIVE_FILL.has(paymentStatus)) return { ...stage, state: 'current' }
  if (!stage.disabled && (paymentStatus === 'finished_success' || paymentStatus === 'sent_to_monday')) {
    return { ...stage, state: 'done' }
  }
  return stage
}

function applyLaterStageState(stage, record) {
  return applyPaymentState(applySignupState(stage, record), record)
}

function applyStageFailures(stages, record) {
  return stages.map((stage) => {
    if (stage.id === 'translation' && record?.translationRunning === true && stage.state !== 'disabled') {
      return { ...stage, state: 'current' }
    }
    if (stage.id === 'translation' && record?.translationFailed && stage.state !== 'done' && stage.state !== 'disabled') {
      return { ...stage, state: 'failed' }
    }
    if (stage.id === 'monday' && record?.mondayFailed && stage.state !== 'disabled') {
      return { ...stage, state: 'failed' }
    }
    return applyOfficialFillFailure(applyLaterStageState(stage, record), record)
  })
}

/** The DS-160 agent's failure sits on the official-fill stage, the same way a signup failure sits on registration. */
function applyOfficialFillFailure(stage, record) {
  if (stage.id !== 'ds-160' || stage.state !== 'failed') return stage
  const failureDetail = String(record?.fillDetail || '').trim().slice(0, 300)
  if (!failureDetail) return stage
  return { ...stage, failureDetail, failureNote: failureDetail }
}

function i94StageState(record) {
  const status = normalizeFillStatus(record?.i94Status)
  if (status === 'finished_success' || status === 'sent_to_monday') return 'done'
  if (status === 'finished_failure') return 'failed'
  if (LIVE_FILL.has(status)) return 'current'
  return 'upcoming'
}

function blankMain() {
  return { filling: 'upcoming', translation: 'upcoming', 'ds-160': 'upcoming', monday: 'upcoming' }
}

/**
 * @param {object} record
 * @param {{ hasTranslation?: boolean, focus?: string }} options
 */
function logicalMain(record, options) {
  const status = resolveShownFillStatus(record)
  const hasTranslation = options.hasTranslation === true
  const complete = record?.isComplete === true
  const missingCount = missingCountOf(record)
  const failureNote = status === 'finished_failure' ? String(record?.fillDetail || '').trim() : ''
  const activeLabel = FILL_STATUS_META[status]?.label || ''
  const ds160Done = status === 'finished_success' || status === 'sent_to_monday'
  const mondayDone = mondayWasSent(record, status)
  const ds160Active = LIVE_FILL.has(status)
  const ds160Failed = status === 'finished_failure'

  if (options.focus === 'guest') {
    const waiting = (missingCount ?? 0) > 0
    return {
      states: { ...blankMain(), filling: waiting ? 'current' : 'done' },
      extra: {
        status,
        currentId: waiting ? 'filling' : null,
        failed: false,
        summary: waiting ? `נשארו ${missingCount} שדות` : 'הפרטים שביקשנו נשמרו',
        nowTitle: 'מילוי השאלון',
        nowDetail: waiting
          ? 'מלאו את השדות למטה. אצלכם מופיע רק החלק שנשאר להשלים.'
          : 'אפשר לעדכן את הפרטים ולשלוח שוב.',
        nextText: 'התרגום והמילוי הרשמי מטופלים אחר כך על ידי הסוכנות.',
      },
    }
  }

  if (record?.pipeline === 'fresh') {
    return {
      states: { ...blankMain(), filling: 'current' },
      extra: {
        status: 'draft',
        currentId: 'filling',
        failed: false,
        summary: 'מילוי השאלון',
        nowTitle: 'מילוי השאלון',
        nowDetail: 'השלימו את פרטי המבקש.',
        nextText: 'השלב הבא: תרגום התשובות מעברית לאנגלית.',
      },
    }
  }

  if (record?.pipeline === 'settled') {
    return {
      states: { filling: 'done', translation: 'done', 'ds-160': 'done', monday: 'done' },
      extra: {
        status,
        currentId: null,
        failed: false,
        summary: 'הוגש',
        nowTitle: 'הטופס הוגש',
        nowDetail: 'הטופס הרשמי הוגש.',
        nextText: 'אין שלב פתוח.',
      },
    }
  }

  if (options.focus === 'translation-review') {
    return {
      states: { ...blankMain(), filling: 'done', translation: 'current' },
      extra: {
        status,
        currentId: 'translation',
        failed: false,
        summary: 'בדיקת תרגום',
        nowTitle: 'תרגום לאנגלית',
        nowDetail: 'בדקו את התרגום לפני שהוא נשלח למילוי הרשמי.',
        nextText: 'אחרי האישור הבקשה עוברת למילוי ולהגשה באתר CEAC.',
      },
    }
  }

  if (mondayDone) {
    return {
      states: { filling: 'done', translation: 'done', 'ds-160': 'done', monday: 'done' },
      extra: {
        status,
        currentId: null,
        failed: false,
        summary: 'נשלח',
        nowTitle: 'הכל הושלם',
        nowDetail: 'התוצאה נשלחה.',
        nextText: 'אין שלב פתוח.',
      },
    }
  }

  if (ds160Done) {
    return {
      states: { filling: 'done', translation: 'done', 'ds-160': 'done', monday: 'upcoming' },
      extra: {
        status,
        currentId: null,
        failed: false,
        summary: 'הוגש',
        nowTitle: 'הטופס הוגש',
        nowDetail: 'הטופס הרשמי הוגש.',
        nextText: '',
      },
    }
  }

  if (ds160Failed) {
    return {
      states: { filling: 'done', translation: 'done', 'ds-160': 'failed', monday: 'upcoming' },
      extra: {
        status,
        currentId: 'ds-160',
        failed: true,
        summary: failureNote ? `נכשל · ${failureNote}` : 'המילוי הרשמי נכשל',
        nowTitle: 'מילוי באתר הרשמי',
        nowDetail: failureNote || 'המילוי הרשמי נכשל לפני ההגשה.',
        nextText: 'אפשר להריץ את המילוי הרשמי שוב מאותו תרגום.',
      },
    }
  }

  if (ds160Active) {
    return {
      states: { filling: 'done', translation: 'done', 'ds-160': 'current', monday: 'upcoming' },
      extra: {
        status,
        currentId: 'ds-160',
        failed: false,
        summary: activeLabel || 'מילוי רשמי בתהליך',
        nowTitle: 'מילוי באתר הרשמי',
        nowDetail: activeLabel,
        nextText: 'כשההגשה מסתיימת, השלב האחרון רץ לבד.',
      },
    }
  }

  if (hasTranslation) {
    return {
      states: { filling: 'done', translation: 'done', 'ds-160': 'current', monday: 'upcoming' },
      extra: {
        status,
        currentId: 'ds-160',
        failed: false,
        summary: 'התרגום מוכן לשליחה',
        nowTitle: 'מילוי באתר הרשמי',
        nowDetail: 'התרגום מוכן. נשאר לאשר אותו ולשלוח למילוי באתר CEAC.',
        nextText: 'אחרי האישור מתחיל המילוי הרשמי.',
      },
    }
  }

  if (complete) {
    return {
      states: { filling: 'done', translation: 'current', 'ds-160': 'upcoming', monday: 'upcoming' },
      extra: {
        status,
        currentId: 'translation',
        failed: false,
        summary: 'מוכן לתרגום',
        nowTitle: 'תרגום לאנגלית',
        nowDetail: 'השאלון מלא. השליחה מתרגמת את התשובות ובודקת אותן.',
        nextText: 'השלב הבא: מילוי והגשה באתר הרשמי.',
      },
    }
  }

  const missingText = missingCount > 0 ? `חסרים ${missingCount} שדות` : ''
  return {
    states: { ...blankMain(), filling: 'current' },
    extra: {
      status,
      currentId: 'filling',
      failed: false,
      summary: missingText ? `מילוי השאלון · ${missingText}` : 'מילוי השאלון',
      nowTitle: 'מילוי השאלון',
      nowDetail: missingText ? `${missingText} חובה.` : 'השלימו את פרטי המבקש.',
      nextText: 'השלב הבא: תרגום התשובות מעברית לאנגלית.',
    },
  }
}

function assemble(record, plan, config) {
  const ordered = resolveConfig(config)
  const stages = ordered.map((item) => {
    const stage = presentStage(item.id, ordered)
    if (!isStageEnabled(ordered, item.id)) return { ...stage, state: 'disabled' }
    if (item.id === 'i94') return { ...stage, state: i94StageState(record) }
    if (item.id === 'signup') {
      const started = Boolean(normalizeFillStatus(record?.signupStatus))
      if (plan.states['ds-160'] === 'done' && !started) return { ...stage, state: 'current' }
      return { ...stage, state: 'upcoming' }
    }
    if (item.id === 'payment') {
      const started = Boolean(normalizeFillStatus(record?.paymentStatus))
      const signupOn = isStageEnabled(ordered, 'signup')
      const signupDone = !signupOn
        || ['finished_success', 'sent_to_monday'].includes(normalizeFillStatus(record?.signupStatus))
      if (plan.states['ds-160'] === 'done' && signupDone && !started) return { ...stage, state: 'current' }
      return { ...stage, state: 'upcoming' }
    }
    return { ...stage, state: plan.states[item.id] || 'upcoming' }
  })
  const shown = record?.pipeline === 'fresh' || record?.pipeline === 'settled'
    ? stages.map((stage) => applyLaterStageState(stage, record))
    : applyStageFailures(stages, record)
  return {
    stages: shown,
    ...plan.extra,
    failures: record?.pipeline === 'fresh' ? [] : pipelineFailures(record),
    signupFailure: signupFailureNote(record),
  }
}

function readOptions(options) {
  if (Array.isArray(options)) return { config: options }
  return options && typeof options === 'object' ? options : {}
}

/** True when staff can start the embassy sign-up for the first time. */
export function signupAwaitingStart(record = {}, config) {
  if (!isStageEnabled(resolveConfig(config), 'signup')) return false
  if (normalizeFillStatus(record?.signupStatus)) return false
  const signup = describeApplicationFlow(record, { config }).stages.find((stage) => stage.id === 'signup')
  return signup?.state === 'current'
}

/** True when staff can start one approved fee payment. Disabled or automatic never qualifies. */
export function paymentAwaitingStart(record = {}, config) {
  const ordered = resolveConfig(config)
  if (!isStageEnabled(ordered, 'payment')) return false
  if (getStageMode(ordered, 'payment') !== 'manual') return false
  if (normalizeFillStatus(record?.paymentStatus)) return false
  const payment = describeApplicationFlow(record, { config }).stages.find((stage) => stage.id === 'payment')
  return payment?.state === 'current'
}

/**
 * @param {object} [record]
 * @param {{ hasTranslation?: boolean, focus?: 'translation-review' | 'guest', config?: object[] } | object[]} [options]
 */
export function describeApplicationFlow(record = {}, options = {}) {
  const parsed = readOptions(options)
  const config = parsed.config || DEFAULT_FLOW_STAGES
  return assemble(record, logicalMain(record, parsed), config)
}
