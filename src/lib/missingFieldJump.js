/**
 * Click behavior for "הצגת שדות חסרים".
 * Opening, closing, and jumping are view state only — they never write the form.
 */

export const SHOW_MISSING_FIELDS_LABEL = 'הצגת שדות חסרים'
export const HIDE_MISSING_FIELDS_LABEL = 'הסתרת שדות חסרים'

/** Security questions that stay unmounted until the section is opened. */
const COLLAPSED_SECURITY_ROOTS = new Set([
  'communicableDisease',
  'communicableDiseaseExplanation',
  'mentalDisorder',
  'mentalDisorderExplanation',
  'drugAbuser',
  'drugAbuserExplanation',
  'violatedControlledSubstances',
  'violatedControlledSubstancesExplanation',
  'engagedInProstitution',
  'engagedInProstitutionExplanation',
  'moneyLaundering',
  'moneyLaunderingExplanation',
  'humanTrafficking',
  'humanTraffickingExplanation',
  'aidedHumanTrafficking',
  'aidedHumanTraffickingExplanation',
  'spouseOfTrafficker',
  'spouseOfTraffickerExplanation',
  'espionage',
  'espionageExplanation',
  'terroristActivities',
  'terroristActivitiesExplanation',
  'supportedTerrorists',
  'supportedTerroristsExplanation',
  'terroristMember',
  'terroristMemberExplanation',
  'spouseOfTerrorist',
  'spouseOfTerroristExplanation',
  'genocide',
  'genocideExplanation',
  'torture',
  'tortureExplanation',
  'extrajudicialKillings',
  'extrajudicialKillingsExplanation',
  'childSoldiers',
  'childSoldiersExplanation',
  'religiousFreedomViolations',
  'religiousFreedomViolationsExplanation',
  'populationControls',
  'populationControlsExplanation',
  'organTransplantation',
  'organTransplantationExplanation',
  'immigrationFraud',
  'immigrationFraudExplanation',
  'deportedFromCountry',
  'deportedFromCountryExplanation',
  'withheldCustody',
  'withheldCustodyExplanation',
  'votedIllegally',
  'votedIllegallyExplanation',
  'renouncedCitizenship',
  'renouncedCitizenshipExplanation',
])

/** A missing row that is not rendered until its parent question is answered. */
const PARENT_FIELDS = [
  [/^socialMediaAccounts\./, 'hasSocialMedia'],
  [/^websiteContentList\./, 'hasWebsiteContent'],
  [/^previousNames\./, 'hadPreviousName'],
  [/^telecodes\./, 'hasTelecode'],
  [/^formerSpouses\./, 'maritalStatus'],
  [/^foreignNationalities\./, 'hasForeignCitizenship'],
  [/^permanentResidencies\./, 'isPermanentResidentElsewhere'],
  [/^educationRecords\./, 'hasEducation'],
  [/^previousEmployments\./, 'workedAnotherJobLast5Years'],
  [/^militaryService\./, 'servedInMilitary'],
  [/^travelCompanions\./, 'travelingWithOthers'],
  [/^usRelatives\./, 'hasCloseRelativesInUS'],
  [/^countriesVisited\./, 'visitedAbroadLast5Years'],
  [/^organizations\./, 'hasOrganizations'],
  [/^lostPassports\./, 'passportLostOrStolen'],
  [/^previousUSVisits/, 'visitedUSBefore'],
  [/^usDriversLicenses\./, 'hasUSDriversLicense'],
  [/^otherPhones\./, 'otherPhonesLastFiveYears'],
  [/^otherEmails\./, 'otherEmailsLastFiveYears'],
]

const IDLE = { open: false, highlight: false, field: '', expandSecurity: false, dirty: false }

export function missingFieldsButtonLabel(open) {
  return open ? HIDE_MISSING_FIELDS_LABEL : SHOW_MISSING_FIELDS_LABEL
}

export function parentFieldName(field) {
  const value = String(field || '')
  for (const [pattern, parent] of PARENT_FIELDS) {
    if (pattern.test(value)) return parent
  }
  return ''
}

export function planMissingFieldJump({ field = '' } = {}) {
  const target = String(field || '').trim()
  if (!target) return { ...IDLE }
  const root = target.split('.')[0]
  return {
    open: true,
    highlight: true,
    field: target,
    expandSecurity: COLLAPSED_SECURITY_ROOTS.has(root),
    dirty: false,
  }
}

export function planMissingFieldsToggle({ open = false, missingFields = [] } = {}) {
  if (open) return { ...IDLE }
  const first = missingFields.find((item) => String(item?.field || '').trim())
  return planMissingFieldJump({ field: first?.field || '' })
}

/**
 * A pending document used to swallow this click. Missing fields win, because
 * the document panel is often not in the DOM after a reload.
 */
export function readinessClickPlan({
  open = false,
  missingFields = [],
  unverified = 0,
  warningsBlock = false,
} = {}) {
  if (missingFields.length) {
    return { kind: 'missing', ...planMissingFieldsToggle({ open, missingFields }) }
  }
  if (warningsBlock) return { kind: 'warnings', ...IDLE }
  if (Number(unverified) > 0) return { kind: 'document', ...IDLE }
  return { kind: 'none', ...IDLE }
}

