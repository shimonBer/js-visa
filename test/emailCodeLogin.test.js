import assert from 'node:assert/strict'
import test from 'node:test'

import { handleStaffApi } from '../lib/staffActions.js'
import {
  EMAIL_CODE_BAD,
  EMAIL_CODE_SENT,
  emailCodeLoginAvailable,
  hashLoginCode,
} from '../lib/emailCodeLogin.js'
import { resetEmailCodeLoginCacheForTests, setEmailCodeLoginReaderForTests } from '../lib/emailCodeFlags.js'
import { memoryEmailLoginStore, setEmailLoginStoreForTests } from '../lib/emailLoginStore.js'
import { setLoginMailerForTests } from '../lib/loginMail.js'
import { PHASE6_MIGRATION_SQL } from '../lib/phase6MigrationSql.js'
import { hashPassword } from '../lib/staffPassword.js'
import { resetPermissionsCacheForTests, setPermissionsReaderForTests } from '../lib/permissions.js'
import { memoryStaffStore, setStaffStoreForTests } from '../lib/staffStore.js'
import { setAuthFromDbReaderForTests } from '../lib/authDb.js'
import { flushAuthBackgroundForTests } from '../lib/authBackground.js'

const PERMISSIONS = {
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

async function call(action, { method = 'POST', body, ip = '203.0.113.10' } = {}) {
  const req = {
    method,
    url: `/api/staff?action=${action}`,
    headers: {
      host: 'localhost',
      'x-forwarded-for': ip,
    },
    body: body || {},
  }
  const res = mockRes()
  await handleStaffApi(req, res)
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : {}, headers: res.headers }
}

function lastCode(mailed) {
  const text = mailed.at(-1)?.text || ''
  const match = text.match(/(\d{6})/)
  if (!match) throw new Error('no code')
  return match[1]
}

async function installEnv({ flag = true } = {}) {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  delete process.env.RESEND_API_KEY
  delete process.env.VERCEL_ENV
  const staff = memoryStaffStore()
  const codes = memoryEmailLoginStore()
  setStaffStoreForTests(staff)
  setEmailLoginStoreForTests(codes)
  setPermissionsReaderForTests(async (key) => (key === 'jvisaPermissions' ? PERMISSIONS : null))
  resetPermissionsCacheForTests()
  setAuthFromDbReaderForTests(async () => false)
  setEmailCodeLoginReaderForTests(async () => flag)
  resetEmailCodeLoginCacheForTests()
  const mailed = []
  setLoginMailerForTests(async (message) => {
    mailed.push(message)
    return { ok: true }
  })
  const passwordHash = await hashPassword('correct-horse-battery')
  const state = await staff.read()
  state.users.push({
    id: 'usr_dana',
    name: 'Dana',
    email: 'dana@example.com',
    login: 'dana@example.com',
    role: 'AGENT',
    status: 'active',
    shared: false,
    passwordHash,
    passwordAlgo: 'argon2id',
    createdAt: new Date().toISOString(),
    activatedAt: new Date().toISOString(),
    lastLoginAt: null,
  })
  state.users.push({
    id: 'usr_disabled',
    name: 'Noa',
    email: 'disabled@example.com',
    login: 'disabled@example.com',
    role: 'AGENT',
    status: 'disabled',
    shared: false,
    passwordHash,
    passwordAlgo: 'argon2id',
    createdAt: new Date().toISOString(),
    activatedAt: new Date().toISOString(),
    lastLoginAt: null,
  })
  await staff.write(state)
  return { staff, codes, mailed }
}

function resetEnv() {
  setEmailLoginStoreForTests(null)
  setEmailCodeLoginReaderForTests(null)
  setLoginMailerForTests(null)
  setAuthFromDbReaderForTests(null)
  resetEmailCodeLoginCacheForTests()
}

test('email-code login stays off when the Edge Config key is missing', async () => {
  setEmailCodeLoginReaderForTests(async () => false)
  resetEmailCodeLoginCacheForTests()
  try {
    assert.equal(await emailCodeLoginAvailable(), false)
    const options = await call('login-options', { method: 'GET' })
    assert.equal(options.status, 200)
    assert.equal(options.json.emailCodeLogin, false)
    const blocked = await call('request-email-code', { body: { email: 'dana@example.com' } })
    assert.equal(blocked.status, 404)
  } finally {
    resetEnv()
  }
})

test('production hides email-code login when RESEND_API_KEY is missing', async () => {
  await installEnv({ flag: true })
  process.env.VERCEL_ENV = 'production'
  delete process.env.RESEND_API_KEY
  resetEmailCodeLoginCacheForTests()
  try {
    assert.equal(await emailCodeLoginAvailable(), false)
    const options = await call('login-options', { method: 'GET' })
    assert.equal(options.json.emailCodeLogin, false)
  } finally {
    delete process.env.VERCEL_ENV
    resetEnv()
  }
})

