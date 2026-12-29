import assert from 'node:assert/strict'
import test from 'node:test'

import { handleStaffApi } from '../lib/staffActions.js'
import { authorizeDocumentRequest } from '../lib/documentAccess.js'
import { authorizeStaff } from '../lib/staffAuthorize.js'
import { matchMondayPeople } from '../lib/mondayPeople.js'
import {
  applyCreatorAssignment,
  applyMondayAssignment,
  applyTranslateAssignment,
  groupAgentSummary,
} from '../lib/performingAgent.js'
import { hashPassword, verifyArgon2 } from '../lib/staffPassword.js'
import { setPermissionsReaderForTests, resetPermissionsCacheForTests } from '../lib/permissions.js'
import { setStaffMailerForTests } from '../lib/staffMail.js'
import { memoryStaffStore, setStaffStoreForTests } from '../lib/staffStore.js'
import { bootstrapAdmin } from '../lib/staffUsers.js'
import { webhookBody } from '../lib/ds160TranslateJob.js'

const INITIAL_PERMISSIONS = {
  schemaVersion: 1,
  revision: 1,
  ADMIN: {
    casesRead: true, casesCreate: true, casesEdit: true, groupsManage: true, groupUpdate: true, casesCopy: true,
    documentsRead: true, documentsUpload: true, documentsDownload: true, linksManage: true, i94Check: true,
    translate: true, translateGroup: true, editTranslation: true, approveTranslation: true, fillDS160: true,
    submitDS160: true, embassyRegister: true, mondaySync: true, archive: true, restore: true, renew: true,
    caseHistory: true, usersManage: true, documentsDelete: true, settingsManage: true, integrationsManage: true,
    bulkExport: true, securityLogRead: true, endMigration: true,
  },
  AGENT: {
    casesRead: true, casesCreate: true, casesEdit: true, groupsManage: true, groupUpdate: true, casesCopy: true,
    documentsRead: true, documentsUpload: true, documentsDownload: true, linksManage: true, i94Check: true,
    translate: true, translateGroup: true, editTranslation: true, approveTranslation: true, fillDS160: true,
    submitDS160: true, embassyRegister: true, mondaySync: true, archive: true, restore: true, renew: true,
    caseHistory: true, usersManage: false, documentsDelete: false, settingsManage: false, integrationsManage: false,
    bulkExport: false, securityLogRead: false, endMigration: false,
  },
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key] = value },
    end(value) { this.body = value || '' },
  }
}

async function call(action, { method = 'POST', body, token, query = '' } = {}) {
  const req = {
    method,
    url: `/api/staff?action=${action}${query}`,
    headers: {
      host: 'localhost',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body || {},
  }
  const res = mockRes()
  await handleStaffApi(req, res)
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : {}, headers: res.headers }
}

function installEnv(policy = INITIAL_PERMISSIONS) {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  const store = memoryStaffStore()
  setStaffStoreForTests(store)
  setPermissionsReaderForTests(async (key) => (key === 'jvisaPermissions' ? policy : null))
  resetPermissionsCacheForTests()
  const mailed = []
  lastMail = mailed
  setStaffMailerForTests(async (message) => {
    mailed.push(message)
    return { ok: true }
  })
  return { store, mailed }
}

test('password policy accepts 8 characters and rejects 7', async () => {
  const { passwordPolicyError } = await import('../lib/staffPassword.js')
  assert.equal(passwordPolicyError('1234567'), 'הסיסמה חייבת להכיל לפחות 8 תווים')
  assert.equal(passwordPolicyError('12345678'), '')
})

test('argon2 hashes differ for the same password and both verify', async () => {
  const first = await hashPassword('correct-horse-battery')
  const second = await hashPassword('correct-horse-battery')
  assert.notEqual(first, second)
  assert.equal(await verifyArgon2('correct-horse-battery', first), true)
  assert.equal(await verifyArgon2('correct-horse-battery', second), true)
})

test('bootstrap creates a single pending admin and a re-run does not add another', async () => {
  installEnv()
  const first = await bootstrapAdmin({ email: 'owner@example.com' })
  const second = await bootstrapAdmin({ email: 'owner@example.com' })
  assert.equal(first.ok, true)
  assert.equal(first.created, true)
  assert.equal(second.created, false)
  assert.equal(first.userId, second.userId)
})

