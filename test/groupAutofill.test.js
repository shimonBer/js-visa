import assert from 'node:assert/strict'
import test from 'node:test'

import { groupAutofillTargets, submitFormToAutofill, translateAndSubmitForm } from '../src/lib/groupAutofill.js'
import { buildTranslationFingerprint } from '../src/lib/translationCache.js'

const ready = { pathname: 'forms/a.json', formId: 'a', isComplete: true, fillStatus: 'draft' }

test('group autofill targets only complete forms that have not been sent', () => {
  const members = [
    ready,
    { pathname: 'forms/b.json', isComplete: false, fillStatus: 'draft' },
    { pathname: 'forms/c.json', isComplete: true, fillStatus: 'submitted_for_autofill' },
    { pathname: 'forms/d.json', isComplete: true, fillStatus: 'finished_success' },
    { pathname: 'forms/e.json', isComplete: true, fillStatus: 'finished_failure' },
    { pathname: 'forms/f.json', isComplete: true, ds160FilledAt: '2026-01-01T00:00:00.000Z' },
    { pathname: 'forms/shell.json', isComplete: true, fillStatus: 'draft', familyShell: true },
  ]
  assert.deepEqual(groupAutofillTargets(members).map((member) => member.pathname), ['forms/a.json'])
})

test('a matching stored translation is sent without translating again', async () => {
  const data = { firstName: 'רון', lastName: 'בן ישי', formUUID: 'form-1' }
  const fingerprint = buildTranslationFingerprint(data, [], {})
  let translated = false
  const saved = []
  const result = await translateAndSubmitForm(ready, {
    fetchFormBlobPayload: async () => ({
      payload: {
        data,
        s3Documents: [],
        translation: { fingerprint, translated: 'Surname: BEN YISHAI', attachmentLabels: [] },
      },
    }),
    translateFormToEnglish: async () => {
      translated = true
      return { translated: 'nope', attachmentLabels: [], pdfBase64: '' }
    },
    saveFormBlobPayload: async (payload) => { saved.push(payload) },
    uploadTranslationPdf: async () => { throw new Error('should not upload') },
    saveTranslationCache: async () => {},
    startGrokBotFill: async (input) => {
      assert.equal(input.formId, 'form-1')
      assert.equal(input.reviewText, 'Surname: BEN YISHAI')
      assert.equal(input.firstName, 'רון')
      return { started: true }
    },
    setApplicantStatus: async (formId, status) => {
      assert.equal(formId, 'form-1')
      assert.equal(status, 'submitted_for_autofill')
      return { fillStatus: status, fillStatusAt: '2026-12-11T12:00:00.000Z' }
    },
  })
  assert.equal(translated, false)
  assert.equal(saved.length, 0)
  assert.equal(result.fillStatus, 'submitted_for_autofill')
})

test('a new translation is saved and then sent', async () => {
  const data = { firstNameEnglish: 'Maya', lastNameEnglish: 'Ben Yishai', formUUID: 'form-2' }
  const writes = []
  await translateAndSubmitForm(
    { pathname: 'forms/b.json', formId: 'form-2' },
    {
      fetchFormBlobPayload: async () => ({ payload: { data, s3Documents: [], event: 'draft' } }),
      startDs160Translation: async () => ({ mode: 'openai' }),
      translateFormToEnglish: async () => ({
        translated: 'Given Name: Maya',
        attachmentLabels: ['passportScan: p.pdf'],
        pdfBase64: 'abc',
      }),
      uploadTranslationPdf: async (formId, pdf) => {
        assert.equal(formId, 'form-2')
        assert.equal(pdf, 'abc')
        return { field: 'translationPdf', key: 'form-2/translation.pdf', bucket: 'docs' }
      },
      saveFormBlobPayload: async (payload, pathname) => {
        writes.push({ payload, pathname })
      },
      saveTranslationCache: async () => {},
      startGrokBotFill: async (input) => {
        assert.equal(input.reviewText, 'Given Name: Maya')
        assert.equal(input.firstName, 'Maya')
        assert.equal(input.lastName, 'Ben Yishai')
        return { started: true }
      },
      setApplicantStatus: async () => ({ fillStatus: 'submitted_for_autofill' }),
    },
  )
  assert.equal(writes.length, 1)
  assert.equal(writes[0].pathname, 'forms/b.json')
  assert.equal(writes[0].payload.translation.translated, 'Given Name: Maya')
  assert.equal(writes[0].payload.s3Documents[0].key, 'form-2/translation.pdf')
  assert.equal(writes[0].payload.event, 'draft')
})

