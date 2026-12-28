export function normalizeParentId(value) {
  return String(value || '').trim().slice(0, 80)
}

export function canBeParent(form) {
  return !normalizeParentId(form?.parentId)
}

export function sharedSurname(members) {
  const lasts = (members || []).map((member) => {
    const parts = String(member?.displayName || '').trim().split(/\s+/).filter(Boolean)
    return parts.length > 1 ? parts[parts.length - 1] : ''
  })
  if (!lasts.length || lasts.some((part) => !part)) return ''
  return lasts.every((part) => part === lasts[0]) ? lasts[0] : ''
}

function applicantMembers(members) {
  const people = (members || []).filter((member) => !member?.familyShell)
  return people.length ? people : (members || [])
}

export function groupIsComplete(members) {
  const people = applicantMembers(members)
  return people.length > 0 && people.every((member) => member?.isComplete === true)
}

export function mondaySentCount(members) {
  return applicantMembers(members).filter((member) => member?.fillStatus === 'sent_to_monday').length
}

function formsById(forms) {
  const byId = new Map()
  for (const form of forms || []) {
    if (form?.formId) byId.set(form.formId, form)
  }
  return byId
}

/** Parent id of the group, or '' when the form stands alone. A child cannot head a group. */
export function groupKeyFor(form, forms) {
  const byId = formsById(forms)
  const parentId = normalizeParentId(form?.parentId)
  if (parentId) {
    const parent = byId.get(parentId)
    if (!parent || !canBeParent(parent)) return ''
    return parentId
  }
  const id = String(form?.formId || '').trim()
  if (!id) return ''
  const hasChild = (forms || []).some((item) => normalizeParentId(item?.parentId) === id)
  return hasChild ? id : ''
}

export function membersOfGroup(parentId, forms) {
  const id = normalizeParentId(parentId)
  if (!id) return []
  const parent = (forms || []).find((item) => item?.formId === id && canBeParent(item))
  if (!parent) return []
  const children = (forms || []).filter((item) => item !== parent && normalizeParentId(item?.parentId) === id)
  return [parent, ...children]
}

/** A family stays on one tab until every member is complete. */
export function assignGroupTab(form, forms) {
  const key = groupKeyFor(form, forms)
  if (!key) return form?.isComplete === true ? 'completed' : 'incomplete'
  return groupIsComplete(membersOfGroup(key, forms)) ? 'completed' : 'incomplete'
}

export function buildFormRows(forms) {
  const consumed = new Set()
  const rows = []
  for (const form of forms || []) {
    if (consumed.has(form.pathname)) continue
    const key = groupKeyFor(form, forms)
    if (!key) {
      rows.push({ type: 'single', key: form.pathname, form })
      continue
    }
    const members = membersOfGroup(key, forms)
    for (const member of members) consumed.add(member.pathname)
    const shell = members.find((member) => member.familyShell)
    const parent = members.find((member) => member.formId === key)
    const people = applicantMembers(members)
    rows.push({
      type: 'group',
      key: `parent:${key}`,
      parentId: key,
      members,
      familyName: String(parent?.groupName || shell?.groupName || shell?.displayName || '').trim(),
      surname: sharedSurname(people),
      applicantCount: people.length,
      mondaySent: mondaySentCount(members),
      complete: groupIsComplete(members),
    })
  }
  return rows
}

/** Keep a whole family in the results when any member matches. */
export function formsMatchingQuery(forms, matched) {
  const paths = new Set((matched || []).map((form) => form.pathname))
  const keys = new Set()
  for (const form of matched || []) {
    const key = groupKeyFor(form, forms)
    if (key) keys.add(key)
  }
  return (forms || []).filter((form) => {
    const key = groupKeyFor(form, forms)
    return paths.has(form.pathname) || (key && keys.has(key))
  })
}