test('known email alone cannot set a password, used links fail, and mismatched passwords fail', async () => {
  const { store, mailed } = installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  const created = await call('users-create', {
    token: await loginAfterActivation('owner@example.com'),
    body: { name: 'Dana', email: 'dana@example.com', sendActivation: true },
  })
  assert.equal(created.status, 200)
  const token = new URL(mailed.at(-1).url).searchParams.get('token')

  const inspect = await call('inspect-link', { method: 'GET', query: `&purpose=activate&token=${token}` })
  assert.equal(inspect.status, 200)

  const mismatch = await call('set-password', { body: { token, password: 'correct-horse-battery', confirm: 'other-password-value' } })
  assert.equal(mismatch.json.error, 'הסיסמאות אינן זהות')

  const saved = await call('set-password', { body: { token, password: 'correct-horse-battery', confirm: 'correct-horse-battery' } })
  assert.equal(saved.status, 200)

  const reused = await call('set-password', { body: { token, password: 'correct-horse-battery', confirm: 'correct-horse-battery' } })
  assert.equal(reused.status, 400)

  const login = await call('login', { body: { email: 'dana@example.com', password: 'correct-horse-battery' } })
  assert.equal(login.status, 200)
  assert.equal(login.json.role, 'AGENT')

  const state = await store.read()
  const dana = state.users.find((user) => user.email === 'dana@example.com')
  dana.status = 'disabled'
  await store.write(state)
  const blocked = await call('login', { body: { email: 'dana@example.com', password: 'correct-horse-battery' } })
  assert.equal(blocked.status, 401)
})

let lastMail = []

async function loginAfterActivation(email, password = 'correct-horse-battery') {
  await call('request-link', { body: { email } })
  const mailed = lastMail.at(-1)
  const token = new URL(mailed.url).searchParams.get('token')
  await call('set-password', { body: { token, password, confirm: password } })
  const login = await call('login', { body: { email, password } })
  return login.json.token
}

test('agent can treat cases and cannot manage users or delete documents', async () => {
  lastMail = []
  installEnv()
  setStaffMailerForTests(async (message) => {
    lastMail.push(message)
    return { ok: true }
  })
  await bootstrapAdmin({ email: 'owner@example.com' })
  const adminToken = await loginAfterActivation('owner@example.com')
  const created = await call('users-create', {
    token: adminToken,
    body: { name: 'Yoav', email: 'yoav@example.com', sendActivation: true },
  })
  assert.equal(created.status, 200)
  const agentToken = await loginAfterActivation('yoav@example.com')

  const read = await authorizeStaff({ headers: { authorization: `Bearer ${agentToken}` } }, 'casesEdit')
  assert.equal(read.ok, true)
  const users = await authorizeStaff({ headers: { authorization: `Bearer ${agentToken}` } }, 'usersManage')
  assert.equal(users.status, 403)
  const del = await authorizeStaff({ headers: { authorization: `Bearer ${agentToken}` } }, 'documentsDelete')
  assert.equal(del.status, 403)
  const upload = await authorizeDocumentRequest(
    { headers: { authorization: `Bearer ${agentToken}` } },
    'documentsUpload',
    '11111111-1111-4111-8111-111111111111',
  )
  assert.equal(upload.ok, true)
  const remove = await authorizeDocumentRequest(
    { headers: { authorization: `Bearer ${agentToken}` } },
    'documentsDelete',
    '11111111-1111-4111-8111-111111111111',
  )
  assert.equal(remove.status, 403)
  const adminUsers = await call('users', { method: 'GET', token: adminToken })
  assert.equal(adminUsers.status, 200)
})

