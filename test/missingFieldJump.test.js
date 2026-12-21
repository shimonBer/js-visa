import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  applyMissingFieldJump,
  applyMissingFieldsPlan,
  clearMissingFieldMarks,
  groupMissingFields,
  missingFieldsButtonLabel,
  pendingDocumentTarget,
  planMissingFieldJump,
  planMissingFieldsToggle,
  readinessClickPlan,
  SHOW_MISSING_FIELDS_LABEL,
} from '../src/lib/missingFieldJump.js'

const missing = [
  { field: 'passportId', label: 'מספר דרכון', section: 'מידע אישי' },
  { field: 'birthDateMonth', label: 'חודש לידה', section: 'מידע אישי' },
  { field: 'email', label: 'דואר אלקטרוני', section: 'פרטי קשר' },
]

test('clicking הצגת שדות חסרים opens the list and jumps to the first missing field', () => {
  assert.equal(missingFieldsButtonLabel(false), SHOW_MISSING_FIELDS_LABEL)
  assert.equal(SHOW_MISSING_FIELDS_LABEL, 'הצגת שדות חסרים')
  const plan = planMissingFieldsToggle({ open: false, missingFields: missing })
  assert.equal(plan.open, true)
  assert.equal(plan.highlight, true)
  assert.equal(plan.field, 'passportId')
  assert.equal(plan.dirty, false)

  const calls = []
  applyMissingFieldsPlan(plan, {
    setOpen: (value) => calls.push(['open', value]),
    setFocus: (value) => calls.push(['focus', value]),
    expandSecurity: () => calls.push(['expand']),
    clearMarks: () => calls.push(['clear']),
    jump: (field) => calls.push(['jump', field]),
  })
  assert.deepEqual(calls, [
    ['open', true],
    ['focus', 'passportId'],
    ['jump', 'passportId'],
  ])
})

test('clicking one missing field jumps to that field without writing the form', () => {
  const plan = planMissingFieldJump({ field: 'email' })
  assert.equal(plan.open, true)
  assert.equal(plan.field, 'email')
  assert.equal(plan.dirty, false)
  assert.equal(plan.highlight, true)
})

test('closing the missing-fields view does not mark the form as changed', () => {
  const plan = planMissingFieldsToggle({ open: true, missingFields: missing })
  assert.equal(plan.open, false)
  assert.equal(plan.highlight, false)
  assert.equal(plan.field, '')
  assert.equal(plan.dirty, false)
  assert.equal(missingFieldsButtonLabel(true), 'הסתרת שדות חסרים')

  const calls = []
  applyMissingFieldsPlan(plan, {
    setOpen: (value) => calls.push(['open', value]),
    setFocus: (value) => calls.push(['focus', value]),
    expandSecurity: () => calls.push(['expand']),
    clearMarks: () => calls.push(['clear']),
    jump: (field) => calls.push(['jump', field]),
  })
  assert.deepEqual(calls, [
    ['open', false],
    ['focus', ''],
    ['clear'],
  ])
})

test('a pending document no longer swallows the missing-fields click', () => {
  const plan = readinessClickPlan({
    open: false,
    missingFields: missing,
    unverified: 1,
    warningsBlock: true,
  })
  assert.equal(plan.kind, 'missing')
  assert.equal(plan.field, 'passportId')
  assert.equal(plan.dirty, false)

  const documentsOnly = readinessClickPlan({ missingFields: [], unverified: 1 })
  assert.equal(documentsOnly.kind, 'document')
  assert.equal(documentsOnly.dirty, false)
})

test('a collapsed security field asks to expand before the jump', () => {
  const plan = planMissingFieldJump({ field: 'communicableDisease' })
  assert.equal(plan.expandSecurity, true)
  assert.equal(plan.dirty, false)
  const doc = createDocument({
    tag: 'div',
    children: [
      { tag: 'main', overflowY: 'visible' },
      { tag: 'section', id: 'section-personal' },
    ],
  })
  assert.equal(applyMissingFieldJump(doc, 'communicableDisease').found, false)
  assert.equal(pendingDocumentTarget(doc, 'passport')?.id, 'section-personal')
})

test('missing fields are grouped under their Hebrew section', () => {
  const groups = groupMissingFields(missing)
  assert.deepEqual(groups.map((group) => group.title), ['מידע אישי', 'פרטי קשר'])
  assert.deepEqual(groups[0].items.map((item) => item.field), ['passportId', 'birthDateMonth'])
})

test('clicking a date part focuses that control and scrolls the form pane', () => {
  const doc = createDocument({
    tag: 'div',
    children: [
      {
        tag: 'main',
        overflowY: 'auto',
        scrollHeight: 2400,
        clientHeight: 600,
        rect: { top: 0, height: 600 },
        children: [
          { tag: 'div', sticky: true, rect: { top: 0, height: 56 } },
          {
            tag: 'div',
            id: 'field-birthDateDay',
            rect: { top: 980, height: 40 },
            children: [
              { tag: 'select', name: 'birthDateDay', dataField: 'birthDateDay' },
              {
                tag: 'select',
                name: 'birthDateMonth',
                dataField: 'birthDateMonth',
                rect: { top: 980, height: 40 },
              },
            ],
          },
          {
            tag: 'div',
            id: 'field-hasSocialMedia',
            children: [{ tag: 'input', type: 'radio', name: 'hasSocialMedia' }],
          },
        ],
      },
      { tag: 'div', submitBar: true, rect: { top: 640, height: 48 } },
    ],
  })

  const month = applyMissingFieldJump(doc, 'birthDateMonth')
  assert.equal(month.found, true)
  assert.equal(month.focused, 'birthDateMonth')
  const main = doc.getElementById('main-scroller')
  assert.ok(main.scrolls.length === 1)
  assert.ok(main.scrolls[0] > 400)
  assert.equal(doc.defaultView.scrolls.length, 0)
  assert.equal(doc.getElementById('field-birthDateDay').classList.contains('missing-field-target'), true)

  const hiddenRow = applyMissingFieldJump(doc, 'socialMediaAccounts.0.platform')
  assert.equal(hiddenRow.found, true)
  assert.equal(hiddenRow.focused, 'hasSocialMedia')

  clearMissingFieldMarks(doc)
  assert.equal(doc.getElementById('field-birthDateDay').classList.contains('missing-field-target'), false)
})

