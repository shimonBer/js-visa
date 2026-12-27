import assert from 'node:assert/strict'
import test from 'node:test'

import { submittedPdfUpdateIdsToReplace } from '../api/monday.js'
import {
  contactFromFormData,
  contactFromReview,
  portalMondayLink,
  submittedPdfUpdateBody,
  uploadGrokPdfToMonday,
} from '../lib/grokMondayUpload.js'
import { canonicalMondayLink, mondayContactForMember, mondayItemIdForSave, mondayPostLink } from '../lib/mondayTarget.js'

const REVIEW = `
Surname: BITON
Given Name: NIRA
Primary Phone Number: +972 52-506-7848
Email Address: nira@example.com
Email Address: DOES NOT APPLY
`

test('review contact uses the applicant phone and the first email', () => {
  const contact = contactFromReview(REVIEW)
  assert.equal(contact.phone, '972525067848')
  assert.equal(contact.email, 'nira@example.com')
  assert.equal(contact.applicantName, 'NIRA BITON')
})

test('form contact wins the same fields the translation upload sends', () => {
  const contact = contactFromFormData({
    phoneCountryCode: '+972',
    phoneNumber: '525067848',
    email: 'nira@example.com',
    firstNameEnglish: 'Nira',
    lastNameEnglish: 'Biton',
    mondayItemId: '123',
    mondayDs160PdfKeys: 'form-1/nira_biton_ds160-confirmation.pdf\n',
  })
  assert.equal(contact.phone, '972525067848')
  assert.equal(contact.email, 'nira@example.com')
  assert.equal(contact.applicantName, 'Nira Biton')
  assert.deepEqual(contact.uploadedKeys, ['form-1/nira_biton_ds160-confirmation.pdf'])
})

test('a family member uploads Monday files to the parent item', () => {
  const child = {
    parentId: 'parent',
    phoneCountryCode: '+972',
    phoneNumber: '501111111',
    email: 'child@example.com',
    mondayItemId: 'child-card',
    mondayParentItemId: 'leader-card',
    mondayDs160PdfKeys: 'child/file.pdf',
  }
  const leader = {
    phoneCountryCode: '+972',
    phoneNumber: '502222222',
    email: 'leader@example.com',
    mondayItemId: 'leader-card',
  }
  const routed = mondayContactForMember(child, leader)
  assert.equal(routed.routedToLeader, true)
  assert.equal(routed.mondayItemId, 'leader-card')
  assert.equal(routed.phone, '972502222222')
  assert.equal(routed.email, 'leader@example.com')
  assert.deepEqual(routed.uploadedKeys, ['child/file.pdf'])

  const inherited = mondayContactForMember({ ...child, mondayItemId: '', mondayParentItemId: '' }, leader)
  assert.equal(inherited.routedToLeader, true)
  assert.equal(inherited.mondayItemId, 'leader-card')

  const alone = mondayContactForMember({ ...child, parentId: '' }, null)
  assert.equal(alone.routedToLeader, false)
  assert.equal(alone.mondayItemId, 'child-card')
})

test('an applicant keeps its own Monday item id', () => {
  assert.equal(mondayItemIdForSave('child-card', 'leader-card', true), 'child-card')
  assert.equal(mondayItemIdForSave('', 'leader-card', true), 'leader-card')
  assert.equal(mondayItemIdForSave('own-card', '', false), 'own-card')
})

test('a portal pulse URL wins over a stale monday item id', () => {
  const link = canonicalMondayLink({
    formData: { mondayItemId: 'stale-id' },
    statusRow: {
      mondayItemId: 'also-stale',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/555001',
    },
  })
  assert.equal(link.mondayItemId, '555001')
  assert.equal(link.mondayItemUrl, 'https://jvisa-team.monday.com/boards/9/pulses/555001')
})