test('authorizeStaff does not rewrite the staff store on allowed or denied permission checks', async () => {
  const { store } = installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  lastMail = []
  setStaffMailerForTests(async (message) => {
    lastMail.push(message)
    return { ok: true }
  })
  const token = await loginAfterActivation('owner@example.com')
  const writes = []
  const originalWrite = store.write.bind(store)
  store.write = async (next) => {
    writes.push(next)
    return originalWrite(next)
  }

  const allowed = await authorizeStaff({ headers: { authorization: `Bearer ${token}` } }, 'casesRead')
  assert.equal(allowed.ok, true)
  assert.equal(writes.length, 0)

  const deniedPolicy = structuredClone(INITIAL_PERMISSIONS)
  deniedPolicy.revision = 2
  deniedPolicy.ADMIN.submitDS160 = false
  setPermissionsReaderForTests(async () => deniedPolicy)
  resetPermissionsCacheForTests()
  const denied = await authorizeStaff({ headers: { authorization: `Bearer ${token}` } }, 'submitDS160')
  assert.equal(denied.status, 403)
  assert.equal(writes.length, 0)

  const state = await store.read()
  assert.equal(state.sessions.some((session) => !session.revokedAt), true)
})

test('permission denial, unknown role shape, string flags, and read failure fail closed', async () => {
  installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  lastMail = []
  setStaffMailerForTests(async (message) => {
    lastMail.push(message)
    return { ok: true }
  })
  const token = await loginAfterActivation('owner@example.com')

  const deniedPolicy = structuredClone(INITIAL_PERMISSIONS)
  deniedPolicy.revision = 2
  deniedPolicy.ADMIN.submitDS160 = false
  setPermissionsReaderForTests(async () => deniedPolicy)
  resetPermissionsCacheForTests()
  const denied = await authorizeStaff({ headers: { authorization: `Bearer ${token}` } }, 'submitDS160')
  assert.equal(denied.status, 403)
  const fill = await authorizeStaff({ headers: { authorization: `Bearer ${token}` } }, 'fillDS160')
  assert.equal(fill.ok, true)

  setPermissionsReaderForTests(async () => ({ ...INITIAL_PERMISSIONS, ADMIN: { ...INITIAL_PERMISSIONS.ADMIN, casesRead: 'yes' } }))
  resetPermissionsCacheForTests()
  const invalid = await authorizeStaff({ headers: { authorization: `Bearer ${token}` } }, 'casesRead')
  assert.equal(invalid.status, 503)

  setPermissionsReaderForTests(async () => { throw new Error('edge down') })
  resetPermissionsCacheForTests()
  const failed = await authorizeStaff({ headers: { authorization: `Bearer ${token}` } }, 'casesRead')
  assert.equal(failed.status, 503)
})

test('shared account stays an agent, both login paths work, and manual shutdown disables it', async () => {
  installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  lastMail = []
  setStaffMailerForTests(async (message) => {
    lastMail.push(message)
    return { ok: true }
  })
  const shared = await call('login', { body: { userId: 'admin2026', password: 'jsvisa2026' } })
  assert.equal(shared.status, 200)
  assert.equal(shared.json.role, 'AGENT')
  assert.equal(shared.json.shared, true)

  const adminToken = await loginAfterActivation('owner@example.com')
  const preview = await call('end-migration', { token: adminToken, body: {} })
  assert.equal(preview.json.preview, true)
  const ended = await call('end-migration', { token: adminToken, body: { confirm: true } })
  assert.equal(ended.status, 200)
  const blocked = await call('login', { body: { userId: 'admin2026', password: 'jsvisa2026' } })
  assert.equal(blocked.status, 401)
})

test('manual create, monday match, translation fallback, and group summary follow the spec', async () => {
  const creator = applyCreatorAssignment({}, { id: 'usr_dana', shared: false })
  assert.equal(creator.performingAgentUserId, 'usr_dana')
  assert.equal(creator.performingAgentSource, 'creator')

  const shared = applyCreatorAssignment({}, { id: 'shared-admin2026', shared: true })
  assert.equal(shared.performingAgentUserId, null)

  const monday = applyMondayAssignment({ createdSource: 'monday' }, { userId: 'usr_dana', reason: 'matched' })
  assert.equal(monday.performingAgentSource, 'monday_people')

  const unmatched = applyMondayAssignment({ createdSource: 'monday' }, { userId: null, reason: 'empty_column' })
  assert.equal(unmatched.performingAgentUserId, null)

  const translated = applyTranslateAssignment(unmatched, { id: 'usr_yoav', shared: false })
  assert.equal(translated.performingAgentUserId, 'usr_yoav')
  const kept = applyTranslateAssignment(translated, { id: 'usr_other', shared: false })
  assert.equal(kept.performingAgentUserId, 'usr_yoav')
  assert.equal(kept.translateLastSenderUserId, 'usr_other')

  assert.equal(groupAgentSummary([{ performingAgentEmail: 'dana@example.com' }, { performingAgentEmail: '' }]).label, 'שיוך חלקי')
  assert.equal(groupAgentSummary([{ performingAgentEmail: 'dana@example.com' }, { performingAgentEmail: 'yoav@example.com' }]).label, 'מספר סוכנים')
})

