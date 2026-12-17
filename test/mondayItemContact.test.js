import assert from 'node:assert/strict'
import test from 'node:test'

import { contactFieldsForForm, contactFromMondayItem } from '../lib/mondayItemContact.js'

test('an Israeli phone column splits into the form country code and local number', () => {
  const contact = contactFromMondayItem({
    column_values: [
      { id: 'phone', text: '+972 50-123-4567', value: JSON.stringify({ phone: '0501234567', countryShortName: 'IL' }) },
      { id: 'email', text: 'a@example.com', value: JSON.stringify({ email: 'a@example.com', text: 'a@example.com' }) },
    ],
  })
  assert.deepEqual(contactFieldsForForm(contact), {
    phoneCountryCode: '972',
    phoneNumber: '501234567',
    email: 'a@example.com',
  })
})

test('a full international phone is not prefixed twice', () => {
  const contact = contactFromMondayItem({
    column_values: [
      { id: 'phone', text: '972538055645', value: JSON.stringify({ phone: '972538055645', countryShortName: 'IL' }) },
    ],
  })
  assert.equal(contact.phoneCountryCode, '972')
  assert.equal(contact.phoneNumber, '538055645')
})

test('a missing or invalid email is left off the form', () => {
  const contact = contactFromMondayItem({
    column_values: [
      { id: 'email', text: 'not-an-email', value: JSON.stringify({ email: 'not-an-email', text: 'not-an-email' }) },
    ],
  })
  assert.deepEqual(contactFieldsForForm(contact), {})
})

test('subitem columns are not read', () => {
  const contact = contactFromMondayItem({
    column_values: [],
    subitems: [
      {
        column_values: [
          { id: 'phone', text: '0501111111', value: JSON.stringify({ phone: '0501111111', countryShortName: 'IL' }) },
          { id: 'email', text: 'child@example.com', value: JSON.stringify({ email: 'child@example.com' }) },
        ],
      },
    ],
  })
  assert.deepEqual(contactFieldsForForm(contact), {})
})
