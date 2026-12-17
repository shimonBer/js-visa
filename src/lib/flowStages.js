/**
 * Display-only map from the stored fill status onto the stages
 * applicants and agents actually move through. It does not write status.
 *
 * US Sign-up stays disabled until SIGNUP_STAGE_ACTIVE is turned on.
 */
import { FILL_STATUS_META, normalizeFillStatus, resolveShownFillStatus } from '../../lib/applicantFillStatus.js'

/** Live sign-up status does not move this stage while this is false. */
export const SIGNUP_STAGE_ACTIVE = false

export const FLOW_STAGE_DEFS = [
  {
    id: 'filling',
    label: 'מילוי',
    title: 'מילוי השאלון',
    description: 'המבקש או הסוכן ממלאים את השאלון בעברית.',
  },
  {
    id: 'i94',
    label: 'בדיקת I-94 (ברקע)',
    title: 'בדיקת I-94 (ברקע)',
    description: 'רצה ברקע בזמן מילוי השאלון, בלי לחכות לה לפני שממשיכים.',
    background: true,
  },
  {
    id: 'translation',
    label: 'תרגום',
    title: 'תרגום לאנגלית',
    description: 'התשובות מתורגמות מעברית לאנגלית ונבדקות לפני השליחה.',
  },
  {
    id: 'official',
    label: 'מילוי רשמי',
    title: 'מילוי באתר הרשמי',
    description: 'הטופס DS-160 ממולא ומוגש באתר CEAC.',
  },
  {
    id: 'monday',
    label: 'Monday',
    title: 'שליחה',
    description: 'התוצאה נשמרת בכרטיס.',
  },
  {
    id: 'signup',
    label: 'US Sign-up',
    title: 'US Sign-up',
    description: 'הרשמה לאתר הוויזה. השלב כבוי עד שיופעל.',
    disabled: !SIGNUP_STAGE_ACTIVE,
  },
]

/** Stages shown in the pipeline. Signup stays out while it is switched off. */
export function visibleFlowStageDefs() {
  return FLOW_STAGE_DEFS.filter((stage) => !stage.disabled)
}

/** Stages the person moves through. The background I-94 check is not one of them. */
export function numberedFlowStageDefs() {
  return FLOW_STAGE_DEFS.filter((stage) => !stage.disabled && !stage.background)
}

const ACTIVE_COUNT_PHRASE = {
  1: 'שלב פעיל אחד',
  2: 'שני שלבים פעילים',
  3: 'שלושה שלבים פעילים',
  4: 'ארבעה שלבים פעילים',
  5: 'חמישה שלבים פעילים',
  6: 'שישה שלבים פעילים',
}

export function activeStageCountPhrase() {
  const count = numberedFlowStageDefs().length
  return ACTIVE_COUNT_PHRASE[count] || `${count} שלבים פעילים`
}

/** 1-based index among numbered stages, or null for a background/hidden stage. */
export function numberedStageIndex(stageId) {
  const index = numberedFlowStageDefs().findIndex((stage) => stage.id === stageId)
  return index < 0 ? null : index + 1
}

export function stageProgressLabel(stageId) {
  const index = numberedStageIndex(stageId)
  const total = numberedFlowStageDefs().length
  if (!index || !total) return ''
  return `שלב ${index} מתוך ${total}`
}