test('monday people matching uses the env column and does not invent an account', async () => {
  installEnv()
  const missing = await matchMondayPeople({ itemId: '1', env: {}, fetchImpl: async () => { throw new Error('no') } })
  assert.equal(missing.reason, 'missing_column_env')

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body)
    if (String(body.query).includes('ReadAssignee')) {
      return {
        ok: true,
        async text() {
          return JSON.stringify({
            data: { items: [{ id: '1', column_values: [{ persons_and_teams: [{ id: '9', kind: 'person' }] }] }] },
          })
        },
      }
    }
    return {
      ok: true,
      async text() {
        return JSON.stringify({ data: { users: [{ id: '9', email: 'nobody@example.com' }] } })
      },
    }
  }
  const unmatched = await matchMondayPeople({
    itemId: '1',
    env: { MONDAY_PEOPLE_COLUMN_ID: 'people', MONDAY_API_TOKEN: 'token' },
    fetchImpl,
  })
  assert.equal(unmatched.userId, null)
  assert.equal(unmatched.reason, 'no_portal_account')
})

test('monday people matching assigns one active personal account', async () => {
  const { store } = installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  lastMail = []
  setStaffMailerForTests(async (message) => {
    lastMail.push(message)
    return { ok: true }
  })
  const adminToken = await loginAfterActivation('owner@example.com')
  await call('users-create', {
    token: adminToken,
    body: { name: 'Dana', email: 'dana@example.com', sendActivation: true },
  })
  await loginAfterActivation('dana@example.com')
  const state = await store.read()
  const dana = state.users.find((user) => user.email === 'dana@example.com')

  const fetchImpl = async (_url, opts) => {
    const body = JSON.parse(opts.body)
    if (String(body.query).includes('ReadAssignee')) {
      return {
        ok: true,
        async text() {
          return JSON.stringify({
            data: { items: [{ id: '1', column_values: [{ persons_and_teams: [{ id: '9', kind: 'person' }] }] }] },
          })
        },
      }
    }
    return {
      ok: true,
      async text() {
        return JSON.stringify({ data: { users: [{ id: '9', email: 'Dana@Example.com' }] } })
      },
    }
  }
  const matched = await matchMondayPeople({
    itemId: '1',
    env: { MONDAY_PEOPLE_COLUMN_ID: 'people', MONDAY_API_TOKEN: 'token' },
    fetchImpl,
  })
  assert.equal(matched.userId, dana.id)
  assert.equal(matched.reason, 'matched')
})

test('outgoing translation body carries agent_email and webhook retries keep the field name', () => {
  const body = webhookBody({
    jobId: 'j',
    formId: 'f',
    applicantName: 'A',
    callbackUrl: 'https://example.com/cb',
    jobUrl: 'https://example.com/job',
    jobToken: 't',
    agent_email: 'dana@example.com',
  })
  assert.equal(body.agent_email, 'dana@example.com')
  const empty = webhookBody({
    jobId: 'j',
    formId: 'f',
    applicantName: 'A',
    callbackUrl: 'https://example.com/cb',
    jobUrl: 'https://example.com/job',
    jobToken: 't',
  })
  assert.equal(empty.agent_email, null)
})

test('public link request never reveals whether the email exists', async () => {
  installEnv()
  const unknown = await call('request-link', { body: { email: 'missing@example.com' } })
  assert.equal(unknown.json.message, 'אם הכתובת רשומה והחשבון זמין, נשלח אליך קישור להמשך')
})

