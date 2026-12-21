import assert from 'node:assert/strict'
import test from 'node:test'

import { sendPdfToMonday } from '../api/monday.js'

if (typeof globalThis.File === 'undefined') {
  globalThis.File = class File extends Blob {
    constructor(bits, name, options) {
      super(bits, options)
      this.name = name
    }
  }
}

const PDF = Buffer.from('%PDF-1.4\n').toString('base64')

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify(body)
    },
  }
}

test('a missed phone and email lookup skips Monday and does not create a card', async () => {
  const queries = []
  const original = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init.body))
    queries.push(body.query)
    return jsonResponse({ data: { items_page_by_column_values: { items: [] } } })
  }
  try {
    const result = await sendPdfToMonday({
      apiToken: 'token',
      boardId: '9',
      applicantName: 'Nira Biton',
      pdfBase64: PDF,
      phone: '+972525067848',
      email: 'nira@example.com',
      phoneColumnId: 'phone',
      emailColumnId: 'email',
      groupId: 'topics',
      status: 'New',
    })
    assert.deepEqual(result, {
      success: false,
      skipped: true,
      code: 'MONDAY_ITEM_NOT_FOUND',
      error: 'No existing Monday card found',
    })
    assert.equal(queries.some((query) => query.includes('create_item')), false)
    assert.equal(queries.length, 2)
  } finally {
    globalThis.fetch = original
  }
})

test('a found card posts a new update and file on every upload', async () => {
  const queries = []
  let files = 0
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/v2/file')) {
      files += 1
      return jsonResponse({
        data: { add_file_to_update: { id: `file-${files}`, name: 'nira.pdf' } },
      })
    }
    const body = JSON.parse(String(init.body))
    queries.push(body.query)
    if (body.query.includes('create_update')) {
      return jsonResponse({ data: { create_update: { id: String(80 + queries.length) } } })
    }
    return jsonResponse({ data: { items: [{ updates: [] }] } })
  }
  try {
    const first = await sendPdfToMonday({
      apiToken: 'token',
      boardId: '9',
      pdfBase64: PDF,
      mondayItemId: '555001',
      fileName: 'nira_biton_ds160-confirmation.pdf',
    })
    const second = await sendPdfToMonday({
      apiToken: 'token',
      boardId: '9',
      pdfBase64: PDF,
      mondayItemId: '555001',
      fileName: 'nira_biton_ds160-confirmation.pdf',
    })
    assert.equal(first.success, true)
    assert.equal(first.isNew, false)
    assert.equal(first.itemId, '555001')
    assert.equal(second.success, true)
    assert.equal(second.itemId, '555001')
    assert.equal(queries.filter((query) => query.includes('create_update')).length, 2)
    assert.equal(queries.some((query) => query.includes('create_item')), false)
    assert.equal(files, 2)
  } finally {
    globalThis.fetch = original
  }
})