const OFFICIAL_ACTIVE = new Set([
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
  if (OFFICIAL_ACTIVE.has(resolveShownFillStatus(record))) ids.push('official')
  if (OFFICIAL_ACTIVE.has(normalizeFillStatus(record?.i94Status))) ids.push('i94')
  if (OFFICIAL_ACTIVE.has(normalizeFillStatus(record?.signupStatus))) ids.push('signup')
  if (record?.translationRunning === true) ids.push('translation')
  if (activeStage && !ids.includes(activeStage)) ids.push(activeStage)
  return ids
}

export function livePipelineStage(record = {}) {
  const ids = liveStageIds(record)
  if (ids.includes('official')) return 'official'
  if (ids.includes('signup')) return 'signup'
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
  if (normalizeFillStatus(record?.signupStatus) === 'finished_failure') {
    const detail = String(record?.signupDetail || '').trim()
    notes.push(detail ? `US Sign-up נכשל: ${detail}` : 'US Sign-up נכשל')
  }
  return notes
}

function applyStageFailures(stages, record) {
  const signupStatus = normalizeFillStatus(record?.signupStatus)
  return stages.map((stage) => {
    if (stage.id === 'translation' && record?.translationRunning === true) {
      return { ...stage, state: 'current' }
    }
    if (stage.id === 'translation' && record?.translationFailed && stage.state !== 'done') {
      return { ...stage, state: 'failed' }
    }
    if (stage.id === 'monday' && record?.mondayFailed) {
      return { ...stage, state: 'failed' }
    }
    if (stage.id !== 'signup') return stage
    if (signupStatus === 'finished_failure') return { ...stage, state: 'failed' }
    if (OFFICIAL_ACTIVE.has(signupStatus)) return { ...stage, state: 'current' }
    return stage
  })
}

function i94StageState(record) {
  const status = normalizeFillStatus(record?.i94Status)
  if (status === 'finished_success' || status === 'sent_to_monday') return 'done'
  if (status === 'finished_failure') return 'failed'
  if (OFFICIAL_ACTIVE.has(status)) return 'current'
  return 'upcoming'
}

function build(states, extra, record) {
  const withI94 = [states[0], i94StageState(record), ...states.slice(1)]
  let cursor = 0
  const stages = FLOW_STAGE_DEFS.map((stage) => {
    if (stage.disabled) return { ...stage, state: 'disabled' }
    const state = withI94[cursor] ?? 'upcoming'
    cursor += 1
    return { ...stage, state }
  })
  const failedStages = applyStageFailures(stages, record)
  const failures = pipelineFailures(record)
  return { stages: failedStages, ...extra, failures }
}

/**
 * @param {object} [record]
 * @param {{ hasTranslation?: boolean, focus?: 'translation-review' | 'guest' }} [options]
 */
export function describeApplicationFlow(record = {}, options = {}) {
  const status = resolveShownFillStatus(record)
  const hasTranslation = options.hasTranslation === true
  const complete = record?.isComplete === true
  const missingCount = missingCountOf(record)
  const failureNote = status === 'finished_failure' ? String(record?.fillDetail || '').trim() : ''
  const activeLabel = FILL_STATUS_META[status]?.label || ''

  if (options.focus === 'guest') {
    const waiting = (missingCount ?? 0) > 0
    return build(
      waiting ? ['current', 'upcoming', 'upcoming', 'upcoming'] : ['done', 'upcoming', 'upcoming', 'upcoming'],
      {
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
      record,
    )
  }

  if (options.focus === 'translation-review') {
    return build(['done', 'current', 'upcoming', 'upcoming'], {
      status,
      currentId: 'translation',
      failed: false,
      summary: 'בדיקת תרגום',
      nowTitle: 'תרגום לאנגלית',
      nowDetail: 'בדקו את התרגום לפני שהוא נשלח למילוי הרשמי.',
      nextText: 'אחרי האישור הבקשה עוברת למילוי ולהגשה באתר CEAC.',
    }, record)
  }

  const officialDone = status === 'finished_success' || status === 'sent_to_monday'
  const mondayDone = mondayWasSent(record, status)
  const officialActive = OFFICIAL_ACTIVE.has(status)
  const officialFailed = status === 'finished_failure'

  if (mondayDone) {
    return build(['done', 'done', 'done', 'done'], {
      status,
      currentId: null,
      failed: false,
      summary: 'נשלח',
      nowTitle: 'הכל הושלם',
      nowDetail: 'התוצאה נשלחה.',
      nextText: 'אין שלב פתוח.',
    }, record)
  }

  if (officialDone) {
    return build(['done', 'done', 'done', 'upcoming'], {
      status,
      currentId: null,
      failed: false,
      summary: 'הוגש',
      nowTitle: 'הטופס הוגש',
      nowDetail: 'הטופס הרשמי הוגש.',
      nextText: '',
    }, record)
  }

  if (officialFailed) {
    return build(['done', 'done', 'failed', 'upcoming'], {
      status,
      currentId: 'official',
      failed: true,
      summary: failureNote ? `נכשל · ${failureNote}` : 'המילוי הרשמי נכשל',
      nowTitle: 'מילוי באתר הרשמי',
      nowDetail: failureNote || 'המילוי הרשמי נכשל לפני ההגשה.',
      nextText: 'אפשר להריץ את המילוי הרשמי שוב מאותו תרגום.',
    }, record)
  }

  if (officialActive) {
    return build(['done', 'done', 'current', 'upcoming'], {
      status,
      currentId: 'official',
      failed: false,
      summary: activeLabel || 'מילוי רשמי בתהליך',
      nowTitle: 'מילוי באתר הרשמי',
      nowDetail: activeLabel,
      nextText: 'כשההגשה מסתיימת, השלב האחרון רץ לבד.',
    }, record)
  }

  if (hasTranslation) {
    return build(['done', 'done', 'current', 'upcoming'], {
      status,
      currentId: 'official',
      failed: false,
      summary: 'התרגום מוכן לשליחה',
      nowTitle: 'מילוי באתר הרשמי',
      nowDetail: 'התרגום מוכן. נשאר לאשר אותו ולשלוח למילוי באתר CEAC.',
      nextText: 'אחרי האישור מתחיל המילוי הרשמי.',
    }, record)
  }

  if (complete) {
    return build(['done', 'current', 'upcoming', 'upcoming'], {
      status,
      currentId: 'translation',
      failed: false,
      summary: 'מוכן לתרגום',
      nowTitle: 'תרגום לאנגלית',
      nowDetail: 'השאלון מלא. השליחה מתרגמת את התשובות ובודקת אותן.',
      nextText: 'השלב הבא: מילוי והגשה באתר הרשמי.',
    }, record)
  }

  const missingText = missingCount > 0 ? `חסרים ${missingCount} שדות` : ''
  return build(['current', 'upcoming', 'upcoming', 'upcoming'], {
    status,
    currentId: 'filling',
    failed: false,
    summary: missingText ? `מילוי השאלון · ${missingText}` : 'מילוי השאלון',
    nowTitle: 'מילוי השאלון',
    nowDetail: missingText ? `${missingText} חובה.` : 'השלימו את פרטי המבקש.',
    nextText: 'השלב הבא: תרגום התשובות מעברית לאנגלית.',
  }, record)
}
