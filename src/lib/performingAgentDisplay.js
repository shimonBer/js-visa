const UNASSIGNED_LABEL = 'טרם שויך'

export function groupAgentLabel(members) {
  const people = (members || []).filter((row) => !row?.familyShell)
  if (!people.length) return { email: '', label: '' }
  const emails = people.map((row) => String(row.performingAgentEmail || '').trim())
  const assigned = emails.filter(Boolean)
  if (assigned.length === 0) return { email: '', label: '' }
  if (assigned.length < people.length) return { email: '', label: 'שיוך חלקי' }
  const unique = [...new Set(assigned)]
  if (unique.length === 1) return { email: unique[0], label: unique[0] }
  return { email: '', label: 'מספר סוכנים' }
}

export function performingAgentTagText({ email, label } = {}) {
  const shown = String(email || '').trim()
  if (shown) return shown
  const text = String(label || '').trim()
  if (!text || text === UNASSIGNED_LABEL) return ''
  return text
}
