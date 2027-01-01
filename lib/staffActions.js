/**
 * Staff login, activation, reset, and user-management actions.
 */
import { authorizeStaff, staffCapabilities } from './staffAuthorize.js'
import { actionLink, portalOrigin, sendStaffLink, staffMailConfigured } from './staffMail.js'
import { isEmailLike, normalizeEmail, passwordPolicyError } from './staffPassword.js'
import { applySessionCookie, buildSessionToken, requestSource } from './staffSession.js'
import {
  appendAudit,
  createSession,
  findAdmin,
  findLiveToken,
  findSharedUser,
  findUserByEmail,
  findUserById,
  issueActionToken,
  linkRateLimited,
  loginRateLimited,
  publicUser,
  revokeUserSessions,
  revokeUserTokens,
} from './staffStore.js'
import {
  createPendingAgent,
  loadStaffState,
  setUserPassword,
  verifyUserPassword,
} from './staffUsers.js'
import { capabilitiesFor, loadPermissions } from './permissions.js'
import { scheduleAuthBackground } from './authBackground.js'
import {
  consumeStaffEmailCode,
  EMAIL_CODE_BAD,
  emailCodeLoginAvailable,
  requestStaffEmailCode,
} from './emailCodeLogin.js'

export const LINK_PUBLIC_MESSAGE = 'אם הכתובת רשומה והחשבון זמין, נשלח אליך קישור להמשך'

async function readBodyJson(req) {
  if (typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)) return req.body
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return {}
  }
}

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

async function issueAndMaybeSend({ state, user, purpose, req, deliver }) {
  const issued = issueActionToken(state, user, purpose)
  const origin = portalOrigin(req)
  const url = actionLink(origin, purpose, issued.raw)
  let mailed = { ok: false, skipped: true }
  if (deliver !== false && user.email) {
    mailed = await sendStaffLink({ to: user.email, purpose, url })
  }
  return { issued, url, mailed }
}

export async function handleStaffApi(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const action = url.searchParams.get('action') || ''

  try {
    if (req.method === 'GET' && action === 'login-options') return await loginOptions(req, res)
    if (req.method === 'POST' && action === 'login') return await login(req, res)
    if (req.method === 'POST' && action === 'request-email-code') return await requestEmailCode(req, res)
    if (req.method === 'POST' && action === 'verify-email-code') return await verifyEmailCode(req, res)
    if (req.method === 'POST' && action === 'logout') return await logout(req, res)
    if (req.method === 'POST' && action === 'refresh') return await refresh(req, res)
    if (req.method === 'GET' && action === 'me') return await me(req, res)
    if (req.method === 'POST' && action === 'request-link') return await requestLink(req, res)
    if (req.method === 'POST' && action === 'first-password-check') return await firstPasswordCheck(req, res)
    if (req.method === 'POST' && action === 'first-password') return await firstPassword(req, res)
    if (req.method === 'GET' && action === 'inspect-link') return await inspectLink(req, res, url)
    if (req.method === 'POST' && action === 'set-password') return await setPassword(req, res)
    if (req.method === 'POST' && action === 'change-password') return await changePassword(req, res)
    if (req.method === 'GET' && action === 'users') return await listUsers(req, res)
    if (req.method === 'POST' && action === 'users-create') return await createUser(req, res)
    if (req.method === 'POST' && action === 'users-update') return await updateUser(req, res)
    if (req.method === 'POST' && action === 'users-link') return await adminLink(req, res)
    if (req.method === 'POST' && action === 'end-migration') return await endMigration(req, res)
    if (req.method === 'GET' && action === 'audit') return await readAudit(req, res)
    return json(res, 404, { error: 'Unknown action' })
  } catch (err) {
    if (err?.code === 'STAFF_CONFLICT') {
      return json(res, 409, { error: 'הפעולה התנגשה בפעולה אחרת. נסו שוב' })
    }
    console.error('[staff]', err?.message || err)
    return json(res, 500, { error: 'שגיאת שרת' })
  }
}

function logAuthTiming(fields) {
  console.log('[jvisa-auth-timing]', JSON.stringify(fields))
}