test('a family member posts to the stored parent pulse, not the subitem', () => {
  const link = canonicalMondayLink({
    formData: {
      parentId: 'parent',
      mondayItemId: 'leader-card',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
    },
    statusRow: { mondayItemId: 'leader-card' },
  })
  assert.equal(link.mondayItemId, '777')
  const posted = mondayPostLink({
    formData: {
      parentId: 'parent',
      mondayItemId: '777',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
      mondayParentItemId: '100',
      mondayParentItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100',
    },
  })
  assert.equal(posted.mondayItemId, '100')
  const routed = mondayContactForMember(
    {
      parentId: 'parent',
      mondayItemId: '777',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
    },
    { mondayItemId: '100', mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100' },
  )
  assert.equal(routed.routedToLeader, true)
  assert.equal(routed.mondayItemId, '100')
})

test('a family member without a recoverable parent card is left unlinked', () => {
  const posted = mondayPostLink({
    formData: {
      parentId: 'parent',
      mondayItemId: '777',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
    },
  })
  assert.equal(posted.mondayItemId, '')
  const routed = mondayContactForMember(
    {
      parentId: 'parent',
      mondayItemId: '777',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
    },
    null,
  )
  assert.equal(routed.leaderMissing, true)
  assert.equal(routed.mondayItemId, '')
})

test('an unlinked form has no Monday card to attach to', () => {
  const link = canonicalMondayLink({
    formData: { phoneNumber: '525067848', email: 'nira@example.com' },
    statusRow: {},
  })
  assert.equal(link.mondayItemId, '')
  assert.equal(link.mondayItemUrl, '')
})

function formRecord(data, status = {}) {
  const pathname = 'forms/nira_form-1.json'
  return {
    pathname,
    form: { pathname, payload: { data } },
    index: { [pathname]: status },
  }
}

test('upload uses the pulse id from the portal Monday URL', async () => {
  const { form, index } = formRecord(
    { firstNameEnglish: 'Nira', lastNameEnglish: 'Biton', mondayItemId: 'stale-id' },
    { mondayItemId: 'stale-id', mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/555001' },
  )
  const sent = []
  const saved = []
  const result = await uploadGrokPdfToMonday({
    formId: 'form-1',
    fileName: 'nira_biton_ds160-confirmation.pdf',
    pdf: Buffer.from('%PDF'),
    readFormUpload: async () => ({ ok: false }),
    loadForm: async () => form,
    readStatus: async () => index,
    savePayload: async (pathname, payload) => { saved.push({ pathname, payload }) },
    writeStatus: async (next) => { saved.push({ index: next }) },
    sendPdf: async (body) => {
      sent.push(body.mondayItemId)
      return { itemId: body.mondayItemId, itemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/555001' }
    },
    mondayEnv: { apiToken: 't', boardId: '9' },
  })
  assert.equal(result.uploaded, true)
  assert.equal(result.itemId, '555001')
  assert.deepEqual(sent, ['555001'])
  assert.equal(saved[0].payload.data.mondayItemId, '555001')
  assert.equal(saved[1].index[form.pathname].mondayItemId, '555001')
  assert.equal(saved[1].index[form.pathname].mondayItemUrl, 'https://jvisa-team.monday.com/boards/9/pulses/555001')
})

test('a family subitem upload goes to the parent Monday card', async () => {
  const { form, index } = formRecord(
    {
      parentId: 'parent-form',
      mondayItemId: '777',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
      mondayParentItemId: '100',
      mondayParentItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100',
    },
    {
      parentId: 'parent-form',
      mondayItemId: '777',
      mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
      mondayParentItemId: '100',
      mondayParentItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100',
    },
  )
  const sent = []
  const saved = []
  const result = await uploadGrokPdfToMonday({
    formId: 'child-form',
    fileName: 'eran_venuno_ds160-application.pdf',
    pdf: Buffer.from('%PDF'),
    readFormUpload: async () => ({ ok: false }),
    loadForm: async () => form,
    readStatus: async () => index,
    savePayload: async (pathname, payload) => { saved.push({ pathname, payload }) },
    writeStatus: async (next) => { saved.push({ index: next }) },
    sendPdf: async (body) => {
      sent.push(body.mondayItemId)
      return { itemId: body.mondayItemId }
    },
    mondayEnv: { apiToken: 't', boardId: '9' },
  })
  assert.equal(result.itemId, '100')
  assert.deepEqual(sent, ['100'])
  assert.equal(saved[0].payload.data.mondayItemId, '777')
  assert.equal(saved[0].payload.data.mondayItemUrl, 'https://jvisa-team.monday.com/boards/9/pulses/777')
})

test('a family upload recovers the parent card from the family shell', async () => {
  const childPath = 'forms/child_child-form.json'
  const parentPath = 'forms/parent_parent-form.json'
  const child = {
    pathname: childPath,
    payload: {
      data: {
        parentId: 'parent-form',
        mondayItemId: '777',
        mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
      },
    },
  }
  const parent = {
    pathname: parentPath,
    payload: {
      data: {
        familyShell: true,
        mondayItemId: '100',
        mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100',
      },
    },
  }
  const index = {
    [childPath]: { parentId: 'parent-form', mondayItemId: '777' },
    [parentPath]: { mondayItemId: '100', mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100' },
  }
  const sent = []
  const result = await uploadGrokPdfToMonday({
    formId: 'child-form',
    fileName: 'eran_venuno_ds160-application.pdf',
    pdf: Buffer.from('%PDF'),
    readFormUpload: async () => ({ ok: false }),
    loadForm: async (id) => (id === 'parent-form' ? parent : child),
    readStatus: async () => index,
    savePayload: async () => {},
    writeStatus: async () => {},
    sendPdf: async (body) => {
      sent.push(body.mondayItemId)
      return { itemId: body.mondayItemId }
    },
    mondayEnv: { apiToken: 't', boardId: '9' },
  })
  assert.equal(result.itemId, '100')
  assert.deepEqual(sent, ['100'])
})

test('an unlinked form is not attached to a searched Monday card', async () => {
  const { form, index } = formRecord({
    phoneCountryCode: '972',
    phoneNumber: '525067848',
    email: 'nira@example.com',
    mondayItemId: '',
    mondayItemUrl: '',
  }, { mondayItemId: '', mondayItemUrl: '' })
  let sent = false
  const result = await uploadGrokPdfToMonday({
    formId: 'form-1',
    fileName: 'nira_biton_ds160-confirmation.pdf',
    pdf: Buffer.from('%PDF'),
    readFormUpload: async () => ({ ok: false }),
    loadForm: async () => form,
    readStatus: async () => index,
    sendPdf: async () => { sent = true; return { itemId: 'wrong' } },
    mondayEnv: { apiToken: 't', boardId: '9', phoneColumnId: 'phone', emailColumnId: 'email' },
  })
  assert.equal(result.uploaded, false)
  assert.equal(result.reason, 'not-found')
  assert.equal(sent, false)
})

test('the filler package is given the portal card, not a caller-supplied id', async () => {
  const { buildGrokFillPackage } = await import('../lib/grokBotFill.js')
  const { form, index } = formRecord(
    { mondayItemId: 'from-the-bot' },
    { mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/4242' },
  )
  const link = await portalMondayLink('form-1', {
    loadForm: async () => form,
    readStatus: async () => index,
  })
  const built = buildGrokFillPackage({
    formId: 'form-1',
    reviewText: 'Surname: BITON\nGiven Name: Nira',
    firstName: 'Nira',
    lastName: 'Biton',
    publicOrigin: 'https://js-visa.vercel.app',
    secret: 'webhook-key',
    now: 1_700_000_000_000,
    mondayItemId: link.mondayItemId,
    mondayItemUrl: link.mondayItemUrl,
  })
  assert.equal(built.post.mondayItemId, '4242')
  assert.equal(built.stored.mondayItemId, '4242')
  assert.equal(built.stored.mondayItemUrl, 'https://jvisa-team.monday.com/boards/9/pulses/4242')
  assert.equal(built.post.mondayItemId === 'from-the-bot', false)
})

test('a re-run uploads the confirmation again when that file was already sent', async () => {
  const { form, index } = formRecord({
    firstNameEnglish: 'Nira',
    lastNameEnglish: 'Biton',
    mondayItemId: '555001',
    mondayDs160PdfKeys: 'form-1/nira_biton_ds160-confirmation.pdf',
  }, { mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/555001' })
  const sent = []
  const result = await uploadGrokPdfToMonday({
    formId: 'form-1',
    fileName: 'nira_biton_ds160-confirmation.pdf',
    pdf: Buffer.from('%PDF-new'),
    readFormUpload: async () => ({ ok: false }),
    loadForm: async () => form,
    readStatus: async () => index,
    savePayload: async () => {},
    writeStatus: async () => {},
    sendPdf: async (body) => {
      sent.push(body.fileName)
      return { itemId: body.mondayItemId }
    },
    mondayEnv: { apiToken: 't', boardId: '9' },
  })
  assert.equal(result.uploaded, true)
  assert.equal(result.replaced, true)
  assert.deepEqual(sent, ['nira_biton_ds160-confirmation.pdf'])
})

test('each submitted pdf gets its own Monday update label', () => {
  assert.equal(submittedPdfUpdateBody('nira_biton_ds160-confirmation.pdf'), '📄 DS-160 Confirmation')
  assert.equal(submittedPdfUpdateBody('nira_biton_ds160-application.pdf'), '📄 DS-160 Print Application')
})

test('a new confirmation replaces only the previous confirmation update', () => {
  const ids = submittedPdfUpdateIdsToReplace([
    { id: 'new', assets: [{ name: 'nira_biton_ds160-confirmation.pdf' }] },
    { id: 'old-confirmation', assets: [{ name: 'nira_biton_ds160-confirmation.pdf' }] },
    { id: 'application', assets: [{ name: 'nira_biton_ds160-application.pdf' }] },
    { id: 'translation', assets: [{ name: 'ds160-english-summary.pdf' }] },
    {
      id: 'mixed',
      assets: [
        { name: 'nira_biton_ds160-confirmation.pdf' },
        { name: 'notes.pdf' },
      ],
    },
  ], 'nira_biton_ds160-confirmation.pdf', 'new')
  assert.deepEqual(ids, ['old-confirmation'])
})
