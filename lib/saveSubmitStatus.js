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
 * True when the latest answers are stored (or a stored draft was opened)
 * and have not been handed off for execution, including edits made after
 * an earlier handoff.
 */
export function hasUnsubmittedExecution({
  savedSnapshot = null,
  baselineSnapshot = null,
  submittedSnapshot = null,
  hasStoredDraft = false,
  currentSnapshot = null,
} = {}) {
  const latest = currentSnapshot || savedSnapshot
  if (!latest) return false
  if (submittedSnapshot != null) return latest !== submittedSnapshot
  if (hasStoredDraft) return true
  return latest !== baselineSnapshot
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