test('the sticky bar is one row and no longer includes step details', () => {
  const bar = readFileSync(new URL('../src/SubmitActionBar.jsx', import.meta.url), 'utf8')
  const form = readFileSync(new URL('../src/DS160IsraelForm.jsx', import.meta.url), 'utf8')
  assert.equal(bar.includes('פירוט השלבים'), false)
  assert.equal(bar.includes('הפרטים נשלחים לבדיקה'), false)
  assert.equal(bar.includes('JourneyDetails'), false)
  assert.equal(form.includes('פירוט השלבים'), false)
  assert.match(bar, /flex-nowrap/)
  assert.match(bar, /data-submit-bar/)
  assert.match(bar, /onIndicatorClick/)
  assert.match(bar, /onMissingJump/)
})

function createDocument(rootSpec) {
  const nodes = []
  function make(spec, parent) {
    const node = {
      id: spec.id || '',
      tagName: String(spec.tag || 'div').toUpperCase(),
      name: spec.name || '',
      type: spec.type || '',
      dataField: spec.dataField || '',
      submitBar: spec.submitBar === true,
      sticky: spec.sticky === true,
      disabled: false,
      className: '',
      parentElement: parent,
      children: [],
      scrollTop: 0,
      scrollHeight: spec.scrollHeight || 0,
      clientHeight: spec.clientHeight || 0,
      overflowY: spec.overflowY || 'visible',
      rect: spec.rect || { top: 0, height: 24 },
      focusCalls: [],
      scrolls: [],
      ownerDocument: null,
    }
    node.classList = {
      add(cls) { node.className = `${node.className} ${cls}`.trim() },
      remove(cls) { node.className = node.className.split(/\s+/).filter((part) => part && part !== cls).join(' ') },
      contains(cls) { return node.className.split(/\s+/).includes(cls) },
    }
    node.getAttribute = (attr) => {
      if (attr === 'name') return node.name
      if (attr === 'type') return node.type
      if (attr === 'data-field') return node.dataField
      if (attr === 'id') return node.id
      return null
    }
    node.getBoundingClientRect = () => ({
      top: node.rect.top,
      height: node.rect.height,
      bottom: node.rect.top + node.rect.height,
      left: 0,
      right: 100,
      width: 100,
    })
    node.focus = (options) => { node.focusCalls.push(options || {}) }
    node.scrollTo = ({ top }) => { node.scrolls.push(top); node.scrollTop = top }
    node.closest = (selector) => {
      let current = node
      while (current) {
        if (selector === 'main' && current.tagName === 'MAIN') return current
        if (selector === '[id^="field-"]' && current.id.startsWith('field-')) return current
        current = current.parentElement
      }
      return null
    }
    node.querySelector = (selector) => find(node, selector, false)
    node.querySelectorAll = (selector) => collect(node, selector, false)
    if (spec.children) {
      for (const child of spec.children) node.children.push(make(child, node))
    }
    nodes.push(node)
    return node
  }

  function matches(node, selector) {
    if (selector === '.missing-field-target') return node.classList.contains('missing-field-target')
    if (selector === '[data-submit-bar]') return node.submitBar
    if (selector === '[data-form-sticky]') return node.sticky
    if (selector === 'input, select, textarea') return ['INPUT', 'SELECT', 'TEXTAREA'].includes(node.tagName)
    const data = /^\[data-field="([\s\S]*)"\]$/.exec(selector)
    if (data) return node.dataField === data[1]
    const named = /^\[name="([\s\S]*)"\]$/.exec(selector)
    if (named) return node.name === named[1]
    return false
  }
  function find(scope, selector, includeSelf) {
    if (includeSelf && matches(scope, selector)) return scope
    for (const child of scope.children) {
      const found = find(child, selector, true)
      if (found) return found
    }
    return null
  }
  function collect(scope, selector, includeSelf) {
    const list = []
    if (includeSelf && matches(scope, selector)) list.push(scope)
    for (const child of scope.children) list.push(...collect(child, selector, true))
    return list
  }

  const root = make(rootSpec, null)
  const main = nodes.find((node) => node.tagName === 'MAIN')
  if (main && !main.id) main.id = 'main-scroller'
  const doc = {
    body: root,
    documentElement: root,
    getElementById(id) {
      return nodes.find((node) => node.id === id) || null
    },
    querySelector: (selector) => find(root, selector, true),
    querySelectorAll: (selector) => collect(root, selector, true),
    defaultView: {
      scrollY: 0,
      innerHeight: 800,
      scrolls: [],
      scrollTo({ top }) { this.scrolls.push(top); this.scrollY = top },
      getComputedStyle(node) { return { overflowY: node.overflowY, overflow: node.overflowY } },
      matchMedia() { return { matches: false } },
    },
  }
  for (const node of nodes) node.ownerDocument = doc
  return doc
}