export function groupMissingFields(fields) {
  const groups = []
  const index = new Map()
  for (const item of fields || []) {
    const title = String(item?.section || '').trim() || 'שדות נוספים'
    let group = index.get(title)
    if (!group) {
      group = { title, items: [] }
      index.set(title, group)
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
}

export function applyMissingFieldsPlan(plan, actions) {
  const next = plan || IDLE
  actions.setOpen(Boolean(next.open))
  actions.setFocus(next.field || '')
  if (!next.open) {
    actions.clearMarks()
    return next
  }
  if (next.expandSecurity) actions.expandSecurity()
  actions.jump(next.field)
  return next
}

function attrValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function tagOf(node) {
  return String(node?.tagName || node?.tag || '').toLowerCase()
}

export function findFieldElement(doc, field, followParent = true) {
  if (!doc || !field) return null
  const byId = doc.getElementById?.(`field-${field}`)
  if (byId) return byId
  const quoted = attrValue(field)
  const marked = doc.querySelector?.(`[data-field="${quoted}"]`)
  if (marked) return marked
  const named = doc.querySelector?.(`[name="${quoted}"]`)
  if (named) return named
  if (!followParent) return null
  const parent = parentFieldName(field)
  if (!parent || parent === field) return null
  return findFieldElement(doc, parent, false)
}

export function pendingDocumentTarget(doc, key) {
  if (!doc) return null
  if (key) {
    const panel = doc.getElementById?.(`document-check-${key}`)
    if (panel) return panel
  }
  return doc.getElementById?.('section-personal') || null
}

function motionBehavior(doc) {
  const media = doc?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')
  return media?.matches ? 'auto' : 'smooth'
}

function computedOverflow(node) {
  const view = node?.ownerDocument?.defaultView
  if (!view?.getComputedStyle) return ''
  const style = view.getComputedStyle(node)
  return `${style?.overflowY || ''} ${style?.overflow || ''}`
}

function isScrollContainer(node) {
  if (!node) return false
  const doc = node.ownerDocument
  if (node === doc?.body || node === doc?.documentElement) return false
  if (!/(auto|scroll)/.test(computedOverflow(node))) return false
  return node.scrollHeight > node.clientHeight + 1
}

export function scrollParent(el) {
  let node = el?.parentElement
  while (node) {
    if (isScrollContainer(node)) return node
    node = node.parentElement
  }
  const main = el?.closest?.('main')
  if (main && main.scrollHeight > main.clientHeight + 1) return main
  return null
}

function focusControl(node) {
  if (!node?.focus) return
  try {
    node.focus({ preventScroll: true })
  } catch {
    node.focus()
  }
}

function isDisabled(node) {
  return Boolean(node?.disabled)
}

function isTextEntry(node) {
  if (isDisabled(node)) return false
  const tag = tagOf(node)
  if (tag === 'textarea' || tag === 'select') return true
  if (tag !== 'input') return false
  const type = String(node.getAttribute?.('type') || 'text').toLowerCase()
  return !['hidden', 'checkbox', 'radio', 'file', 'button', 'submit'].includes(type)
}

function isChoice(node) {
  if (isDisabled(node)) return false
  if (tagOf(node) !== 'input') return false
  const type = String(node.getAttribute?.('type') || '').toLowerCase()
  return type === 'radio' || type === 'checkbox'
}

function focusFieldControl(found, box) {
  if (isTextEntry(found) || (isChoice(found) && tagOf(found) === 'input' && String(found.getAttribute?.('type') || '').toLowerCase() === 'radio')) {
    focusControl(found)
    return found
  }
  const controls = [...(box?.querySelectorAll?.('input, select, textarea') || [])]
  const target = controls.find(isTextEntry) || controls.find(isChoice)
  if (target) focusControl(target)
  return target || null
}

function controlName(node) {
  return node?.getAttribute?.('name') || node?.name || ''
}

export function scrollElementIntoView(el, { block = 'center', mark = false, focus = false } = {}) {
  if (!el) return false
  const doc = el.ownerDocument
  const behavior = motionBehavior(doc)
  const scroller = scrollParent(el)
  const sticky = (scroller || doc)?.querySelector?.('[data-form-sticky]')
  const bar = doc?.querySelector?.('[data-submit-bar]')
  const topInset = (sticky?.getBoundingClientRect?.().height || 0) + 12
  const barHeight = bar?.getBoundingClientRect?.().height || 0
  const rect = el.getBoundingClientRect?.() || { top: 0, height: 0 }

  if (!scroller) {
    const view = doc?.defaultView
    const scrollY = view?.scrollY || view?.pageYOffset || 0
    const viewport = Math.max(120, (view?.innerHeight || 0) - barHeight - topInset)
    const absoluteTop = scrollY + rect.top
    const top = block === 'center'
      ? absoluteTop - topInset - (viewport / 2) + (rect.height / 2)
      : absoluteTop - topInset
    view?.scrollTo?.({ top: Math.max(0, top), behavior })
  } else {
    const scrollerRect = scroller.getBoundingClientRect?.() || { top: 0 }
    const elTop = rect.top - scrollerRect.top + (scroller.scrollTop || 0)
    const viewHeight = Math.max(120, scroller.clientHeight - barHeight)
    const top = block === 'center'
      ? elTop - (viewHeight / 2) + (rect.height / 2)
      : elTop - topInset
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    scroller.scrollTo?.({ top: Math.min(Math.max(0, top), max), behavior })
  }

  if (mark) {
    clearMissingFieldMarks(doc)
    el.classList?.add('missing-field-target')
  }
  if (focus) focusFieldControl(el, el)
  return true
}

export function clearMissingFieldMarks(doc) {
  doc?.querySelectorAll?.('.missing-field-target')?.forEach?.((node) => {
    node.classList?.remove('missing-field-target')
  })
}

export function applyMissingFieldJump(doc, field) {
  const target = String(field || '')
  const found = findFieldElement(doc, target)
  if (!found) return { found: false, field: target, focused: '' }
  const box = found.closest?.('[id^="field-"]') || found
  scrollElementIntoView(box, { block: 'center' })
  clearMissingFieldMarks(doc)
  box.classList?.add('missing-field-target')
  const focused = focusFieldControl(found, box)
  return { found: true, field: target, focused: controlName(focused) }
}