test('known, unknown, and disabled emails get the same send response and only a hash is stored', async () => {
  const { codes, mailed } = await installEnv()
  try {
    const known = await call('request-email-code', { body: { email: 'dana@example.com' } })
    const unknown = await call('request-email-code', { body: { email: 'missing@example.com' } })
    const disabled = await call('request-email-code', { body: { email: 'disabled@example.com' } })
    assert.equal(known.status, 200)
    assert.equal(unknown.status, 200)
    assert.equal(disabled.status, 200)
    assert.equal(known.json.message, EMAIL_CODE_SENT)
    assert.equal(unknown.json.message, EMAIL_CODE_SENT)
    assert.equal(disabled.json.message, EMAIL_CODE_SENT)
    assert.equal(mailed.length, 1)
    assert.equal(codes.codes.length, 1)
    const code = lastCode(mailed)
    assert.notEqual(codes.codes[0].codeHash, code)
    assert.equal(codes.codes[0].codeHash, hashLoginCode('dana@example.com', code))
    assert.equal(JSON.stringify(codes.codes).includes(code), false)
  } finally {
    resetEnv()
  }
})

test('a valid code logs the staff user in, then rejects reuse, expiry, and five wrong attempts', async () => {
  const { codes, mailed, staff } = await installEnv()
  try {
    await call('request-email-code', { body: { email: 'dana@example.com' } })
    const code = lastCode(mailed)
    const login = await call('verify-email-code', { body: { email: 'dana@example.com', code } })
    assert.equal(login.status, 200)
    assert.equal(login.json.role, 'AGENT')
    assert.equal(login.json.shared, false)
    assert.equal(login.json.user.email, 'dana@example.com')
    assert.ok(login.json.token)
    const reused = await call('verify-email-code', { body: { email: 'dana@example.com', code } })
    assert.equal(reused.status, 401)
    assert.equal(reused.json.error, EMAIL_CODE_BAD)

    codes.codes[0].createdAt = new Date(Date.now() - 120_000).toISOString()
    await call('request-email-code', { body: { email: 'dana@example.com' } })
    const fresh = lastCode(mailed)
    codes.codes.at(-1).expiresAt = new Date(Date.now() - 1000).toISOString()
    const expired = await call('verify-email-code', { body: { email: 'dana@example.com', code: fresh } })
    assert.equal(expired.status, 401)

    codes.codes.at(-1).createdAt = new Date(Date.now() - 120_000).toISOString()
    await call('request-email-code', { body: { email: 'dana@example.com' } })
    const lockedCode = lastCode(mailed)
    for (let i = 0; i < 5; i += 1) {
      const wrong = await call('verify-email-code', { body: { email: 'dana@example.com', code: '000000' } })
      assert.equal(wrong.status, 401)
      assert.equal(wrong.json.error, EMAIL_CODE_BAD)
    }
    const afterLock = await call('verify-email-code', { body: { email: 'dana@example.com', code: lockedCode } })
    assert.equal(afterLock.status, 401)

    const disabled = await call('verify-email-code', { body: { email: 'disabled@example.com', code: '123456' } })
    assert.equal(disabled.status, 401)
    assert.equal(disabled.json.error, EMAIL_CODE_BAD)

    await flushAuthBackgroundForTests()
    const state = await staff.read()
    assert.equal(state.audit.some((row) => row.action === 'login' && row.result === 'ok' && row.detail === 'email-code'), true)
  } finally {
    resetEnv()
  }
})

test('send is rate-limited per email and password login still works for staff and admin2026', async () => {
  const { codes, mailed } = await installEnv()
  try {
    for (let i = 0; i < 5; i += 1) {
      const sent = await call('request-email-code', { body: { email: 'dana@example.com' }, ip: `198.51.100.${i}` })
      assert.equal(sent.status, 200)
      if (codes.codes.length) codes.codes.at(-1).createdAt = new Date(Date.now() - 120_000).toISOString()
    }
    const limited = await call('request-email-code', { body: { email: 'dana@example.com' }, ip: '198.51.100.20' })
    assert.equal(limited.status, 429)
    assert.equal(mailed.length, 5)

    const password = await call('login', { body: { email: 'dana@example.com', password: 'correct-horse-battery' } })
    assert.equal(password.status, 200)
    const shared = await call('login', { body: { userId: 'admin2026', password: 'jsvisa2026' } })
    assert.equal(shared.status, 200)
    assert.equal(shared.json.shared, true)
    assert.equal(shared.json.role, 'AGENT')
    const bad = await call('login', { body: { email: 'dana@example.com', password: 'wrong-password' } })
    assert.equal(bad.status, 401)
    assert.equal(bad.json.error, 'אימייל או סיסמה שגויים')
  } finally {
    resetEnv()
  }
})

test('email login migration is additive', () => {
  assert.match(PHASE6_MIGRATION_SQL, /CREATE TABLE IF NOT EXISTS email_login_codes/)
  assert.match(PHASE6_MIGRATION_SQL, /CREATE TABLE IF NOT EXISTS email_login_requests/)
  assert.doesNotMatch(PHASE6_MIGRATION_SQL, /\bDROP\b/i)
  assert.doesNotMatch(PHASE6_MIGRATION_SQL, /\bDELETE\b/i)
})
