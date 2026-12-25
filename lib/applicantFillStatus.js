/** Applicant pipeline status. Successful steps never move backward. */

export const FILL_STATUSES = [
  'draft',
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
  'finished_success',
  'sent_to_monday',
  'finished_failure',
]

/** Statuses the Grok assistant is allowed to set. */
export const GROK_FILL_STATUSES = [
  'querying_request',
  'starting_request',
  'finished_success',
  'finished_failure',
]

const FORWARD = [
  'draft',
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
  'finished_success',
  'sent_to_monday',
]

/** A failure report is accepted from these in-progress steps. */
const FAILURE_FROM = new Set([
  'draft',
  'submitted_for_autofill',
  'querying_request',
  'starting_request',
])

export const FILL_STATUS_META = {
  draft: { label: 'טיוטה', emoji: '📝' },
  submitted_for_autofill: { label: 'נשלח למילוי אוטומטי', emoji: '📤' },
  querying_request: { label: 'בודק את הבקשה', emoji: '🔍' },
  starting_request: { label: 'מתחיל מילוי', emoji: '⏳' },
  finished_success: { label: 'DS-160 הושלם', emoji: '📄' },
  finished_failure: { label: 'הסתיים בכישלון', emoji: '⚠️' },
  sent_to_monday: { label: 'DS-160 הושלם ונשלח', emoji: '📄' },
}

const ALIASES = {
  submitted_for_auto_filling: 'submitted_for_autofill',
  submitted_for_autofilling: 'submitted_for_autofill',
  submitted: 'submitted_for_autofill',
  querying: 'querying_request',
  querying_a_request: 'querying_request',
  got_request: 'querying_request',
  received: 'querying_request',
  received_request: 'querying_request',
  started_auto_filling: 'starting_request',
  started_autofill: 'starting_request',
  started_auto_fill: 'starting_request',
  starting: 'starting_request',
  starting_a_request: 'starting_request',
  started: 'starting_request',
  finished_auto_filling: 'finished_success',
  finished_autofill: 'finished_success',
  finished_auto_fill: 'finished_success',
  finished: 'finished_success',
  success: 'finished_success',
  finished_with_success: 'finished_success',
  failure: 'finished_failure',
  failed: 'finished_failure',
  finish_failure: 'finished_failure',
  finished_with_failure: 'finished_failure',
  error: 'finished_failure',
  monday: 'sent_to_monday',
  sent: 'sent_to_monday',
}

export function normalizeFillStatus(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!raw) return ''
  const status = ALIASES[raw] || raw
  return FILL_STATUSES.includes(status) ? status : ''
}

export function fillStatusRank(status) {
  return FORWARD.indexOf(normalizeFillStatus(status))
}

/**
 * A CEAC stamp from before "הגשה חדשה" does not finish the new round.
 * ISO timestamps compare in chronological order.
 */
export function effectiveDs160FilledAt(record = {}) {
  const filled = String(record?.ds160FilledAt || '').trim()
  const round = String(record?.roundStartedAt || '').trim()
  if (!filled) return ''
  if (round && filled < round) return ''
  return filled
}

/**
 * What the list and the open form should show.
 * Saved forms with no explicit status are drafts.
 * Older rows that already have a CEAC stamp show as a successful finish.
 */
export function resolveShownFillStatus(record) {
  const explicit = normalizeFillStatus(record?.fillStatus)
  if (explicit) return explicit
  if (effectiveDs160FilledAt(record)) return 'finished_success'
  return 'draft'
}

/**
 * @param {string} current
 * @param {string} requested
 * @param {{ restart?: boolean }} [opts]
 * @returns {{ ok: true, status: string, unchanged: boolean } | { ok: false, error: string }}
 */
export function nextFillStatus(current, requested, { restart = false } = {}) {
  const next = normalizeFillStatus(requested)
  if (!next) return { ok: false, error: 'Unknown status' }
  const cur = normalizeFillStatus(current)

  if (restart && next === 'submitted_for_autofill' && cur === 'finished_failure') {
    return { ok: true, status: next, unchanged: false }
  }
  if (next === 'finished_failure') {
    if (!cur || FAILURE_FROM.has(cur)) return { ok: true, status: next, unchanged: false }
    return { ok: true, status: cur, unchanged: true }
  }
  if (cur === 'finished_failure') {
    if (next === 'finished_success' || next === 'sent_to_monday') {
      return { ok: true, status: next, unchanged: false }
    }
    return { ok: true, status: cur, unchanged: true }
  }
  if (cur && fillStatusRank(next) < fillStatusRank(cur)) {
    return { ok: true, status: cur, unchanged: true }
  }
  return { ok: true, status: next, unchanged: next === cur }
}

/**
 * Visa-account / embassy signup status. A finished failure can resume:
 * the status API reports starting_request or finished_success on a later run.
 * DS-160 fill and I-94 keep the stricter nextFillStatus rule.
 */
export function nextSignupStatus(current, requested, { restart = false } = {}) {
  const next = normalizeFillStatus(requested)
  if (!next) return { ok: false, error: 'Unknown status' }
  const cur = normalizeFillStatus(current)
  if (restart && (cur === 'finished_failure' || cur === 'finished_success')) {
    return { ok: true, status: next, unchanged: false }
  }
  if (cur === 'finished_failure' && GROK_FILL_STATUSES.includes(next)) {
    return { ok: true, status: next, unchanged: next === cur }
  }
  return nextFillStatus(current, requested)
}

/** I-94 lookup fields stored beside the DS-160 fill status. */
export function i94StatusFields(row) {
  const status = normalizeFillStatus(row?.i94Status)
  const known = GROK_FILL_STATUSES.includes(status) || status === 'submitted_for_autofill' ? status : ''
  return {
    i94Status: known,
    i94StatusAt: known ? (row?.i94StatusAt || null) : null,
    i94Detail: known === 'finished_failure' ? String(row?.i94Detail || '').slice(0, 300) : '',
  }
}

/** MRV fee payment fields stored beside the DS-160 fill status. */
export function paymentStatusFields(row) {
  const status = normalizeFillStatus(row?.paymentStatus)
  const known = GROK_FILL_STATUSES.includes(status) ? status : ''
  return {
    paymentStatus: known,
    paymentStatusAt: known ? (row?.paymentStatusAt || null) : null,
    paymentDetail: known === 'finished_failure' ? String(row?.paymentDetail || '').slice(0, 300) : '',
  }
}

/** Sign-up pipeline fields stored beside the DS-160 fill status. */
export function signupStatusFields(row) {
  const status = normalizeFillStatus(row?.signupStatus)
  const known = GROK_FILL_STATUSES.includes(status) ? status : ''
  return {
    signupStatus: known,
    signupStatusAt: known ? (row?.signupStatusAt || null) : null,
    signupDetail: known === 'finished_failure' ? String(row?.signupDetail || '').slice(0, 300) : '',
    visaAccountUsername: String(row?.visaAccountUsername || '').trim().slice(0, 120),
  }
}

/** Status to keep when the form JSON is saved again. */
export function fillStatusOnSave(prev) {
  const row = prev && typeof prev === 'object' ? prev : {}
  const status = resolveShownFillStatus(row)
  return {
    fillStatus: status,
    fillStatusAt: row.fillStatusAt || row.ds160FilledAt || null,
    fillDetail: status === 'finished_failure' ? String(row.fillDetail || '').slice(0, 300) : '',
  }
}
