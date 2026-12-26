import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { groupAgentLabel, performingAgentTagText } from '../src/lib/performingAgentDisplay.js'

test('staff pipeline labels omit manual and automatic mode wording', () => {
  const pipeline = readFileSync(new URL('../src/FlowPipeline.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(pipeline, /modeLabel/)
  assert.doesNotMatch(pipeline, /אוטומטי/)
  assert.doesNotMatch(pipeline, /ידני/)
  assert.match(pipeline, /function stageTitle\(stage\)/)
  assert.match(pipeline, /stage\.mode !== 'manual'/)
})

test('performing-agent tag text is empty until an assignment is present', () => {
  assert.equal(performingAgentTagText({ email: '', label: 'טרם שויך' }), '')
  assert.equal(performingAgentTagText({ email: '  ', label: '' }), '')
  assert.equal(performingAgentTagText({ email: 'dana@example.com', label: 'טרם שויך' }), 'dana@example.com')
  assert.equal(performingAgentTagText({ email: '', label: 'שיוך חלקי' }), 'שיוך חלקי')
  assert.equal(performingAgentTagText({ email: '', label: 'מספר סוכנים' }), 'מספר סוכנים')
})

test('group agent labels hide fully unassigned groups and keep partial assignment', () => {
  assert.deepEqual(groupAgentLabel([]), { email: '', label: '' })
  assert.deepEqual(
    groupAgentLabel([{ performingAgentEmail: '' }, { familyShell: true, performingAgentEmail: 'skip@example.com' }]),
    { email: '', label: '' },
  )
  assert.deepEqual(
    groupAgentLabel([{ performingAgentEmail: 'dana@example.com' }, { performingAgentEmail: '' }]),
    { email: '', label: 'שיוך חלקי' },
  )
  assert.deepEqual(
    groupAgentLabel([{ performingAgentEmail: 'dana@example.com' }, { performingAgentEmail: 'dana@example.com' }]),
    { email: 'dana@example.com', label: 'dana@example.com' },
  )
  assert.deepEqual(
    groupAgentLabel([{ performingAgentEmail: 'dana@example.com' }, { performingAgentEmail: 'yoav@example.com' }]),
    { email: '', label: 'מספר סוכנים' },
  )
})

test('unassigned performing-agent fallbacks are not rendered in the portal tag', () => {
  const tag = readFileSync(new URL('../src/PerformingAgentTag.jsx', import.meta.url), 'utf8')
  const form = readFileSync(new URL('../src/DS160IsraelForm.jsx', import.meta.url), 'utf8')
  assert.match(tag, /if \(!text\) return null/)
  assert.doesNotMatch(form, /performingAgentLabel \|\| 'טרם שויך'/)
})

test('settings stay available to admin and hidden from agents', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const settings = readFileSync(new URL('../src/Settings.jsx', import.meta.url), 'utf8')
  const auth = readFileSync(new URL('../src/lib/auth.js', import.meta.url), 'utf8')
  const usersApi = readFileSync(new URL('../lib/staffActions.js', import.meta.url), 'utf8')
  assert.match(auth, /session\?\.role === 'ADMIN' && session\?\.shared !== true/)
  assert.match(app, /tab\.id !== 'settings' \|\| staffIsAdmin/)
  assert.match(app, /if \(tabId === 'settings' && !staffIsAdmin\) return/)
  assert.match(app, /activeTab === 'settings' && staffIsAdmin/)
  assert.match(settings, /if \(!allowed\) return null/)
  assert.match(usersApi, /authorizeStaff\(req, 'usersManage'\)/)
})

test('the post-submit DS-160 panel is not rendered', () => {
  const form = readFileSync(new URL('../src/DS160IsraelForm.jsx', import.meta.url), 'utf8')
  const journey = readFileSync(new URL('../src/ClientJourney.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(form, /PostSubmitCard/)
  assert.doesNotMatch(form, /postSubmitKind/)
  assert.doesNotMatch(journey, /PostSubmitCard/)
  assert.doesNotMatch(journey, /הטופס נשלח להפקת DS-160/)
  assert.doesNotMatch(journey, /אין צורך בפעולה כרגע/)
  assert.match(form, /recordSubmission\(/)
  assert.match(form, /staged\.commit\(\)/)
})
