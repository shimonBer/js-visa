import assert from 'node:assert/strict'
import test from 'node:test'

import {
  assignGroupTab,
  buildFormRows,
  canBeParent,
  formsMatchingQuery,
  sharedSurname,
} from '../src/lib/leadGroups.js'

const family = [
  { pathname: 'a', formId: 'parent', displayName: 'מנאר אסלאן', parentId: '', isComplete: true, fillStatus: 'sent_to_monday' },
  { pathname: 'b', formId: 'child', displayName: 'עמי אסלאן', parentId: 'parent', isComplete: false, fillStatus: 'draft' },
  { pathname: 'c', formId: 'other', displayName: 'דנה כהן', parentId: '', isComplete: true, fillStatus: 'draft' },
]

test('a family stays together on the incomplete tab until everyone is complete', () => {
  assert.equal(assignGroupTab(family[0], family), 'incomplete')
  assert.equal(assignGroupTab(family[1], family), 'incomplete')
  assert.equal(assignGroupTab(family[2], family), 'completed')
})

test('a parent and its linked forms become one stack', () => {
  const rows = buildFormRows(family)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].type, 'group')
  assert.equal(rows[0].parentId, 'parent')
  assert.deepEqual(rows[0].members.map((form) => form.pathname), ['a', 'b'])
  assert.equal(rows[0].surname, 'אסלאן')
  assert.equal(rows[0].mondaySent, 1)
  assert.equal(rows[1].type, 'single')
})

test('searching one member keeps the rest of the family', () => {
  const visible = formsMatchingQuery(family, [family[1]])
  assert.deepEqual(visible.map((form) => form.pathname), ['a', 'b'])
})

test('a linked form cannot head another group', () => {
  const withGrandchild = [
    ...family,
    { pathname: 'g', formId: 'grand', displayName: 'נועה אסלאן', parentId: 'child', isComplete: false, fillStatus: 'draft' },
  ]
  assert.equal(canBeParent(withGrandchild[1]), false)
  assert.equal(canBeParent(withGrandchild[0]), true)
  const rows = buildFormRows(withGrandchild)
  const group = rows.find((row) => row.type === 'group')
  assert.deepEqual(group.members.map((form) => form.formId), ['parent', 'child'])
  assert.equal(rows.some((row) => row.type === 'single' && row.form.formId === 'grand'), true)
})

test('different surnames do not invent a family name', () => {
  assert.equal(sharedSurname([
    { displayName: 'מנאר אסלאן' },
    { displayName: 'עמי כהן' },
  ]), '')
})
