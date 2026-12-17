import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { handleMondayWebhook } from '../lib/mondayWebhook.js'

const SECRET = 'super-secret-value-do-not-log'
const TOKEN = 'monday-token-do-not-log'
const TRIGGER = 'נמכר-פתיחת בקשה'

function memoryFormStore() {
  const forms = []
  const claims = new Set()
  return {
    forms,
    async getByMondayItemId(itemId) {
      const found = forms.find((form) => form.mondayItemId === String(itemId))
      return found ? { ...found, alreadyExisted: true } : null
    },
    async createForm(spec) {
      const id = String(spec.mondayItemId)
      if (claims.has(id)) {
        const found = forms.find((form) => form.mondayItemId === id)
        if (found) return { ...found, alreadyExisted: true }
        const err = new Error('in progress')
        err.code = 'ALREADY_EXISTS'
        throw err
      }
      claims.add(id)
      const form = {
        formId: crypto.randomUUID(),
        name: spec.name,
        familyShell: spec.familyShell === true,
        mondayItemId: id,
        mondayItemUrl: spec.mondayItemUrl || '',
        mondayParentItemId: spec.mondayParentItemId || '',
        mondayParentItemUrl: spec.mondayParentItemUrl || '',
        mondayBoardId: spec.mondayBoardId || '',
        parentFormId: spec.parentFormId || '',
        phoneCountryCode: spec.phoneCountryCode || '',
        phoneNumber: spec.phoneNumber || '',
        email: spec.email || '',
        alreadyExisted: false,
      }
      forms.push(form)
      return form
    },
  }
}

function env(extra = {}) {
  return {
    MONDAY_WEBHOOK_SECRET: SECRET,
    MONDAY_API_TOKEN: TOKEN,
    MONDAY_TRIGGER_STATUS: TRIGGER,
    ...extra,
  }
}

function request(body, { secret = SECRET, headers = {} } = {}) {
  return {
    method: 'POST',
    url: `/api/monday/webhook?secret=${encodeURIComponent(secret)}`,
    headers,
    body,
  }
}

function itemResponse(item) {
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ data: { items: item ? [item] : [] } })
    },
  }
}

function singleItem(overrides = {}) {
  return {
    id: '501',
    name: 'ספיר ארביט',
    url: 'https://jvisa-team.monday.com/boards/3605765330/pulses/501',
    state: 'active',
    board: { id: '3605765330' },
    parent_item: null,
    subitems: [],
    ...overrides,
  }
}

async function post(body, { store = memoryFormStore(), item, fetchImpl, extraEnv, secret, headers } = {}) {
  const calls = []
  const fetchMock = fetchImpl || (async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body })
    return itemResponse(item === undefined ? singleItem() : item)
  })
  const result = await handleMondayWebhook(request(body, { secret, headers }), {
    env: env(extraEnv),
    store,
    fetchImpl: fetchMock,
  })
  return { ...result, store, calls }
}

function statusEvent(extra = {}) {
  return {
    event: {
      boardId: 3605765330,
      pulseId: 501,
      columnId: 'status',
      value: { label: { text: TRIGGER } },
      ...extra,
    },
  }
}

