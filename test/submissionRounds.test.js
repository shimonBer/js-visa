import assert from 'node:assert/strict'
import test from 'node:test'

import {
  changedFieldPaths,
  CLIENT_JOURNEY_STEPS,
  clientJourneyStates,
  clientJourneyStep,
  comparableSnapshot,
  deriveSubmissions,
  officialSubmissions,
  describeChangedFields,
  primarySubmitLabel,
  readinessCopy,
  recordSubmission,
  submissionStatusLabel,
} from '../src/lib/submissionRounds.js'

const confirmation = { field: 'ds160ConfirmationPdf', key: 'form/ds160-confirmation.pdf' }
const application = { field: 'ds160ApplicationPdf', key: 'form/ds160-application.pdf' }

test('an untouched draft has no submission history', () => {
  assert.deepEqual(deriveSubmissions({ data: { firstName: 'ספיר' }, s3Documents: [] }), [])
})

test('a stored translation becomes one review round', () => {
  const rounds = deriveSubmissions({
    updatedAt: '2026-01-02T10:00:00.000Z',
    translation: { fingerprint: 'abc', translated: 'Hello', savedAt: '2026-01-02T10:00:00.000Z' },
    data: { firstName: 'ספיר' },
  })
  assert.equal(rounds.length, 1)
  assert.equal(rounds[0].round, 1)
  assert.equal(rounds[0].status, 'in_review')
  assert.equal(rounds[0].submittedAt, '2026-01-02T10:00:00.000Z')
  assert.equal(rounds[0].confirmationNumber, '')
})

test('existing DS-160 files fill the legacy round', () => {
  const rounds = deriveSubmissions({
    formId: 'form-1',
    data: { ds160ApplicationId: 'AA00FNI7C7' },
    s3Documents: [confirmation, application],
  })
  assert.equal(rounds[0].status, 'ds160_ready')
  assert.equal(rounds[0].confirmationNumber, 'AA00FNI7C7')
  assert.equal(rounds[0].confirmationPdf.key, confirmation.key)
  assert.equal(rounds[0].applicationPdf.key, application.key)
})

test('a new round does not inherit the previous confirmation', () => {
  const existing = deriveSubmissions({
    submissions: [{
      round: 1,
      submittedAt: '2026-01-01T00:00:00.000Z',
      kind: 'initial',
      status: 'ds160_ready',
      confirmationNumber: 'AA00FNI7C7',
      confirmationPdf: confirmation,
      applicationPdf: application,
    }],
    data: { ds160ApplicationId: 'AA00FNI7C7' },
    s3Documents: [confirmation, application],
  })
  const next = recordSubmission(existing, { kind: 'after_refusal', snapshot: { firstName: 'ספיר' } })
  assert.equal(next.length, 2)
  assert.equal(next[1].round, 2)
  assert.equal(next[1].kind, 'after_refusal')
  assert.equal(next[1].status, 'in_review')
  assert.equal(next[1].confirmationNumber, '')
  assert.equal(next[1].confirmationPdf, null)
  assert.equal(next[0].confirmationNumber, 'AA00FNI7C7')
})

test('a fresh confirmation number lands on the open round only', () => {
  const rounds = deriveSubmissions({
    submissions: [
      { round: 1, confirmationNumber: 'AA00FNI7C7', status: 'ds160_ready', confirmationPdf: confirmation },
      { round: 2, kind: 'correction', status: 'in_review', confirmationNumber: '' },
    ],
    data: { ds160ApplicationId: 'AA00FQCBAB' },
    s3Documents: [
      { field: 'ds160ConfirmationPdf', key: 'form/new-confirmation.pdf' },
      { field: 'ds160ApplicationPdf', key: 'form/new-application.pdf' },
    ],
  })
  assert.equal(rounds[0].confirmationNumber, 'AA00FNI7C7')
  assert.equal(rounds[0].confirmationPdf.key, confirmation.key)
  assert.equal(rounds[1].confirmationNumber, 'AA00FQCBAB')
  assert.equal(rounds[1].status, 'ds160_ready')
  assert.equal(rounds[1].confirmationPdf.key, 'form/new-confirmation.pdf')
})

test('changed fields ignore untouched answers and internal notes', () => {
  const baseline = comparableSnapshot({
    firstName: 'ספיר',
    refusedOrDeniedUS: 'no',
    plannedArrivalDate: '2026-06-01',
    ocrReviews: { passport: { status: 'verified' } },
    previousEmployments: [{ employerName: 'ישן', city: 'תל אביב' }],
  })
  const current = comparableSnapshot({
    firstName: 'ספיר',
    refusedOrDeniedUS: 'yes',
    refusedOrDeniedExplanation: 'נדחה ב-2024',
    plannedArrivalDate: '2026-08-01',
    ocrReviews: { passport: { status: 'pending' } },
    previousEmployments: [{ employerName: 'חדש', city: 'תל אביב' }],
  })
  const paths = changedFieldPaths(baseline, current)
  assert.deepEqual(paths.sort(), [
    'plannedArrivalDate',
    'previousEmployments.0.employerName',
    'refusedOrDeniedExplanation',
    'refusedOrDeniedUS',
  ])
  const described = describeChangedFields(paths)
  assert.ok(described.labels.includes('סירוב לוויזה אמריקאית'))
  assert.equal(described.unlabeled, 0)
})

