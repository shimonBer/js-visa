import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeReadListMode } from '../lib/readListFlags.js'
import { mergeListedForm } from '../lib/formListMerge.js'
import { diffListResponses, scheduleListCompare } from '../lib/listProjection.js'
import { readFileSync } from 'node:fs'
import { parseListEntry } from '../lib/formListParse.js'

test('readListFromDb stays off unless the value is compare or true', () => {
  assert.equal(normalizeReadListMode(undefined), 'off')
  assert.equal(normalizeReadListMode(false), 'off')
  assert.equal(normalizeReadListMode('compare'), 'compare')
  assert.equal(normalizeReadListMode(true), 'db')
  assert.equal(normalizeReadListMode('true'), 'db')
})

test('list rows keep duplicate pathnames and the same status fields', () => {
  const status = {
    displayName: 'עדיה רחל',
    isComplete: true,
    fillStatus: 'draft',
    parentId: '',
    groupName: 'משפחה',
  }
  const first = mergeListedForm({
    pathname: 'forms/עדיה_רחל_fc827dc4-e065-45ec-a850-5c83c7205c54.json',
    displayName: 'עדיה רחל',
    formId: 'fc827dc4-e065-45ec-a850-5c83c7205c54',
    uploadedAt: '2026-01-01T00:00:00.000Z',
    size: 10,
  }, status)
  const second = mergeListedForm({
    pathname: 'forms/copy_fc827dc4-e065-45ec-a850-5c83c7205c54.json',
    displayName: 'copy',
    formId: 'fc827dc4-e065-45ec-a850-5c83c7205c54',
    uploadedAt: '2026-01-02T00:00:00.000Z',
    size: 11,
  }, status)
  assert.equal(first.groupName, 'משפחה')
  assert.equal(second.pathname.startsWith('forms/copy_'), true)
  assert.equal(parseListEntry(first.pathname).formId, parseListEntry(second.pathname).formId)
  const diffs = diffListResponses({ forms: [first, second] }, { forms: [first] })
  assert.equal(diffs.some((row) => row.fields.includes('missingInDb') || row.fields.includes('forms.length')), true)
})

test('fillStatus compare uses the API body and does not invent a formId field', () => {
  const source = readFileSync(new URL('../lib/listProjection.js', import.meta.url), 'utf8')
  assert.equal(source.includes("{ formId, ...(body || {}) }"), false)
  assert.equal(typeof scheduleListCompare, 'function')
})