test('pending account sets a first password from email without a mail link', async () => {
  const { store, mailed } = installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  const adminToken = await loginAfterActivation('owner@example.com')
  const created = await call('users-create', {
    token: adminToken,
    body: { name: 'Dana', email: 'dana@example.com', sendActivation: false },
  })
  assert.equal(created.status, 200)
  const mailBefore = mailed.length

  const check = await call('first-password-check', { body: { email: 'dana@example.com' } })
  assert.equal(check.status, 200)
  assert.equal(check.json.ok, true)
  assert.equal(check.json.message, undefined)

  const mismatch = await call('first-password', {
    body: { email: 'dana@example.com', password: 'correct-horse-battery', confirm: 'other-password-value' },
  })
  assert.equal(mismatch.json.error, 'הסיסמאות אינן זהות')

  const short = await call('first-password', {
    body: { email: 'dana@example.com', password: 'short', confirm: 'short' },
  })
  assert.equal(short.status, 400)
  assert.match(short.json.error, /8/)

  const saved = await call('first-password', {
    body: { email: 'dana@example.com', password: 'correct-horse-battery', confirm: 'correct-horse-battery' },
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.message, 'הסיסמה נשמרה. אפשר להתחבר כעת')
  assert.equal(mailed.length, mailBefore)

  const login = await call('login', { body: { email: 'dana@example.com', password: 'correct-horse-battery' } })
  assert.equal(login.status, 200)
  assert.equal(login.json.role, 'AGENT')

  const again = await call('first-password', {
    body: { email: 'dana@example.com', password: 'another-long-password', confirm: 'another-long-password' },
  })
  assert.equal(again.status, 400)

  const unknown = await call('first-password', {
    body: { email: 'nobody@example.com', password: 'correct-horse-battery', confirm: 'correct-horse-battery' },
  })
  assert.equal(unknown.status, 400)
  const state = await store.read()
  assert.equal(state.users.some((user) => user.email === 'nobody@example.com'), false)

  const shared = state.users.find((user) => user.shared)
  const sharedHash = shared.passwordHash
  const sharedAttempt = await call('first-password', {
    body: { email: 'admin2026', password: 'correct-horse-battery', confirm: 'correct-horse-battery' },
  })
  assert.equal(sharedAttempt.status, 400)
  assert.equal((await store.read()).users.find((user) => user.shared).passwordHash, sharedHash)

  const current = await store.read()
  const dana = current.users.find((user) => user.email === 'dana@example.com')
  dana.status = 'disabled'
  dana.passwordHash = ''
  await store.write(current)
  const disabled = await call('first-password-check', { body: { email: 'dana@example.com' } })
  assert.equal(disabled.status, 400)
})

test('a login write that overlaps disable keeps the account disabled', async () => {
  const { store } = installEnv()
  await bootstrapAdmin({ email: 'owner@example.com' })
  lastMail = []
  setStaffMailerForTests(async (message) => {
    lastMail.push(message)
    return { ok: true }
  })
  const adminToken = await loginAfterActivation('owner@example.com')
  await call('users-create', {
    token: adminToken,
    body: { name: 'Dana', email: 'dana@example.com' },
  })
  await call('first-password', {
    body: { email: 'dana@example.com', password: 'correct-horse-battery', confirm: 'correct-horse-battery' },
  })

  const originalWrite = store.write.bind(store)
  let writes = 0
  let release
  const held = new Promise((resolve) => { release = resolve })
  store.write = async (next) => {
    writes += 1
    if (writes === 1) await held
    return originalWrite(next)
  }

  const agentLogin = call('login', { body: { email: 'dana@example.com', password: 'correct-horse-battery' } })
  while (writes < 1) await new Promise((resolve) => setTimeout(resolve, 5))
  const state = await store.read()
  const dana = state.users.find((user) => user.email === 'dana@example.com')
  const disabled = await call('users-update', {
    token: adminToken,
    body: { userId: dana.id, status: 'disabled' },
  })
  assert.equal(disabled.status, 200)
  release()
  const loggedIn = await agentLogin
  assert.notEqual(loggedIn.status, 200)
  const after = await store.read()
  assert.equal(after.users.find((user) => user.email === 'dana@example.com').status, 'disabled')
})
