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

const OFFICIAL_ACTIVE = new Set([
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
])

/**
 * The stage that is running right now. Waiting for translation, or a
 * translation that already finished, is not live.
 * @param {object} [record]
 * @returns {'official' | 'signup' | null}
 */
export function livePipelineStage(record = {}) {
  const status = resolveShownFillStatus(record)
  if (OFFICIAL_ACTIVE.has(status)) return 'official'
  if (!SIGNUP_STAGE_ACTIVE) return null
  const signup = normalizeFillStatus(record?.signupStatus)
  if (OFFICIAL_ACTIVE.has(signup)) return 'signup'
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

function build(states, extra) {
  let cursor = 0
  const stages = FLOW_STAGE_DEFS.map((stage) => {
    if (stage.disabled) return { ...stage, state: 'disabled' }
    const state = states[cursor]
    cursor += 1
    return { ...stage, state }
  })
  return { stages, ...extra }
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
    })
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
    })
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
    })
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
    })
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
    })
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
    })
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
    })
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
  })
}
