import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatMoneyDisplay,
  moneyCaretIndex,
  stripMoneyCommasInTranslatedText,
  stripMoneyFields,
  stripMoneySeparators,
  translationCopiesForPdfAndAutofill,
} from '../lib/moneyDisplay.js'

test('display commas are grouped and storage strips them', () => {
  assert.equal(formatMoneyDisplay('15000'), '15,000')
  assert.equal(formatMoneyDisplay('15,000'), '15,000')
  assert.equal(formatMoneyDisplay('15000.50'), '15,000.50')
  assert.equal(formatMoneyDisplay('1234.5678'), '1,234.5678')
  assert.equal(formatMoneyDisplay(''), '')
  assert.equal(stripMoneySeparators('15,000'), '15000')
  assert.equal(stripMoneySeparators('15,000 NIS'), '15000 NIS')
})

test('caret stays on the same digit after commas are inserted', () => {
  assert.equal(moneyCaretIndex('15,000', 0), 0)
  assert.equal(moneyCaretIndex('15,000', 2), 2)
  assert.equal(moneyCaretIndex('15,000', 5), 6)
  assert.equal(moneyCaretIndex('150,000', 3), 3)
})

test('saved money fields and the salary translation line drop commas', () => {
  const data = stripMoneyFields({
    monthlySalaryGross: '18,500',
    studentMonthlyIncome: '2,000.5',
    employerName: 'Acme, Ltd',
  })
  assert.equal(data.monthlySalaryGross, '18500')
  assert.equal(data.studentMonthlyIncome, '2000.5')
  assert.equal(data.employerName, 'Acme, Ltd')

  assert.equal(
    stripMoneyCommasInTranslatedText('Monthly Salary: 18,500\nEmployer Name: Acme, Ltd'),
    'Monthly Salary: 18500\nEmployer Name: Acme, Ltd',
  )
  assert.equal(
    stripMoneyCommasInTranslatedText('* Monthly Salary: N/A'),
    '* Monthly Salary: N/A',
  )
})

test('the PDF copy keeps money commas and the autofill copy strips them', () => {
  const { reviewForPdf, reviewForAutofill } = translationCopiesForPdfAndAutofill(
    'Monthly Salary: 15,000\nEmployer Name: Acme, Ltd',
  )
  assert.equal(reviewForPdf, 'Monthly Salary: 15,000\nEmployer Name: Acme, Ltd')
  assert.equal(reviewForAutofill, 'Monthly Salary: 15000\nEmployer Name: Acme, Ltd')
})