test('client journey and submit copy follow the round', () => {
  assert.deepEqual(CLIENT_JOURNEY_STEPS.map((step) => step.label), [
    'מילוי ואימות מסמכים',
    'הפקת DS-160 רשמי',
  ])
  assert.equal(CLIENT_JOURNEY_STEPS.some((step) => /ראיון|JVisa/.test(step.label)), false)
  assert.equal(clientJourneyStep([]), 1)
  assert.deepEqual(clientJourneyStates(1).map((step) => step.state), ['current', 'upcoming'])
  assert.equal(clientJourneyStep([{ status: 'in_review' }]), 2)
  assert.deepEqual(clientJourneyStates(2).map((step) => step.state), ['done', 'current'])
  const readyStep = clientJourneyStep([{ status: 'ds160_ready' }])
  assert.equal(readyStep, CLIENT_JOURNEY_STEPS.length + 1)
  assert.deepEqual(clientJourneyStates(readyStep).map((step) => step.state), ['done', 'done'])
  assert.equal(readinessCopy({ missing: 0, unverified: 0 }).ready, true)
  assert.match(readinessCopy({ missing: 1, unverified: 2 }).text, /שדה חובה אחד חסר/)
  assert.match(readinessCopy({ missing: 1, unverified: 2 }).text, /2 מסמכים/)
  assert.equal(primarySubmitLabel({ guest: true }), 'שליחה לבדיקה')
  assert.equal(primarySubmitLabel({ guest: false }), 'הגש לבדיקה')
  assert.equal(primarySubmitLabel({ mode: 'correction' }), 'הגש לבדיקה מחדש')
  assert.equal(primarySubmitLabel({ mode: 'refusal' }), 'הגש מחדש אחרי סירוב')
  assert.equal(primarySubmitLabel({ mode: 'refusal', busy: true }), 'מתרגם…')
  assert.equal(primarySubmitLabel({ guest: true, busy: true }), 'שולח…')
})

test('a finished official fill completes the client card and the latest round', () => {
  const rounds = deriveSubmissions({
    submissions: [{
      round: 1,
      submittedAt: '2026-01-02T10:00:00.000Z',
      kind: 'initial',
      status: 'in_review',
    }],
  }, { fillStatus: 'finished_success' })
  assert.equal(rounds[0].status, 'ds160_ready')
  assert.equal(submissionStatusLabel(rounds[0].status), 'הפקת DS-160 רשמי הושלמה')
  const step = clientJourneyStep(rounds)
  assert.equal(step, CLIENT_JOURNEY_STEPS.length + 1)
  assert.deepEqual(clientJourneyStates(step).map((item) => item.state), ['done', 'done'])
  assert.equal(submissionStatusLabel('in_review'), 'ממתין להפקת DS-160')
})

test('Monday delivery and a CEAC stamp complete only the latest round', () => {
  const fromMonday = deriveSubmissions({
    submissions: [
      { round: 1, status: 'in_review', submittedAt: '2026-01-01T00:00:00.000Z' },
      { round: 2, status: 'in_review', submittedAt: '2026-02-01T00:00:00.000Z' },
    ],
  }, { fillStatus: 'sent_to_monday' })
  assert.equal(fromMonday[0].status, 'in_review')
  assert.equal(fromMonday[1].status, 'ds160_ready')

  const fromStamp = deriveSubmissions({
    submissions: [{ round: 1, status: 'in_review' }],
    ds160FilledAt: '2026-03-01T00:00:00.000Z',
  })
  assert.equal(fromStamp[0].status, 'ds160_ready')
  assert.equal(clientJourneyStep(fromStamp), CLIENT_JOURNEY_STEPS.length + 1)
})

test('previous submissions are only finished DS-160 rounds', () => {
  const rounds = [
    { status: 'in_review', round: 1 },
    { status: 'ds160_ready', round: 2 },
    { status: 'in_review', round: 3 },
  ]
  assert.deepEqual(officialSubmissions(rounds).map((row) => row.round), [2])
  assert.equal(officialSubmissions([{ status: 'in_review' }]).length, 0)
})

test('an official fill that is still running stays in review', () => {
  const rounds = deriveSubmissions({
    submissions: [{ round: 1, status: 'in_review' }],
  }, { fillStatus: 'submitted_for_autofill' })
  assert.equal(rounds[0].status, 'in_review')
  assert.equal(clientJourneyStep(rounds), 2)
})