test('a base64 secret keeps its plus signs and trailing equals', async () => {
  const secret = 'AbE9kd+abc/def='
  const result = await handleMondayWebhook({
    method: 'POST',
    url: `/api/monday/webhook?secret=${secret}`,
    body: { challenge: 'abc' },
  }, {
    env: env({ MONDAY_WEBHOOK_SECRET: secret }),
    store: memoryFormStore(),
    fetchImpl: async () => itemResponse(singleItem()),
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json, { challenge: 'abc' })
})

test('challenge with a valid secret is echoed', async () => {
  const { status, json, calls } = await post({ challenge: 'abc' })
  assert.equal(status, 200)
  assert.deepEqual(json, { challenge: 'abc' })
  assert.equal(calls.length, 0)
})

test('a wrong or missing secret is rejected for the challenge and for events', async () => {
  const wrong = await post({ challenge: 'abc' }, { secret: 'nope' })
  const missing = await handleMondayWebhook(
    { method: 'POST', url: '/api/monday/webhook', body: statusEvent() },
    { env: env(), store: memoryFormStore(), fetchImpl: async () => itemResponse(singleItem()) },
  )
  assert.equal(wrong.status, 401)
  assert.equal(missing.status, 401)
  assert.equal(wrong.calls.length, 0)
})

test('a different status label is ignored and does not call monday', async () => {
  const { status, json, calls, store } = await post(statusEvent({
    value: { label: { text: 'Follow up' } },
  }))
  assert.equal(status, 200)
  assert.equal(json.ignored, 'status_mismatch')
  assert.equal(calls.length, 0)
  assert.equal(store.forms.length, 0)
})

test('the trigger matches surrounding spaces and unicode normalization', async () => {
  const spaced = await post(statusEvent({ value: { label: { text: `  ${TRIGGER}  ` } } }), {
    item: singleItem(),
  })
  assert.equal(spaced.status, 200)
  assert.equal(spaced.json.created, 1)

  const cafe = await post(statusEvent({ value: { label: { text: 'Cafe\u0301' } } }), {
    extraEnv: { MONDAY_TRIGGER_STATUS: 'Café' },
    item: singleItem({ id: '502', name: 'דנה כהן' }),
  })
  assert.equal(cafe.json.created, 1)
})

test('clearing the status is ignored', async () => {
  const { status, json, calls } = await post(statusEvent({ value: null }))
  assert.equal(status, 200)
  assert.equal(json.ignored, 'status_cleared')
  assert.equal(calls.length, 0)
})

test('a single item copies its phone and email onto the new form', async () => {
  const item = singleItem({
    column_values: [
      { id: 'phone', text: '+972 50-123-4567', value: JSON.stringify({ phone: '0501234567', countryShortName: 'IL' }) },
      { id: 'email', text: 'sapir@example.com', value: JSON.stringify({ email: 'sapir@example.com', text: 'sapir@example.com' }) },
    ],
  })
  const { status, json, store, calls } = await post(statusEvent(), { item })
  const body = JSON.parse(calls[0].body)
  assert.equal(status, 200)
  assert.equal(json.created, 1)
  assert.deepEqual(body.variables.columnIds, ['phone', 'email'])
  assert.equal(store.forms[0].phoneCountryCode, '972')
  assert.equal(store.forms[0].phoneNumber, '501234567')
  assert.equal(store.forms[0].email, 'sapir@example.com')
  assert.equal(body.query.includes('subitems'), true)
  assert.equal(body.query.includes('column_values(ids: $columnIds)'), true)
})

test('a family copies the parent contact only onto the parent form', async () => {
  const item = singleItem({
    id: '800',
    name: 'משפחת ארביט',
    url: 'https://jvisa-team.monday.com/boards/3605765330/pulses/800',
    column_values: [
      { id: 'phone', text: '972501112233', value: JSON.stringify({ phone: '972501112233', countryShortName: 'IL' }) },
      { id: 'email', text: 'family@example.com', value: JSON.stringify({ email: 'family@example.com', text: 'family@example.com' }) },
    ],
    subitems: [
      { id: '801', name: 'ספיר ארביט', url: 'https://example.com/801', state: 'active', board: { id: '9' } },
    ],
  })
  const { store } = await post(statusEvent({ pulseId: 800 }), { item })
  const parent = store.forms.find((form) => form.familyShell)
  const child = store.forms.find((form) => !form.familyShell)
  assert.equal(parent.phoneNumber, '501112233')
  assert.equal(parent.email, 'family@example.com')
  assert.equal(child.phoneNumber, '')
  assert.equal(child.email, '')
})

test('a single item creates one form with its name, id and url', async () => {
  const item = singleItem()
  const { status, json, store } = await post(statusEvent(), { item })
  assert.equal(status, 200)
  assert.equal(json.created, 1)
  assert.equal(store.forms.length, 1)
  assert.equal(store.forms[0].name, 'ספיר ארביט')
  assert.equal(store.forms[0].mondayItemId, '501')
  assert.equal(store.forms[0].mondayItemUrl, item.url)
  assert.equal(store.forms[0].familyShell, false)
  assert.equal(store.forms[0].mondayParentItemId, '')
})

test('a family creates one shell and one form per subitem', async () => {
  const item = singleItem({
    id: '800',
    name: 'משפחת ארביט',
    url: 'https://jvisa-team.monday.com/boards/3605765330/pulses/800',
    subitems: [
      { id: '801', name: 'ספיר ארביט', url: 'https://example.com/801', state: 'active', board: { id: '9' } },
      { id: '802', name: 'דן ארביט', url: 'https://example.com/802', state: 'active', board: { id: '9' } },
      { id: '803', name: 'נועה ארביט', url: 'https://example.com/803', state: 'archived', board: { id: '9' } },
      { id: '804', name: 'רון ארביט', url: 'https://example.com/804', state: 'active', board: { id: '9' } },
    ],
  })
  const { json, store } = await post(statusEvent({ pulseId: 800 }), { item })
  const people = store.forms.filter((form) => !form.familyShell)
  assert.equal(json.family, true)
  assert.equal(json.created, 3)
  assert.deepEqual(people.map((form) => form.name), ['ספיר ארביט', 'דן ארביט', 'רון ארביט'])
  assert.equal(store.forms[0].familyShell, true)
  assert.equal(store.forms[0].name, 'משפחת ארביט')
  for (const form of people) {
    assert.equal(form.parentFormId, store.forms[0].formId)
    assert.equal(form.mondayParentItemId, '800')
    assert.equal(form.mondayParentItemUrl, item.url)
    assert.equal(form.mondayItemUrl, `https://example.com/${form.mondayItemId}`)
  }
})

test('the same event twice does not create another form', async () => {
  const store = memoryFormStore()
  const item = singleItem()
  await post(statusEvent(), { store, item })
  const second = await post(statusEvent(), { store, item })
  assert.equal(second.json.created, 0)
  assert.equal(second.json.duplicates, 1)
  assert.equal(store.forms.length, 1)
})

test('a family retrigger creates only the new subitem', async () => {
  const store = memoryFormStore()
  const base = {
    id: '800',
    name: 'משפחת ארביט',
    url: 'https://example.com/800',
    state: 'active',
    board: { id: '3605765330' },
    parent_item: null,
  }
  await post(statusEvent({ pulseId: 800 }), {
    store,
    item: {
      ...base,
      subitems: [
        { id: '801', name: 'ספיר ארביט', url: 'https://example.com/801', state: 'active' },
      ],
    },
  })
  const second = await post(statusEvent({ pulseId: 800 }), {
    store,
    item: {
      ...base,
      subitems: [
        { id: '801', name: 'ספיר ארביט', url: 'https://example.com/801', state: 'active' },
        { id: '802', name: 'דן ארביט', url: 'https://example.com/802', state: 'active' },
      ],
    },
  })
  assert.equal(second.json.created, 1)
  assert.equal(store.forms.filter((form) => !form.familyShell).length, 2)
  assert.equal(store.forms.filter((form) => form.familyShell).length, 1)
})

test('two concurrent events create one form', async () => {
  const store = memoryFormStore()
  const item = singleItem()
  const fetchImpl = async () => itemResponse(item)
  const [first, second] = await Promise.all([
    post(statusEvent(), { store, fetchImpl }),
    post(statusEvent(), { store, fetchImpl }),
  ])
  assert.equal(store.forms.length, 1)
  assert.equal(first.json.created + second.json.created, 1)
})

test('a monday API error retries and a missing item does not', async () => {
  const failed = await post(statusEvent(), {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ errors: [{ message: 'Complexity budget exhausted', extensions: { retry_in_seconds: 30 } }] })
      },
    }),
  })
  assert.equal(failed.status, 500)
  assert.equal(failed.store.forms.length, 0)

  const missing = await post(statusEvent(), { item: null })
  assert.equal(missing.status, 200)
  assert.equal(missing.json.ok, false)
  assert.equal(missing.json.error, 'item_not_found')
})

