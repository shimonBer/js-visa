/**
 * Staff user records and the shared migration account.
 * The shared login stays an AGENT until an admin ends migration.
 */
import { findStaffUser, verifyPassword as verifyPbkdf2 } from './staffAuth.js'
import { hashPassword, isArgon2Hash, normalizeEmail, verifyArgon2 } from './staffPassword.js'
import {
  SHARED_LOGIN,
  SHARED_USER_ID,
  appendAudit,
  findAdmin,
  findSharedUser,
  findUserByEmail,
  findUserById,
  getStaffStore,
  newId,
} from './staffStore.js'

export async function ensureSharedAccount(state) {
  let shared = findSharedUser(state)
  if (shared) {
    shared.role = 'AGENT'
    shared.shared = true
    shared.login = shared.login || SHARED_LOGIN
    if (state.migration.sharedLoginEnabled === false) shared.status = 'disabled'
    return shared
  }

  let passwordHash = ''
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const legacy = await findStaffUser(process.env.BLOB_READ_WRITE_TOKEN, SHARED_LOGIN)
      passwordHash = legacy?.password_hash || ''
    } catch {
      passwordHash = ''
    }
  }
  if (!passwordHash) {
    passwordHash =
      '100000:e274411bac43140bfaa987bc9b5391ef:6fd5fa2b4abde3feedafab837b9b67a486f63c8fdcd6de7a16dfd5d448322d8f80f3962c419ca6ac91ab42ad17e26fa57e422f388d0e61797576639e9f6c5bc6'
  }

  shared = {
    id: SHARED_USER_ID,
    name: 'חשבון משותף',
    email: '',
    login: SHARED_LOGIN,
    role: 'AGENT',
    status: state.migration.sharedLoginEnabled === false ? 'disabled' : 'active',
    shared: true,
    passwordHash,
    passwordAlgo: 'pbkdf2',
    createdAt: new Date().toISOString(),
    activatedAt: new Date().toISOString(),
    lastLoginAt: null,
  }
  state.users.push(shared)
  return shared
}

export async function verifyUserPassword(user, password) {
  if (!user?.passwordHash) return false
  if (isArgon2Hash(user.passwordHash) || user.passwordAlgo === 'argon2id') {
    return verifyArgon2(password, user.passwordHash)
  }
  return verifyPbkdf2(password, user.passwordHash)
}

export async function setUserPassword(user, password) {
  user.passwordHash = await hashPassword(password)
  user.passwordAlgo = 'argon2id'
  user.status = 'active'
  user.activatedAt = user.activatedAt || new Date().toISOString()
}

export function createPendingAgent({ name, email }) {
  const now = new Date().toISOString()
  return {
    id: newId('usr'),
    name: String(name || '').trim(),
    email: normalizeEmail(email),
    login: normalizeEmail(email),
    role: 'AGENT',
    status: 'pending',
    shared: false,
    passwordHash: '',
    passwordAlgo: '',
    createdAt: now,
    activatedAt: null,
    lastLoginAt: null,
  }
}

export function createPendingAdmin({ email, name = 'בעל הפורטל' }) {
  const now = new Date().toISOString()
  return {
    id: newId('usr'),
    name: String(name || 'בעל הפורטל').trim() || 'בעל הפורטל',
    email: normalizeEmail(email),
    login: normalizeEmail(email),
    role: 'ADMIN',
    status: 'pending',
    shared: false,
    passwordHash: '',
    passwordAlgo: '',
    createdAt: now,
    activatedAt: null,
    lastLoginAt: null,
  }
}

/**
 * One-time admin bootstrap. Re-runs never create a second admin or change a password.
 * @param {{ email: string, store?: object }} input
 */
export async function bootstrapAdmin({ email, store = getStaffStore() } = {}) {
  const ownerEmail = normalizeEmail(email)
  if (!ownerEmail || !ownerEmail.includes('@')) {
    return { ok: false, error: 'JVISA_OWNER_EMAIL is required' }
  }
  const state = await store.read()
  await ensureSharedAccount(state)

  const existingAdmin = findAdmin(state)
  if (existingAdmin || state.bootstrap.adminUserId) {
    const admin = existingAdmin || findUserById(state, state.bootstrap.adminUserId)
    appendAudit(state, {
      action: 'bootstrapAdmin',
      result: 'exists',
      targetId: admin?.id || state.bootstrap.adminUserId,
      detail: 'rerun',
    })
    await store.write(state)
    return { ok: true, created: false, userId: admin?.id || state.bootstrap.adminUserId, status: admin?.status || 'pending' }
  }

  const taken = findUserByEmail(state, ownerEmail)
  if (taken) {
    appendAudit(state, { action: 'bootstrapAdmin', result: 'conflict', detail: 'email_taken' })
    await store.write(state)
    return { ok: false, error: 'email_taken', userId: taken.id }
  }

  const admin = createPendingAdmin({ email: ownerEmail })
  state.users.push(admin)
  state.bootstrap = { adminUserId: admin.id, createdAt: admin.createdAt }
  appendAudit(state, { action: 'bootstrapAdmin', result: 'created', targetId: admin.id, actorKind: 'system' })
  await store.write(state)

  const again = await store.read()
  const admins = again.users.filter((user) => user.role === 'ADMIN' && user.shared !== true)
  if (admins.length !== 1) {
    return { ok: false, error: 'admin_conflict' }
  }
  return { ok: true, created: true, userId: admin.id, status: admin.status }
}

export async function loadStaffState() {
  const store = getStaffStore()
  const state = await store.read()
  const before = state.users.length
  await ensureSharedAccount(state)
  if (state.users.length !== before) await store.write(state)
  return { store, state }
}