async function loginOptions(_req, res) {
  const emailCodeLogin = await emailCodeLoginAvailable()
  res.setHeader('Cache-Control', 'no-store')
  return json(res, 200, { emailCodeLogin })
}

async function emailCodeUnavailable(res) {
  return json(res, 404, { error: 'Unknown action' })
}

async function findLoginUserByEmail(email) {
  const { isAuthFromDbOn, readDbLoginUser } = await import('./authDb.js')
  if (await isAuthFromDbOn()) {
    const row = await readDbLoginUser(email)
    return row?.user || null
  }
  const { state } = await loadStaffState()
  return findUserByEmail(state, email)
}

async function auditEmailCode(event) {
  try {
    const { store, state } = await loadStaffState()
    appendAudit(state, event)
    await store.write(state, { dualWrite: false })
  } catch (err) {
    if (err?.code !== 'STAFF_CONFLICT') {
      console.warn('[jvisa-auth] email-code audit failed', err?.message || err)
    }
  }
}

async function requestEmailCode(req, res) {
  if (!(await emailCodeLoginAvailable())) {
    return emailCodeUnavailable(res)
  }
  const body = await readBodyJson(req)
  const email = String(body.email || '').trim()
  if (!email) return json(res, 400, { error: 'חסרה כתובת אימייל' })
  try {
    const result = await requestStaffEmailCode({
      email,
      ip: requestSource(req),
      findUser: findLoginUserByEmail,
    })
    if (result.audit) {
      scheduleAuthBackground(() => auditEmailCode({
        action: 'emailCodeRequest',
        actorKind: 'anonymous',
        targetId: result.audit.targetId || null,
        result: result.audit.result,
        detail: result.audit.detail,
      }))
    }
    if (!result.ok) return json(res, result.status || 429, { error: result.error })
    return json(res, 200, {
      ok: true,
      message: result.message,
      cooldownSeconds: result.cooldownSeconds,
    })
  } catch (err) {
    console.warn('[jvisa-auth] email-code request failed', err?.message || err)
    return json(res, 503, { error: 'לא ניתן לשלוח קוד כרגע. נסו שוב בעוד רגע' })
  }
}

async function issueEmailCodeSession(req, res, user) {
  const { isAuthFromDbOn, recordDbLogin } = await import('./authDb.js')
  const dbMode = await isAuthFromDbOn()
  const { getStaffStore } = await import('./staffStore.js')
  const store = getStaffStore()
  let session
  if (dbMode) {
    session = createSession({ sessions: [] }, user, { shared: false })
    try {
      const recorded = await recordDbLogin(user, session)
      if (!recorded) return json(res, 401, { error: EMAIL_CODE_BAD })
    } catch (err) {
      console.warn('[jvisa-auth] db email-code login write failed', err?.message || err)
      return json(res, 503, { error: 'לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע' })
    }
    scheduleAuthBackground(async () => {
      const state = await store.read()
      const fresh = findUserById(state, user.id)
      if (fresh) fresh.lastLoginAt = user.lastLoginAt
      if (!state.sessions.some((row) => row.id === session.id)) state.sessions.push(session)
      appendAudit(state, {
        actorId: user.id,
        actorKind: 'staff',
        action: 'login',
        result: 'ok',
        detail: 'email-code',
      })
      await store.write(state, { dualWrite: false })
    })
  } else {
    const loaded = await loadStaffState()
    const fresh = findUserByEmail(loaded.state, user.email)
    if (!fresh || fresh.status !== 'active' || fresh.shared) {
      return json(res, 401, { error: EMAIL_CODE_BAD })
    }
    session = createSession(loaded.state, fresh, { shared: false })
    appendAudit(loaded.state, {
      actorId: fresh.id,
      actorKind: 'staff',
      action: 'login',
      result: 'ok',
      detail: 'email-code',
    })
    await loaded.store.write(loaded.state)
    user = fresh
  }

  const token = buildSessionToken({ userId: user.id, sessionId: session.id, expiresAt: session.expiresAt })
  applySessionCookie(res, req, token)
  const loaded = await loadPermissions()
  const role = user.role
  return json(res, 200, {
    token,
    user: publicUser(user),
    role,
    shared: false,
    isAdmin: role === 'ADMIN',
    permissions: loaded.ok ? capabilitiesFor(loaded.policy, role) : {},
    permissionsReady: loaded.ok,
    revision: loaded.ok ? loaded.policy.revision : null,
  })
}

