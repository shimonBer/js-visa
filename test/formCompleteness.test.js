import assert from 'node:assert/strict'
import test from 'node:test'

import { calculateCompleteness } from '../src/lib/formCompleteness.js'

function missing(data) {
  return calculateCompleteness(data).missingFields.map((item) => item.field)
}

test('no exact lodging address and no US contact are not missing fields', () => {
  const fields = missing({
    specificTravelPlans: 'no',
    hasExactAccommodationAddress: 'no',
    accommodationCity: 'New York',
    accommodationState: 'NY',
    hasUSContact: 'no',
  })
  for (const field of [
    'accommodationStreet1',
    'contactRelationship',
    'contactStreet',
    'contactCity',
    'contactState',
    'contactPhone',
    'contactEmail',
    'contactSurnames',
  ]) {
    assert.equal(fields.includes(field), false, field)
  }
})

test('an exact lodging address and a US contact stay required', () => {
  const fields = missing({
    specificTravelPlans: 'no',
    hasExactAccommodationAddress: 'yes',
    hasUSContact: 'yes',
  })
  for (const field of [
    'accommodationStreet1',
    'contactRelationship',
    'contactStreet',
    'contactCity',
    'contactState',
    'contactPhone',
    'contactEmail',
  ]) {
    assert.equal(fields.includes(field), true, field)
  }
})