test('a failed autofill start is reported and does not mark the form sent', async () => {
  const data = { firstName: 'A', lastName: 'B', formUUID: 'form-3' }
  let statusWrites = 0
  await assert.rejects(
    () => translateAndSubmitForm(ready, {
      fetchFormBlobPayload: async () => ({ payload: { data, s3Documents: [] } }),
      startDs160Translation: async () => ({ mode: 'openai' }),
      translateFormToEnglish: async () => ({ translated: 'Surname: B', attachmentLabels: [], pdfBase64: '' }),
      uploadTranslationPdf: async () => null,
      saveFormBlobPayload: async () => {},
      saveTranslationCache: async () => {},
      startGrokBotFill: async () => ({ started: false, error: 'Grok Bot did not start the run' }),
      setApplicantStatus: async () => { statusWrites += 1 },
    }),
    /Grok Bot did not start the run/,
  )
  assert.equal(statusWrites, 0)
})

test('routine mode queues the translation and does not send it to autofill', async () => {
  let translated = false
  let filled = false
  const result = await translateAndSubmitForm(
    { pathname: 'forms/q.json', formId: 'form-9' },
    {
      fetchFormBlobPayload: async () => ({
        payload: { data: { formUUID: 'form-9', firstName: 'A', lastName: 'B' }, s3Documents: [] },
      }),
      startDs160Translation: async (input) => {
        assert.equal(input.formId, 'form-9')
        assert.equal(input.pathname, 'forms/q.json')
        return { jobId: 'job-9', status: 'queued' }
      },
      translateFormToEnglish: async () => {
        translated = true
        return { translated: 'nope', attachmentLabels: [], pdfBase64: '' }
      },
      uploadTranslationPdf: async () => { throw new Error('should not upload') },
      saveFormBlobPayload: async () => { throw new Error('should not save') },
      saveTranslationCache: async () => { throw new Error('should not cache') },
      startGrokBotFill: async () => {
        filled = true
        return { started: true }
      },
      setApplicantStatus: async () => { throw new Error('should not mark sent') },
    },
  )
  assert.equal(result.queued, true)
  assert.equal(result.jobId, 'job-9')
  assert.equal(translated, false)
  assert.equal(filled, false)
})

test('a changed form is translated again before it is sent to fill', async () => {
  const current = { firstName: 'Limor', hadUSVisa: 'no', visaNumber: '', formUUID: 'form-limor' }
  const previous = { firstName: 'Limor', hadUSVisa: 'yes', visaNumber: 'L9066286', formUUID: 'form-limor' }
  let review = ''
  await translateAndSubmitForm(
    { pathname: 'forms/limor.json', formId: 'form-limor' },
    {
      fetchFormBlobPayload: async () => ({
        payload: {
          data: current,
          s3Documents: [],
          translation: {
            fingerprint: buildTranslationFingerprint(previous, [], {}),
            translated: 'Have you ever been issued a U.S. Visa? Yes\nVisa Number: L9066286',
            attachmentLabels: [],
          },
        },
      }),
      startDs160Translation: async (input) => {
        assert.equal(input.force, true)
        return { mode: 'openai' }
      },
      translateFormToEnglish: async () => ({
        translated: 'Have you ever been issued a U.S. Visa? No',
        attachmentLabels: [],
        pdfBase64: '',
      }),
      uploadTranslationPdf: async () => null,
      saveFormBlobPayload: async () => {},
      saveTranslationCache: async () => {},
      startGrokBotFill: async (input) => {
        review = input.reviewText
        return { started: true }
      },
      setApplicantStatus: async () => ({ fillStatus: 'submitted_for_autofill' }),
    },
  )
  assert.equal(review, 'Have you ever been issued a U.S. Visa? No')
})

test('submit refuses a stored translation from an older version of the form', async () => {
  const current = { firstName: 'Limor', hadUSVisa: 'no', formUUID: 'form-limor' }
  const previous = { firstName: 'Limor', hadUSVisa: 'yes', visaNumber: 'L9066286', formUUID: 'form-limor' }
  await assert.rejects(
    () => submitFormToAutofill(
      { pathname: 'forms/limor.json', formId: 'form-limor' },
      {
        fetchFormBlobPayload: async () => ({
          payload: {
            data: current,
            s3Documents: [],
            translation: {
              fingerprint: buildTranslationFingerprint(previous, [], {}),
              translated: 'Visa Number: L9066286',
            },
          },
        }),
        startGrokBotFill: async () => { throw new Error('should not fill') },
        setApplicantStatus: async () => { throw new Error('should not mark sent') },
      },
    ),
    /הטופס השתנה מאז התרגום/,
  )
})