test('another board is ignored when MONDAY_BOARD_ID is set', async () => {
  const { status, json, calls } = await post(statusEvent({ boardId: 1771812698 }), {
    extraEnv: { MONDAY_BOARD_ID: '3605765330' },
  })
  assert.equal(status, 200)
  assert.equal(json.ignored, 'board_mismatch')
  assert.equal(calls.length, 0)
})

test('logs do not include the webhook secret or the api token', async () => {
  const lines = []
  const original = console.log
  console.log = (...args) => {
    lines.push(args.map((part) => String(part)).join(' '))
  }
  try {
    await post({ challenge: 'test123' })
    await post(statusEvent({ value: { label: { text: 'Follow up' } } }))
    await post(statusEvent(), {
      fetchImpl: async () => ({
        ok: false,
        status: 500,
        async text() {
          return JSON.stringify({ errors: [{ message: 'temporary' }] })
        },
      }),
    })
  } finally {
    console.log = original
  }
  const text = lines.join('\n')
  assert.equal(text.includes(SECRET), false)
  assert.equal(text.includes(TOKEN), false)
  assert.match(text, /monday_challenge/)
  assert.match(text, /monday_ignored/)
  assert.match(text, /monday_error/)
})

test('a subitem trigger and an empty name do not create forms', async () => {
  const sub = await post(statusEvent(), {
    item: singleItem({ parent_item: { id: '1', name: 'משפחת ארביט', url: 'https://example.com/1' } }),
  })
  assert.equal(sub.json.ignored, 'subitem')
  assert.equal(sub.store.forms.length, 0)

  const empty = await post(statusEvent(), { item: singleItem({ name: '   ' }) })
  assert.equal(empty.status, 200)
  assert.equal(empty.json.error, 'empty_name')
})

test('name_prefix mode treats only משפחת items as families', async () => {
  const store = memoryFormStore()
  const person = await post(statusEvent(), {
    store,
    extraEnv: { MONDAY_FAMILY_DETECTION: 'name_prefix' },
    item: singleItem({
      subitems: [{ id: '901', name: 'ילד', url: 'https://example.com/901', state: 'active' }],
    }),
  })
  assert.equal(person.json.family, false)
  assert.equal(store.forms.length, 1)

  const family = await post(statusEvent({ pulseId: 800 }), {
    store,
    extraEnv: { MONDAY_FAMILY_DETECTION: 'name_prefix' },
    item: singleItem({
      id: '800',
      name: 'משפחת ארביט',
      subitems: [{ id: '801', name: 'ספיר ארביט', url: 'https://example.com/801', state: 'active' }],
    }),
  })
  assert.equal(family.json.family, true)
  assert.equal(family.json.created, 1)
})