async function verifyEmailCode(req, res) {
  if (!(await emailCodeLoginAvailable())) {
    return emailCodeUnavailable(res)
  }
  const body = await readBodyJson(req)
  const email = String(body.email || '').trim()
  const code = String(body.code || '').trim()
  if (!email || !code) return json(res, 400, { error: 'חסרים אימייל או קוד' })

  try {
    const consumed = await consumeStaffEmailCode({ email, code })
    if (!consumed.ok) {
      scheduleAuthBackground(() => auditEmailCode({
        action: 'login',
        actorKind: 'anonymous',
        result: 'deny',
        detail: consumed.reason || 'email-code',
      }))
      return json(res, 401, { error: EMAIL_CODE_BAD })
    }
    const user = await findLoginUserByEmail(consumed.email)
    if (!user || user.shared || user.status !== 'active') {
      scheduleAuthBackground(() => auditEmailCode({
        action: 'login',
        actorKind: 'anonymous',
        result: 'deny',
        detail: 'email-code',
      }))
      return json(res, 401, { error: EMAIL_CODE_BAD })
    }
    return await issueEmailCodeSession(req, res, user)
  } catch (err) {
    console.warn('[jvisa-auth] email-code verify failed', err?.message || err)
    return json(res, 503, { error: 'לא ניתן לבדוק את הקוד כרגע. נסו שוב בעוד רגע' })
  }
}

async function mirrorLoginToBlob(store, identifier, password, sessionFactory, writeOptions) {
  let lastConflict = null
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const state = await store.read()
    const { ensureSharedAccount } = await import('./staffUsers.js')
    await ensureSharedAccount(state)
    let user = null
    if (isEmailLike(identifier)) user = findUserByEmail(state, identifier)
    else {
      const shared = findSharedUser(state)
      if (shared && String(shared.login) === identifier) user = shared
    }
    if (!user || user.status !== 'active' || !(await verifyUserPassword(user, password))) {
      return { ok: false, status: 401 }
    }
    const session = sessionFactory ? sessionFactory(state, user) : createSession(state, user, { shared: user.shared === true })
    appendAudit(state, {
      actorId: user.id,
      actorKind: user.shared ? 'shared' : 'staff',
      action: 'login',
      result: 'ok',
    })
    try {
      await store.write(state, writeOptions)
      return { ok: true, user, session }
    } catch (err) {
      if (err?.code !== 'STAFF_CONFLICT') throw err
      lastConflict = err
    }
  }
  throw lastConflict || new Error('staff store changed')
}

