import assert from 'node:assert/strict'
import test from 'node:test'

import { handleStaffApi } from '../lib/staffActions.js'
import { hashPassword } from '../lib/staffPassword.js'
import { resetPermissionsCacheForTests, setPermissionsReaderForTests } from '../lib/permissions.js'
import { blobStaffStore, setStaffStoreForTests } from '../lib/staffStore.js'
import { setAuthFromDbReaderForTests } from '../lib/authDb.js'
import { flushAuthBackgroundForTests } from '../lib/authBackground.js'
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

async function login(email, password) {
  const res = mockRes()
  await handleStaffApi({
    method: 'POST',
    url: '/api/staff?action=login',
    headers: { host: 'localhost' },
    body: { email, password },
  }, res)
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : {} }
}

function blobStoreWithOneConflict(state) {
  let etag = 1
  let puts = 0
  const store = blobStaffStore('test-token', {
    async get() {
      return {
        statusCode: 200,
        stream: new Response(JSON.stringify(state)).body,
        blob: { etag: `etag-${etag}` },
      }
    },
    async put(_path, body, options) {
      puts += 1
      if (puts === 1) {
        etag += 1
        throw new Error('Vercel Blob: Precondition failed: ETag mismatch.')
      }
      assert.equal(options.ifMatch, `etag-${etag}`)
      state = JSON.parse(body)
      etag += 1
      return { etag: `etag-${etag}` }
    },
  })
  return {
    store,
    current: () => state,
  }
}

test('login retries a Blob ETag mismatch and succeeds when authFromDb is off', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  setPermissionsReaderForTests(async (key) => (key === 'jvisaPermissions' ? PERMISSIONS : null))
  resetPermissionsCacheForTests()
  setAuthFromDbReaderForTests(async () => false)
  const passwordHash = await hashPassword('correct-horse-battery')
  const harness = blobStoreWithOneConflict({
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
    tokens: [],
    audit: [],
    rateLimits: {},
    migration: { sharedLoginEnabled: true },
    bootstrap: {},
  })
  setStaffStoreForTests(harness.store)
  try {
    const result = await login('dana@example.com', 'correct-horse-battery')
    assert.equal(result.status, 200)
    assert.equal(harness.current().sessions.length, 1)
  } finally {
    setStaffStoreForTests(null)
    setAuthFromDbReaderForTests(null)
    setPermissionsReaderForTests(null)
    resetPermissionsCacheForTests()
  }
})

test('login in DB mode still succeeds when the Blob mirror hits an ETag mismatch', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-for-staff-users'
  setPermissionsReaderForTests(async (key) => (key === 'jvisaPermissions' ? PERMISSIONS : null))
  resetPermissionsCacheForTests()
  setAuthFromDbReaderForTests(async () => true)
  resetShadowDbForTests()
  const passwordHash = await hashPassword('correct-horse-battery')
  setShadowDbQueryForTests(async (query) => {
    if (query.includes('FROM staff_users')) {
      return [{
        user_id: 'usr_1',
        email: 'dana@example.com',
        login: '',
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
  const store = blobStaffStore('test-token', {
    async get() {
      return {
        statusCode: 200,
        stream: new Response(JSON.stringify({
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
        })).body,
        blob: { etag: 'etag-1' },
      }
    },
    async put() {
      throw new Error('Vercel Blob: Precondition failed: ETag mismatch.')
    },
  })
  setStaffStoreForTests(store)
  try {
    const result = await login('dana@example.com', 'correct-horse-battery')
    assert.equal(result.status, 200)
    assert.ok(result.json.token)
    await flushAuthBackgroundForTests()
  } finally {
    setStaffStoreForTests(null)
    setAuthFromDbReaderForTests(null)
    setShadowDbQueryForTests(null)
    resetShadowDbForTests()
    setPermissionsReaderForTests(null)
    resetPermissionsCacheForTests()
  }
})
