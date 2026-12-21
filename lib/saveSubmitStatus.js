/**
 * Saved versus submitted state for the questionnaire.
 * A draft can be stored without being handed off for DS-160 execution.
 */

export function formatClock(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function ltr(text) {
  return `\u2066${text}\u2069`
}

/**
 * True only after the answers actually changed and that change has not been
 * handed off for execution. Opening a stored draft, or an already submitted
 * form, is not itself a change — including when hydration rewrites the
 * snapshot without the user editing anything.
 * `edited: false` forces a quiet result. Omit `edited` to compare snapshots.
 */
export function hasUnsubmittedExecution({
  savedSnapshot = null,
  baselineSnapshot = null,
  submittedSnapshot = null,
  currentSnapshot = null,
  edited,
} = {}) {
  if (edited === false) return false
  const latest = currentSnapshot || savedSnapshot
  if (!latest) return false
  if (submittedSnapshot != null) return latest !== submittedSnapshot
  if (baselineSnapshot == null) return false
  return latest !== baselineSnapshot
}

const EDIT_GESTURE_MS = 800

/** What a DOM event inside the questionnaire means for the unsent banner. */
export function questionnaireEditAction(eventType, control = '') {
  if (eventType === 'drop') return 'edited'
  if (
    (eventType === 'input' || eventType === 'change')
    && (control === 'input' || control === 'textarea' || control === 'select')
  ) {
    return 'edited'
  }
  if (eventType === 'pointerdown' && (control === 'button' || control === 'option')) return 'gesture'
  return 'ignore'
}

/**
 * Classify a snapshot difference. Automatic hydration must not count as an
 * edit. A recent button or list gesture does, because those controls update
 * the form without a native input event.
 */
export function snapshotChangeKind({
  hydrating = false,
  edited = false,
  gestureAt = 0,
  now = 0,
  baseline = null,
  current = null,
  gestureWindowMs = EDIT_GESTURE_MS,
} = {}) {
  if (hydrating) return 'ignore'
  if (baseline != null && current === baseline) return 'same'
  if (edited) return 'user'
  if (gestureAt && now >= gestureAt && now - gestureAt < gestureWindowMs) return 'user'
  return 'automatic'
}

/**
 * @param {{ phase?: 'idle' | 'saving' | 'saved' | 'error', savedAt?: Date | string | null, submittedAt?: Date | string | null, pendingSubmit?: boolean }} input
 */
export function saveStatusLabel({
  phase = 'idle',
  savedAt = null,
  submittedAt = null,
  pendingSubmit = false,
} = {}) {
  if (phase === 'saving') return 'שומר...'
  if (phase === 'error') return 'השמירה האוטומטית נכשלה'
  const savedClock = savedAt ? formatClock(savedAt) : ''
  const submittedClock = submittedAt ? formatClock(submittedAt) : ''
  if (pendingSubmit) {
    return savedClock
      ? `נשמר אוטומטית (${ltr(savedClock)}) • טרם נשלח לביצוע`
      : 'טרם נשלח לביצוע'
  }
  if (submittedClock) return `✓ נשלח לביצוע (${ltr(submittedClock)})`
  if (savedClock) return `נשמר אוטומטית (${ltr(savedClock)}) • טרם נשלח לביצוע`
  return ''
}
