/**
 * Performing-agent assignment. Permissions stay independent of this field.
 * Shared-account identity is never used as the performing agent.
 */
import { findUserById, getStaffStore } from './staffStore.js'
import { loadStaffState } from './staffUsers.js'

export const UNASSIGNED_LABEL = 'טרם שויך'

export function assignmentFields(row = {}) {
  return {
    createdByUserId: row.createdByUserId || null,
    createdSource: row.createdSource || null,
    performingAgentUserId: row.performingAgentUserId || null,
    performingAgentSource: row.performingAgentSource || null,
    performingAgentAssignedAt: row.performingAgentAssignedAt || null,
    assignmentFailureReason: row.assignmentFailureReason || null,
    translateFirstSenderUserId: row.translateFirstSenderUserId || null,
    translateLastSenderUserId: row.translateLastSenderUserId || null,
    translateLastSentAt: row.translateLastSentAt || null,
    lastEditorUserId: row.lastEditorUserId || null,
  }
}

export function applyCreatorAssignment(row, user, nowIso = new Date().toISOString()) {
  const next = { ...row, ...assignmentFields(row) }
  next.createdSource = next.createdSource || 'portal'
  if (user && !user.shared) {
    next.createdByUserId = next.createdByUserId || user.id
    if (!next.performingAgentUserId) {
      next.performingAgentUserId = user.id
      next.performingAgentSource = 'creator'
      next.performingAgentAssignedAt = nowIso
      next.assignmentFailureReason = null
    }
  } else if (user?.shared) {
    next.createdByUserId = next.createdByUserId || user.id
    if (!next.performingAgentUserId) next.assignmentFailureReason = next.assignmentFailureReason || 'shared_creator'
  }
  return next
}

export function applyMondayAssignment(row, match, nowIso = new Date().toISOString()) {
  const next = { ...row, ...assignmentFields(row) }
  next.createdSource = next.createdSource || 'monday'
  if (next.performingAgentUserId) return next
  if (match?.userId) {
    next.performingAgentUserId = match.userId
    next.performingAgentSource = 'monday_people'
    next.performingAgentAssignedAt = nowIso
    next.assignmentFailureReason = null
    return next
  }
  next.assignmentFailureReason = match?.reason || 'unmatched'
  return next
}

export function applyTranslateAssignment(row, user, nowIso = new Date().toISOString()) {
  const next = { ...row, ...assignmentFields(row) }
  if (user && !user.shared) {
    if (!next.translateFirstSenderUserId) next.translateFirstSenderUserId = user.id
    next.translateLastSenderUserId = user.id
    next.translateLastSentAt = nowIso
    if (!next.performingAgentUserId) {
      next.performingAgentUserId = user.id
      next.performingAgentSource = 'translate'
      next.performingAgentAssignedAt = nowIso
      next.assignmentFailureReason = null
    }
  } else if (user?.shared) {
    next.translateLastSentAt = nowIso
    next.translateLastSenderUserId = user.id
  }
  return next
}

export async function currentAgentEmail(userId) {
  if (!userId) return null
  const { state } = await loadStaffState()
  const user = findUserById(state, userId)
  if (!user || user.shared || user.status !== 'active' || !user.email) return null
  return user.email
}

export async function agentEmailForFormRow(row) {
  return currentAgentEmail(row?.performingAgentUserId)
}

export async function decorateFormsWithAgents(forms) {
  const store = getStaffStore()
  const state = await store.read()
  const byId = new Map(state.users.map((user) => [user.id, user]))
  return (forms || []).map((form) => {
    const agent = form.performingAgentUserId ? byId.get(form.performingAgentUserId) : null
    const email = agent && !agent.shared && agent.email ? agent.email : ''
    return {
      ...form,
      performingAgentEmail: email,
      performingAgentName: agent && !agent.shared ? agent.name : '',
      performingAgentLabel: email || UNASSIGNED_LABEL,
    }
  })
}

export function groupAgentSummary(members) {
  const people = (members || []).filter((row) => !row?.familyShell)
  if (!people.length) return { kind: 'none', label: UNASSIGNED_LABEL, email: '' }
  const emails = people.map((row) => String(row.performingAgentEmail || '').trim())
  const assigned = emails.filter(Boolean)
  if (assigned.length === 0) return { kind: 'none', label: UNASSIGNED_LABEL, email: '' }
  if (assigned.length < people.length) return { kind: 'partial', label: 'שיוך חלקי', email: '' }
  const unique = [...new Set(assigned)]
  if (unique.length === 1) return { kind: 'one', label: unique[0], email: unique[0] }
  return { kind: 'many', label: 'מספר סוכנים', email: '' }
}