async function login(req, res) {
  const started = Date.now()
  const body = await readBodyJson(req)
  const identifier = String(body.email || body.userId || '').trim()
  const password = String(body.password || '')
  if (!identifier || !password) return json(res, 400, { error: 'חסרים אימייל או סיסמה' })

  const { isAuthFromDbOn, readDbLoginUser, recordDbLogin } = await import('./authDb.js')
  const flagStarted = Date.now()
  const dbMode = await isAuthFromDbOn()
  const flagMs = Date.now() - flagStarted
  let store
  let state
  let blobMs = 0
  let dbMs = 0
  let passwordMs = 0
  let liveLogin = null
  if (dbMode) {
    const { getStaffStore } = await import('./staffStore.js')
    store = getStaffStore()
    const blobStarted = Date.now()
    const dbStarted = Date.now()
    try {
      const [blobState, loginRow] = await Promise.all([
        store.read().then((value) => {
          blobMs = Date.now() - blobStarted
          return value
        }),
        readDbLoginUser(identifier).then((value) => {
          dbMs = Date.now() - dbStarted
          return value
        }),
      ])
      state = blobState
      liveLogin = loginRow
    } catch (err) {
      console.warn('[jvisa-auth] db login check failed', err?.message || err)
      return json(res, 503, { error: 'לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע' })
    }
  } else {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        ;({ store, state } = await loadStaffState())
        break
      } catch (err) {
        if (err?.code !== 'STAFF_CONFLICT' || attempt === 3) throw err
      }
    }
  }
  const source = requestSource(req)
  if (loginRateLimited(state, identifier.toLowerCase(), source)) {
    try {
      await store.write(state, dbMode ? { dualWrite: false } : undefined)
    } catch (err) {
      if (err?.code !== 'STAFF_CONFLICT') throw err
    }
    logAuthTiming({ action: 'login', dbMode, result: 'rate', flagMs, blobMs, dbMs, totalMs: Date.now() - started })
    return json(res, 429, { error: 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות' })
  }

  let user = null
  if (dbMode) {
    user = liveLogin?.user || null
    if (user?.shared && liveLogin.migration.sharedLoginEnabled === false) {
      logAuthTiming({ action: 'login', dbMode, result: 'shared-off', flagMs, blobMs, dbMs, totalMs: Date.now() - started })
      return json(res, 401, { error: 'הכניסה המשותפת הושבתה' })
    }
  } else if (isEmailLike(identifier)) {
    user = findUserByEmail(state, identifier)
  } else {
    const shared = findSharedUser(state)
    if (shared && String(shared.login) === identifier) user = shared
  }

  const passwordStarted = Date.now()
  const ok = user && user.status === 'active' && await verifyUserPassword(user, password)
  passwordMs = Date.now() - passwordStarted
  if (!ok) {
    if (!dbMode) {
      appendAudit(state, { action: 'login', result: 'deny', actorKind: 'anonymous', detail: 'invalid' })
      try {
        await store.write(state)
      } catch (err) {
        if (err?.code !== 'STAFF_CONFLICT') throw err
      }
    } else {
      scheduleAuthBackground(async () => {
        appendAudit(state, { action: 'login', result: 'deny', actorKind: 'anonymous', detail: 'invalid' })
        await store.write(state, { dualWrite: false })
      })
    }
    logAuthTiming({ action: 'login', dbMode, result: 'deny', flagMs, blobMs, dbMs, passwordMs, totalMs: Date.now() - started })
    return json(res, 401, { error: 'אימייל או סיסמה שגויים' })
  }
  if (!dbMode && user.shared && state.migration.sharedLoginEnabled === false) {
    try {
      await store.write(state)
    } catch (err) {
      if (err?.code !== 'STAFF_CONFLICT') throw err
    }
    return json(res, 401, { error: 'הכניסה המשותפת הושבתה' })
  }

  let session
  if (dbMode) {
    session = createSession({ sessions: [] }, user, { shared: user.shared === true })
    const writeStarted = Date.now()
    try {
      const recorded = await recordDbLogin(user, session)
      dbMs += Date.now() - writeStarted
      if (!recorded) return json(res, 401, { error: 'אימייל או סיסמה שגויים' })
    } catch (err) {
      console.warn('[jvisa-auth] db login write failed', err?.message || err)
      return json(res, 503, { error: 'לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע' })
    }
    scheduleAuthBackground(() => mirrorLoginToBlob(store, identifier, password, (freshState, freshUser) => {
      freshUser.lastLoginAt = user.lastLoginAt
      freshState.sessions.push(session)
      return session
    }, { dualWrite: false }))
  } else {
    let mirrored = null
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        mirrored = await mirrorLoginToBlob(store, identifier, password)
        break
      } catch (err) {
        if (err?.code !== 'STAFF_CONFLICT' || attempt === 3) throw err
      }
    }
    if (!mirrored?.ok) return json(res, 401, { error: 'אימייל או סיסמה שגויים' })
    user = mirrored.user
    session = mirrored.session
  }

  const token = buildSessionToken({ userId: user.id, sessionId: session.id, expiresAt: session.expiresAt })
  applySessionCookie(res, req, token)

  const permissionsStarted = Date.now()
  const loaded = await loadPermissions()
  const permissionsMs = Date.now() - permissionsStarted
  const role = user.shared ? 'AGENT' : user.role
  logAuthTiming({
    action: 'login',
    dbMode,
    result: 'ok',
    flagMs,
    blobMs,
    dbMs,
    passwordMs,
    permissionsMs,
    totalMs: Date.now() - started,
  })
  return json(res, 200, {
    token,
    user: publicUser(user),
    role,
    shared: user.shared === true,
    isAdmin: role === 'ADMIN',
    permissions: loaded.ok ? capabilitiesFor(loaded.policy, role) : {},
    permissionsReady: loaded.ok,
    revision: loaded.ok ? loaded.policy.revision : null,
  })
}

