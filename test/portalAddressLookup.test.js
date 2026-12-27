import assert from 'node:assert/strict'
import test from 'node:test'

import { handlePortalAddressLookup } from '../lib/portalAddressLookup.js'
import {
  institutionLookupKey,
  institutionLookupPatch,
  postalLookupKey,
  postalStillEmpty,
  streetStillEmpty,
} from '../src/lib/portalAddressLookup.js'

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = String(payload ?? '') },
  }
}

test('the lookup endpoint never returns the OpenAI key', async () => {
  const res = mockRes()
  await handlePortalAddressLookup(
    {
      method: 'POST',
      body: { kind: 'institution', name: 'Ort Ironi D', city: 'Modiin', country: 'Israel' },
    },
    res,
    {
      apiKey: 'secret-key-must-not-leak',
      lookupInstitution: async () => ({ street: 'Emek Harod 9', source: 'lookup', found: true }),
    },
  )
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.includes('secret-key-must-not-leak'), false)
  assert.deepEqual(JSON.parse(res.body), {
    street: 'Emek Harod 9',
    city: '',
    postalCode: '',
    source: 'lookup',
    found: true,
  })
})

test('a postal lookup request ignores employer and preparer fields', async () => {
  const seen = []
  const res = mockRes()
  await handlePortalAddressLookup(
    {
      method: 'POST',
      body: {
        kind: 'postal',
        field: 'addressZip',
        street: 'HaGalil',
        city: 'Granot',
        country: 'Israel',
        employerZip: '2220527',
        employerCity: 'Nahariya',
      },
    },
    res,
    {
      apiKey: 'key',
      lookupPostal: async (data, field) => {
        seen.push({ data, field })
        return { postalCode: '1234567', source: 'lookup', found: true }
      },
    },
  )
  assert.equal(JSON.parse(res.body).postalCode, '1234567')
  assert.equal(seen[0].field, 'addressZip')
  assert.equal(seen[0].data.addressStreet, 'HaGalil')
  assert.equal(seen[0].data.addressCity, 'Granot')
  assert.equal(seen[0].data.employerZip, undefined)
  assert.equal(seen[0].data.employerCity, undefined)
})

test('a lookup can fill an empty street and city, and leaves a typed street', () => {
  assert.deepEqual(
    institutionLookupPatch({
      currentStreet: '',
      currentCity: '',
      previousStreet: '',
      result: { street: 'Ramat Aviv', city: 'Tel Aviv', postalCode: '6997801', source: 'lookup' },
    }),
    { street: 'Ramat Aviv', city: 'Tel Aviv', postalCode: '6997801' },
  )
  assert.deepEqual(
    institutionLookupPatch({
      currentStreet: 'Herzl 1',
      currentCity: 'Haifa',
      currentPostal: '1234567',
      previousStreet: '',
      result: { street: 'Other 2', city: 'Haifa', postalCode: '9999999' },
    }),
    { street: '', city: '', postalCode: '' },
  )
  assert.equal(
    institutionLookupPatch({
      currentStreet: 'Ramat Aviv',
      currentCity: 'Tel Aviv',
      previousStreet: 'Ramat Aviv',
      result: { street: 'Chaim Levanon 55', city: 'Tel Aviv' },
    }).street,
    'Chaim Levanon 55',
  )
})

test('typed streets and postal codes stay in place', () => {
  assert.equal(streetStillEmpty(''), true)
  assert.equal(streetStillEmpty('Herzl 1'), false)
  assert.equal(postalStillEmpty(''), true)
  assert.equal(postalStillEmpty('6473214'), false)
})

test('the same institution input is one lookup key', () => {
  assert.equal(
    institutionLookupKey({ name: 'Ort', city: 'Modiin', country: 'Israel' }),
    institutionLookupKey({ name: 'Ort', city: 'Modiin', country: 'Israel' }),
  )
  assert.notEqual(
    postalLookupKey({ field: 'addressZip', street: 'HaGalil', city: 'Granot' }),
    postalLookupKey({ field: 'mailingZip', street: 'HaGalil', city: 'Granot' }),
  )
})
