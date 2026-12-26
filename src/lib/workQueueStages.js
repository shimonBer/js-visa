/**
 * Places each request in the work-queue tab for the stage it is waiting in.
 * Reads the same pipeline the form shows, so the tab and the pipeline agree.
 */
import { describeApplicationFlow, EXISTING_USER_SIGNUP_LABEL, isExistingUserSignup, liveStageIds, signupFailureNote, visibleFlowStageDefs } from './flowStages.js'

export const WORK_STAGE_TABS = [
  { id: 'filling', label: 'ממתינות למבקש' },
  { id: 'translation', label: 'מוכנות לתרגום' },
  { id: 'ds-160', label: 'מוכנות למילוי DS-160' },
  { id: 'signup', label: 'מוכנות להרשמה בשגרירות' },
]

const OPEN_STATES = new Set(['current', 'failed', 'existing'])

/**
 * @param {object} form list record
 * @param {object[]} [config] flow config stages
 * @returns {{ stage: string, failed: boolean, live: boolean }}
 *   stage is one of the WORK_STAGE_TABS ids, or 'done' when none of them is open.
 */
export function workStageOf(form, config) {
  const { stages } = describeApplicationFlow(form, { hasTranslation: form?.hasTranslation === true, config })
  for (const tab of WORK_STAGE_TABS) {
    const stage = stages.find((s) => s.id === tab.id)
    if (stage && OPEN_STATES.has(stage.state)) {
      return {
        stage: tab.id,
        failed: stage.state === 'failed',
        live: liveStageIds(form).includes(tab.id),
        existingUser: stage.state === 'existing',
      }
    }
  }
  return { stage: 'done', failed: false, live: false, existingUser: false }
}

/** Tabs for stages that are switched on in the flow config. */
export function workStageTabs(config) {
  const on = new Set(visibleFlowStageDefs(config).map((s) => s.id))
  return WORK_STAGE_TABS.filter((tab) => on.has(tab.id))
}

const STAGE_TAG = {
  filling: { idle: 'ממתין למבקש' },
  translation: { idle: 'מוכן לתרגום', live: 'בתרגום', failed: 'התרגום נכשל' },
  'ds-160': { idle: 'מוכן למילוי DS-160', live: 'במילוי DS-160', failed: 'מילוי DS-160 נכשל' },
  signup: { idle: 'מוכן להרשמה', live: 'בהרשמה לשגרירות', failed: 'ההרשמה נכשלה' },
  done: { idle: 'הושלם' },
}

/** Short status label and tone for a request's tag. */
export function workStageTag({ stage, failed, live, existingUser }) {
  const copy = STAGE_TAG[stage] || STAGE_TAG.done
  if (existingUser) return { text: EXISTING_USER_SIGNUP_LABEL, tone: 'waiting' }
  if (failed) return { text: copy.failed || copy.idle, tone: 'danger' }
  if (live) return { text: copy.live || copy.idle, tone: 'live' }
  if (stage === 'filling') return { text: copy.idle, tone: 'waiting' }
  if (stage === 'done') return { text: copy.idle, tone: 'done' }
  return { text: copy.idle, tone: 'ready' }
}

/** What needs attention on this request, in one line. */
export function workStageIssue(form, { stage, failed, live, existingUser }) {
  if (stage === 'filling') {
    const missing = Number(form?.missingCount) || 0
    if (missing === 1) return 'שדה אחד חסר'
    if (missing > 1) return `${missing} שדות חסרים`
    return 'ממתין להשלמת פרטים'
  }
  if (stage === 'translation') {
    if (failed) return String(form?.translationDetail || '').trim() || 'התרגום נכשל'
    if (live) return 'התרגום רץ ברקע'
    return 'השאלון מלא — אפשר לתרגם'
  }
  if (stage === 'ds-160') {
    if (failed) return String(form?.fillDetail || '').trim() || 'המילוי הרשמי נכשל'
    if (live) return 'המילוי באתר CEAC רץ'
    return 'התרגום מוכן — לבדיקה ושליחה למילוי'
  }
  if (stage === 'signup') {
    if (existingUser || isExistingUserSignup(form)) {
      return String(form?.signupDetail || '').trim() || EXISTING_USER_SIGNUP_LABEL
    }
    if (failed) return signupFailureNote(form) || 'ההרשמה לשגרירות נכשלה'
    if (live) return 'ההרשמה לשגרירות רצה'
    return 'DS-160 הוגש — ממתין להרשמה'
  }
  return 'כל השלבים הושלמו'
}