async function mirrorLogoutToBlob(sessionId) {
  const { store, state } = await loadStaffState()
  const session = state.sessions.find((row) => row.id === sessionId)
  if (session && !session.revokedAt) session.revokedAt = Date.now()
  await store.write(state, { dualWrite: false })
}

async function logout(req, res) {
  const started = Date.now()
  const { isAuthFromDbOn, revokeDbSession } = await import('./authDb.js')
  const dbMode = await isAuthFromDbOn()
  const caps = await staffCapabilities(req)
  if (caps.ok && caps.sessionId) {
    if (dbMode) {
      const dbStarted = Date.now()
      try {
        await revokeDbSession(caps.sessionId)
      } catch (err) {
        console.warn('[jvisa-auth] db logout failed', err?.message || err)
        return json(res, 503, { error: 'לא ניתן לבדוק הרשאות כרגע. נסו שוב בעוד רגע' })
      }
      const dbMs = Date.now() - dbStarted
      scheduleAuthBackground(() => mirrorLogoutToBlob(caps.sessionId))
      applySessionCookie(res, req, '', { clear: true })
      logAuthTiming({ action: 'logout', dbMode, dbMs, totalMs: Date.now() - started })
      return json(res, 200, { ok: true })
    }
    const { store, state } = await loadStaffState()
    const session = state.sessions.find((row) => row.id === caps.sessionId)
    if (session) session.revokedAt = Date.now()
    await store.write(state)
  }
  applySessionCookie(res, req, '', { clear: true })
  logAuthTiming({ action: 'logout', dbMode, totalMs: Date.now() - started })
  return json(res, 200, { ok: true })
}

async function refresh(req, res) {
  const caps = await staffCapabilities(req)
  if (!caps.ok) return json(res, caps.status, { error: caps.error })
  const { store, state } = await loadStaffState()
  const user = findUserById(state, caps.userId)
  const session = createSession(state, user, { shared: user.shared === true })
  if (caps.sessionId) {
    const prev = state.sessions.find((row) => row.id === caps.sessionId)
    if (prev) prev.revokedAt = Date.now()
  }
  await store.write(state)
  const token = buildSessionToken({ userId: user.id, sessionId: session.id, expiresAt: session.expiresAt })
  applySessionCookie(res, req, token)
  return json(res, 200, { token, expiresAt: session.expiresAt })
}

async function me(req, res) {
  const caps = await staffCapabilities(req)
  if (!caps.ok) return json(res, caps.status, { error: caps.error })
  const migration = caps.migration || (await loadStaffState()).state.migration
  return json(res, 200, {
    user: publicUser(caps.user),
    role: caps.role,
    shared: caps.shared,
    isAdmin: caps.role === 'ADMIN',
    permissions: caps.permissions,
    revision: caps.revision,
    migration,
  })
}

const FIRST_PASSWORD_UNAVAILABLE = 'לא ניתן לקבוע סיסמה ראשונה לכתובת זו'

function canSetFirstPassword(user) {
  return Boolean(
    user
    && !user.shared
    && user.status === 'pending'
    && !user.passwordHash,
  )
}

