/**
 * Persist performing-agent fields on the form status index.
 * Assignment writes only when no personal agent is stored yet.
 */
import { readStatusIndex, writeStatusIndex } from './formStatusIndex.js'
import {
  agentEmailForFormRow,
  applyCreatorAssignment,
  applyMondayAssignment,
  applyTranslateAssignment,
  assignmentFields,
} from './performingAgent.js'

function findRow(index, formId) {
  const id = String(formId || '').trim()
  if (!id) return null
  for (const [pathname, row] of Object.entries(index || {})) {
    if (String(row?.formId || '').trim() === id) return { pathname, row }
    if (pathname.includes(`_${id}.`) || pathname.endsWith(`/${id}.json`)) return { pathname, row }
  }
  return null
}

export async function stampFormAssignment(formId, updater) {
  const index = await readStatusIndex()
  const found = findRow(index, formId)
  if (!found) return null
  const next = updater({ ...found.row, ...assignmentFields(found.row) })
  index[found.pathname] = { ...found.row, ...assignmentFields(next), ...next }
  await writeStatusIndex(index)
  return index[found.pathname]
}

export async function assignCreatorOnCreate(formId, user) {
  return stampFormAssignment(formId, (row) => applyCreatorAssignment(row, user))
}

export async function assignMondayMatch(formId, match) {
  return stampFormAssignment(formId, (row) => applyMondayAssignment(row, match))
}

export async function assignOnTranslate(formId, user) {
  return stampFormAssignment(formId, (row) => applyTranslateAssignment(row, user))
}

export async function agentEmailForFormId(formId) {
  const index = await readStatusIndex()
  const found = findRow(index, formId)
  if (!found) return null
  return agentEmailForFormRow(found.row)
}

export async function withAgentEmail(post, formId) {
  const email = await agentEmailForFormId(formId)
  return { ...post, agent_email: email || null }
}

export function mergeAssignmentIntoStatus(prev, incoming) {
  const kept = assignmentFields(prev)
  return {
    ...incoming,
    ...kept,
    lastEditorUserId: incoming.lastEditorUserId || kept.lastEditorUserId,
  }
}
