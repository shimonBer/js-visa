import assert from 'node:assert/strict'
import test from 'node:test'

import { handleStaffApi } from '../lib/staffActions.js'
import { flushAuthBackgroundForTests } from '../lib/authBackground.js'
import { resolveStaffSession } from '../lib/staffAuthorize.js'
import { hashPassword } from '../lib/staffPassword.js'
import { resetPermissionsCacheForTests, setPermissionsReaderForTests } from '../lib/permissions.js'
import { buildSessionToken } from '../lib/staffSession.js'
import { blobStaffStore, setStaffStoreForTests } from '../lib/staffStore.js'
import { setAuthFromDbReaderForTests } from '../lib/authDb.js'
import { resetShadowDbForTests, setShadowDbQueryForTests } from '../lib/shadowDb.js'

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

async function call(action, { body, token } = {}) {
  const res = mockRes()
  await handleStaffApi({
    method: 'POST',
    url: `/api/staff?action=${action}`,
    headers: {
      host: 'localhost',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body || {},
  }, res)
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : {} }
}

function staffBlob(state, { putDelayMs = 0 } = {}) {
  let current = state
  let puts = 0
  const store = blobStaffStore('test-token', {
    async get() {
      return {
        statusCode: 200,
        stream: new Response(JSON.stringify(current)).body,
        blob: { etag: 'etag-1' },
      }
    },
    async put(_path, body) {
      puts += 1
      if (putDelayMs) await new Promise((resolve) => setTimeout(resolve, putDelayMs))
      current = JSON.parse(body)
      return { etag: 'etag-2' }
    },
  })
  return { store, puts: () => puts, current: () => current }
}

test('DB-mode login returns before a slow Blob mirror finishes', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  setPermissionsReaderForTests(async (key) => (key === 'jvisaPermissions' ? PERMISSIONS : null))
  resetPermissionsCacheForTests()
  setAuthFromDbReaderForTests(async () => true)
  resetShadowDbForTests()
  const passwordHash = await hashPassword('correct-horse-battery')
  const queries = []
  setShadowDbQueryForTests(async (query) => {
    queries.push(query)
    if (query.includes('FROM staff_users')) {
      return [{
        user_id: 'usr_1',
        email: 'dana@example.com',
        name: 'Dana',
        role: 'AGENT',
        status: 'active',
        shared: false,
        password_hash: passwordHash,
        password_algo: 'argon2id',
        migration: { sharedLoginEnabled: true },
      }]
    }
    if (query.includes('INSERT INTO sessions')) return [{ session_id: 'ses_1' }]
    if (query.includes('FROM permissions')) return [{ policy: PERMISSIONS }]
    return []
  })
  const blob = staffBlob({
    schemaVersion: 2,
    users: [{
      id: 'usr_1',
      email: 'dana@example.com',
      name: 'Dana',
      role: 'AGENT',
      status: 'active',
      shared: false,
      passwordHash,
      passwordAlgo: 'argon2id',
    }],
    sessions: [],
    migration: { sharedLoginEnabled: true },
  }, { putDelayMs: 250 })
  setStaffStoreForTests(blob.store)
  try {
    const started = Date.now()
    const result = await call('login', { body: { email: 'dana@example.com', password: 'correct-horse-battery' } })
    const elapsed = Date.now() - started
    assert.equal(result.status, 200)
    assert.ok(result.json.token)
    assert.equal(blob.puts(), 0)
    assert.ok(elapsed < 250, `login waited ${elapsed}ms`)
    assert.equal(queries.filter((query) => query.includes('lower(u.email)')).length, 1)
    await flushAuthBackgroundForTests()
    assert.equal(blob.puts(), 1)
  } finally {
    setStaffStoreForTests(null)
    setAuthFromDbReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowDbForTests()
    setPermissionsReaderForTests(null)
    resetPermissionsCacheForTests()
  }
})

test('DB-mode logout revokes the session in Postgres before responding', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  setPermissionsReaderForTests(async (key) => (key === 'jvisaPermissions' ? PERMISSIONS : null))
  resetPermissionsCacheForTests()
  setAuthFromDbReaderForTests(async () => true)
  resetShadowDbForTests()
  const revoked = []
  setShadowDbQueryForTests(async (query, params) => {
    if (query.includes('LEFT JOIN sessions')) {
      return [{
        user_id: 'usr_1',
        email: 'dana@example.com',
        name: 'Dana',
        role: 'AGENT',
        status: 'active',
        shared: false,
        session_id: 'ses_live',
        session_user_id: 'usr_1',
        revoked_at: null,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        migration: { sharedLoginEnabled: true },
      }]
    }
    if (query.includes('FROM permissions')) return [{ policy: PERMISSIONS }]
    if (query.includes('UPDATE sessions SET revoked_at')) {
      revoked.push(params[0])
      return []
    }
    return []
  })
  const blob = staffBlob({
    schemaVersion: 2,
    users: [],
    sessions: [{ id: 'ses_live', userId: 'usr_1', expiresAt: Date.now() + 60_000, revokedAt: null }],
    migration: { sharedLoginEnabled: true },
  }, { putDelayMs: 250 })
  setStaffStoreForTests(blob.store)
  const token = buildSessionToken({ userId: 'usr_1', sessionId: 'ses_live', expiresAt: Date.now() + 60_000 })
  try {
    const result = await call('logout', { token })
    assert.equal(result.status, 200)
    assert.deepEqual(revoked, ['ses_live'])
    assert.equal(blob.puts(), 0)
    await flushAuthBackgroundForTests()
    assert.equal(blob.current().sessions[0].revokedAt > 0, true)
  } finally {
    setStaffStoreForTests(null)
    setAuthFromDbReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowDbForTests()
    setPermissionsReaderForTests(null)
    resetPermissionsCacheForTests()
  }
})

test('DB-mode session checks use one joined query and reject a disabled account', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  setAuthFromDbReaderForTests(async () => true)
  resetShadowDbForTests()
  let reads = 0
  setShadowDbQueryForTests(async (query) => {
    reads += 1
    assert.match(query, /LEFT JOIN sessions/)
    return [{
      user_id: 'usr_1',
      role: 'AGENT',
      status: 'disabled',
      shared: false,
      session_id: 'ses_live',
      session_user_id: 'usr_1',
      revoked_at: null,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      migration: { sharedLoginEnabled: true },
    }]
  })
  const token = buildSessionToken({ userId: 'usr_1', sessionId: 'ses_live', expiresAt: Date.now() + 60_000 })
  try {
    const session = await resolveStaffSession({ headers: { authorization: `Bearer ${token}` } })
    assert.equal(session.ok, false)
    assert.equal(session.status, 401)
    assert.equal(reads, 1)
  } finally {
    setAuthFromDbReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowDbForTests()
  }
})