async function firstPasswordCheck(req, res) {
  const body = await readBodyJson(req)
  const email = normalizeEmail(body.email)
  const { store, state } = await loadStaffState()
  const source = requestSource(req)
  if (linkRateLimited(state, email || 'unknown', source)) {
    await store.write(state)
    return json(res, 429, { error: 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות' })
  }
  const user = findUserByEmail(state, email)
  if (!canSetFirstPassword(user)) {
    appendAudit(state, { action: 'firstPasswordCheck', result: 'deny', actorKind: 'anonymous' })
    await store.write(state)
    return json(res, 400, { ok: false, error: FIRST_PASSWORD_UNAVAILABLE })
  }
  appendAudit(state, { action: 'firstPasswordCheck', targetId: user.id, result: 'ok' })
  await store.write(state)
  return json(res, 200, { ok: true })
}

async function firstPassword(req, res) {
  const body = await readBodyJson(req)
  const email = normalizeEmail(body.email)
  const password = String(body.password || '')
  const confirm = String(body.confirm || '')
  if (password !== confirm) return json(res, 400, { error: 'הסיסמאות אינן זהות' })
  const policy = passwordPolicyError(password)
  if (policy) return json(res, 400, { error: policy })

  const { store, state } = await loadStaffState()
  const source = requestSource(req)
  if (linkRateLimited(state, email || 'unknown', source)) {
    await store.write(state)
    return json(res, 429, { error: 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות' })
  }

  const user = findUserByEmail(state, email)
  if (!canSetFirstPassword(user)) {
    appendAudit(state, { action: 'firstPassword', result: 'deny', actorKind: 'anonymous' })
    await store.write(state)
    return json(res, 400, { error: FIRST_PASSWORD_UNAVAILABLE })
  }

  await setUserPassword(user, password)
  revokeUserSessions(state, user.id)
  revokeUserTokens(state, user.id)
  appendAudit(state, { action: 'firstPassword', targetId: user.id, result: 'ok' })
  await store.write(state)
  return json(res, 200, { ok: true, message: 'הסיסמה נשמרה. אפשר להתחבר כעת' })
}

async function requestLink(req, res) {
  const body = await readBodyJson(req)
  const email = normalizeEmail(body.email)
  const { store, state } = await loadStaffState()
  const source = requestSource(req)
  if (linkRateLimited(state, email || 'unknown', source)) {
    await store.write(state)
    return json(res, 200, { ok: true, message: LINK_PUBLIC_MESSAGE })
  }

  const user = findUserByEmail(state, email)
  if (user && user.status !== 'disabled' && !user.shared) {
    const purpose = user.status === 'pending' || !user.passwordHash ? 'activate' : 'reset'
    await issueAndMaybeSend({ state, user, purpose, req, deliver: true })
    appendAudit(state, { action: 'requestLink', targetId: user.id, result: 'issued', detail: purpose })
  } else {
    appendAudit(state, { action: 'requestLink', result: 'ignored', actorKind: 'anonymous' })
  }
  await store.write(state)
  return json(res, 200, { ok: true, message: LINK_PUBLIC_MESSAGE })
}

async function inspectLink(req, res, url) {
  const token = String(url.searchParams.get('token') || '')
  const purpose = url.searchParams.get('purpose') === 'reset' ? 'reset' : 'activate'
  const { state } = await loadStaffState()
  const record = findLiveToken(state, token, purpose) || findLiveToken(state, token, purpose === 'activate' ? 'reset' : 'activate')
  if (!record) return json(res, 400, { ok: false, error: 'הקישור אינו תקף או שפג תוקפו' })
  const user = findUserById(state, record.userId)
  if (!user || user.status === 'disabled') {
    return json(res, 400, { ok: false, error: 'הקישור אינו תקף או שפג תוקפו' })
  }
  return json(res, 200, { ok: true, purpose: record.purpose })
}

async function setPassword(req, res) {
  const body = await readBodyJson(req)
  const token = String(body.token || '')
  const password = String(body.password || '')
  const confirm = String(body.confirm || '')
  if (password !== confirm) return json(res, 400, { error: 'הסיסמאות אינן זהות' })
  const policy = passwordPolicyError(password)
  if (policy) return json(res, 400, { error: policy })

  const { store, state } = await loadStaffState()
  const record = findLiveToken(state, token, 'activate') || findLiveToken(state, token, 'reset')
  if (!record) return json(res, 400, { error: 'הקישור אינו תקף או שפג תוקפו' })
  const user = findUserById(state, record.userId)
  if (!user || user.shared || user.status === 'disabled') {
    return json(res, 400, { error: 'הקישור אינו תקף או שפג תוקפו' })
  }
  if (record.purpose === 'activate' && user.status !== 'pending' && user.passwordHash) {
    return json(res, 400, { error: 'הקישור אינו תקף או שפג תוקפו' })
  }

  await setUserPassword(user, password)
  record.usedAt = Date.now()
  revokeUserSessions(state, user.id)
  revokeUserTokens(state, user.id)
  appendAudit(state, { action: 'setPassword', targetId: user.id, result: 'ok', detail: record.purpose })
  await store.write(state)
  return json(res, 200, { ok: true, message: 'הסיסמה נשמרה. אפשר להתחבר כעת' })
}

async function changePassword(req, res) {
  const caps = await staffCapabilities(req)
  if (!caps.ok) return json(res, caps.status, { error: caps.error })
  if (caps.shared) return json(res, 403, { error: 'לא ניתן לשנות את סיסמת החשבון המשותף במסלול האישי' })
  const body = await readBodyJson(req)
  const current = String(body.currentPassword || '')
  const password = String(body.password || '')
  const confirm = String(body.confirm || '')
  if (password !== confirm) return json(res, 400, { error: 'הסיסמאות אינן זהות' })
  const policy = passwordPolicyError(password)
  if (policy) return json(res, 400, { error: policy })

  const { store, state } = await loadStaffState()
  const user = findUserById(state, caps.userId)
  if (!user || !(await verifyUserPassword(user, current))) {
    return json(res, 401, { error: 'הסיסמה הנוכחית שגויה' })
  }
  await setUserPassword(user, password)
  revokeUserSessions(state, user.id)
  appendAudit(state, { actorId: user.id, action: 'changePassword', targetId: user.id, result: 'ok' })
  await store.write(state)
  applySessionCookie(res, req, '', { clear: true })
  return json(res, 200, { ok: true, message: 'הסיסמה נשמרה. אפשר להתחבר כעת' })
}

async function listUsers(req, res) {
  const auth = await authorizeStaff(req, 'usersManage')
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  const { state } = await loadStaffState()
  const users = state.users.map((user) => publicUser(user))
  return json(res, 200, {
    users,
    migration: state.migration,
    mailConfigured: staffMailConfigured(),
    pending: users.filter((user) => user.status === 'pending'),
  })
}

async function createUser(req, res) {
  const auth = await authorizeStaff(req, 'usersManage')
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  if (auth.shared) return json(res, 403, { error: 'החשבון המשותף אינו מנהל חשבונות' })
  const body = await readBodyJson(req)
  const name = String(body.name || '').trim()
  const email = normalizeEmail(body.email)
  if (!name || !isEmailLike(email)) return json(res, 400, { error: 'יש להזין שם ואימייל תקינים' })

  const { store, state } = await loadStaffState()
  if (findUserByEmail(state, email) || findAdmin(state)?.email === email) {
    return json(res, 409, { error: 'הכתובת כבר רשומה' })
  }
  const user = createPendingAgent({ name, email })
  state.users.push(user)
  let link = null
  if (body.sendActivation === true) {
    const issued = await issueAndMaybeSend({ state, user, purpose: 'activate', req, deliver: true })
    if (!issued.mailed.ok) link = issued.url
  }
  appendAudit(state, { actorId: auth.userId, action: 'usersCreate', targetId: user.id, result: 'ok' })
  await store.write(state)
  return json(res, 200, { user: publicUser(user), deliveryLink: link })
}

async function updateUser(req, res) {
  const auth = await authorizeStaff(req, 'usersManage')
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  if (auth.shared) return json(res, 403, { error: 'החשבון המשותף אינו מנהל חשבונות' })
  const body = await readBodyJson(req)
  const { store, state } = await loadStaffState()
  const user = findUserById(state, body.userId)
  if (!user) return json(res, 404, { error: 'המשתמש לא נמצא' })

  if (user.role === 'ADMIN' || user.shared) {
    if (body.status === 'disabled' || body.role === 'AGENT') {
      return json(res, 403, { error: 'לא ניתן להשבית או להוריד בדרגה את המנהל או את רשומת המיגרציה מכאן' })
    }
  }

  if (typeof body.name === 'string' && body.name.trim()) user.name = body.name.trim()
  if (body.status === 'disabled' && user.role !== 'ADMIN' && !user.shared) {
    user.status = 'disabled'
    revokeUserSessions(state, user.id)
    revokeUserTokens(state, user.id)
  }
  if ((body.status === 'active' || body.status === 'pending') && user.status === 'disabled') {
    user.status = user.passwordHash ? 'active' : 'pending'
  }
  if (body.cancelInvite === true && user.status === 'pending') {
    user.status = 'disabled'
    revokeUserTokens(state, user.id)
  }
  if (body.disconnect === true) revokeUserSessions(state, user.id)
  if (body.email && normalizeEmail(body.email) !== user.email) {
    return json(res, 400, { error: 'שינוי כתובת כניסה דורש אימות של הכתובת החדשה' })
  }

  appendAudit(state, { actorId: auth.userId, action: 'usersUpdate', targetId: user.id, result: 'ok' })
  await store.write(state)
  return json(res, 200, { user: publicUser(user) })
}

async function adminLink(req, res) {
  const auth = await authorizeStaff(req, 'usersManage')
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  if (auth.shared) return json(res, 403, { error: 'החשבון המשותף אינו מנהל חשבונות' })
  const body = await readBodyJson(req)
  const { store, state } = await loadStaffState()
  const user = findUserById(state, body.userId)
  if (!user || user.shared || user.status === 'disabled') {
    return json(res, 400, { error: 'לא ניתן להפיק קישור לחשבון זה' })
  }
  const purpose = user.status === 'pending' || !user.passwordHash ? 'activate' : 'reset'
  const issued = await issueAndMaybeSend({
    state,
    user,
    purpose,
    req,
    deliver: body.deliver !== false,
  })
  appendAudit(state, { actorId: auth.userId, action: 'usersLink', targetId: user.id, result: 'ok', detail: purpose })
  await store.write(state)
  const showLink = body.personalDelivery === true || !issued.mailed.ok
  return json(res, 200, {
    ok: true,
    mailed: issued.mailed.ok === true,
    deliveryLink: showLink ? issued.url : null,
  })
}

async function endMigration(req, res) {
  const auth = await authorizeStaff(req, 'endMigration')
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  if (auth.shared) return json(res, 403, { error: 'החשבון המשותף אינו מנהל חשבונות' })
  const body = await readBodyJson(req)
  if (body.confirm !== true) {
    const { state } = await loadStaffState()
    return json(res, 200, {
      preview: true,
      pending: state.users.filter((user) => user.status === 'pending').map(publicUser),
      sharedLoginEnabled: state.migration.sharedLoginEnabled,
      warning: 'סיום המיגרציה משבית את הכניסה המשותפת ומבטל את חיבוריה. הרשומה וההיסטוריה נשמרות.',
    })
  }
  const { store, state } = await loadStaffState()
  const shared = findSharedUser(state)
  state.migration = { sharedLoginEnabled: false, endedAt: new Date().toISOString(), endedBy: auth.userId }
  if (shared) {
    shared.status = 'disabled'
    revokeUserSessions(state, shared.id)
  }
  appendAudit(state, { actorId: auth.userId, action: 'endMigration', result: 'ok' })
  await store.write(state)
  return json(res, 200, { ok: true, migration: state.migration })
}

async function readAudit(req, res) {
  const auth = await authorizeStaff(req, 'securityLogRead')
  if (!auth.ok) return json(res, auth.status, { error: auth.error })
  const { state } = await loadStaffState()
  return json(res, 200, { events: state.audit.slice(-200) })
}
