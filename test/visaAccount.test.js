import assert from 'node:assert/strict'
import test from 'node:test'

import { signGrokStatusToken } from '../lib/grokBotFill.js'
import { nextSignupStatus } from '../lib/applicantFillStatus.js'
import { handleVisaAccount, handleVisaAccountPayload, handleVisaAccountStatus } from '../lib/grokBotRoutes.js'
import {
  buildVisaAccountMondayBody,
  buildVisaAccountPost,
  reportVisaAccountUsername,
} from '../lib/visaAccount.js'

const SECRET = 'visa-account-test-key'

const FORM = {
  firstNameEnglish: 'Dana',
  lastNameEnglish: 'Cohen',
  birthDateDay: '4',
  birthDateMonth: '7',
  birthDateYear: '1991',
  birthCountry: 'ISRAEL',
  nationality: 'ISRAEL',
  passportId: '12345678',
  passportIssueDate: '2020-01-15',
  passportIssuingCity: 'JERUSALEM',
  passportIssuingCountry: 'ISRAEL',
  passportExpirationDate: '2030-01-14',
  phoneCountryCode: '+972',
  phoneNumber: '0501234567',
  email: 'dana@example.com',
  addressStreet: '12 Herzl St',
  addressCity: 'Tel Aviv',
  addressZip: '6100000',
  ds160ApplicationId: 'aa00fni7c7',
  mondayItemId: '1234567890',
}

function response() {
  return {
    statusCode: 0,
    body: '',
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    end(payload) { this.body = payload || '' },
  }
}

function request({ method = 'POST', token = '', body = {}, url = '/', headers = {} } = {}) {
  return {
    method,
    url,
    headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body,
  }
}

test('visa account webhook uses the fixed body and the applicant payload has the required fields', () => {
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
    now: 1_700_000_000_000,
  })
  assert.equal(built.ok, true)
  assert.deepEqual(Object.keys(built.post), ['task', 'formId', 'applicantName', 'payloadUrl', 'payloadToken', 'statusUpdate'])
  assert.equal(built.post.task, 'visa_account')
  assert.equal(built.post.formId, 'form-1')
  assert.equal(built.post.applicantName, 'Dana Cohen')
  assert.equal(built.post.payloadUrl, 'https://portal.example/api/upload?grok=visa-account-payload&formId=form-1')
  assert.deepEqual(Object.keys(built.post.statusUpdate), ['url', 'token'])
  assert.equal(built.post.statusUpdate.url, 'https://portal.example/api/upload?grok=visa-account-status')
  assert.equal(built.applicant.birthDate, '1991-07-04')
  assert.equal(built.applicant.passportNumber, '12345678')
  assert.equal(built.applicant.passportIssuePlace, 'JERUSALEM, ISRAEL')
  assert.equal(built.applicant.mobilePhone, '+972501234567')
  assert.equal(built.applicant.email, 'dana@example.com')
  assert.deepEqual(built.applicant.address, { street: '12 Herzl St', city: 'Tel Aviv', postalCode: '6100000' })
  assert.equal(built.applicant.ds160ApplicationId, 'AA00FNI7C7')
  assert.equal('password' in built.post, false)
  assert.equal('password' in built.applicant, false)
})

test('visa account start posts that body and marks the stage as querying', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  process.env.JVISA_WEBHOOK_URL = 'https://bot.example/hook'
  process.env.JVISA_WEBHOOK_SECRET = 'webhook-secret'
  const posted = []
  const statuses = []
  const res = response()
  await handleVisaAccount(request({
    headers: { host: 'portal.example', 'x-forwarded-proto': 'https' },
    body: { formId: 'form-1' },
  }), res, {
    verify: () => ({ ok: true, userId: 'staff', isAdmin: true }),
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
    gate: async () => ({ ok: true }),
    postWebhook: async (post) => {
      posted.push(post)
      return { ok: true, status: 200 }
    },
    resolvePostal: async (data) => ({ data, resolved: [], unresolved: [], changed: false }),
    setStatus: async (formId, status, opts) => {
      statuses.push({ formId, status, opts })
      return { ok: true, signupStatus: status }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(posted.length, 1)
  assert.equal(posted[0].task, 'visa_account')
  assert.deepEqual(Object.keys(posted[0]), ['task', 'formId', 'applicantName', 'payloadUrl', 'payloadToken', 'statusUpdate', 'operationId', 'attempt', 'agent_email'])
  assert.equal(posted[0].agent_email, null)
  assert.equal(statuses[0].status, 'querying_request')
  assert.equal(statuses[0].opts.restart, true)
})

test('payload endpoint returns applicant details only for its own token', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const ok = response()
  await handleVisaAccountPayload(request({
    method: 'GET',
    url: '/api/upload?grok=visa-account-payload&formId=form-1',
    token: built.post.payloadToken,
  }), ok, {
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
  })
  assert.equal(ok.statusCode, 200)
  const body = JSON.parse(ok.body)
  assert.equal(body.email, 'dana@example.com')
  assert.equal(body.ds160ApplicationId, 'AA00FNI7C7')

  const wrong = response()
  await handleVisaAccountPayload(request({
    method: 'GET',
    url: '/api/upload?grok=visa-account-payload&formId=form-1',
    token: signGrokStatusToken({ formId: 'form-1', secret: SECRET, now: Date.now() }),
  }), wrong, {
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
  })
  assert.equal(wrong.statusCode, 401)
})

test('payload endpoint reads the DS-160 application id from the confirmation PDF', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const data = { ...FORM, ds160ApplicationId: '' }
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const res = response()
  await handleVisaAccountPayload(request({
    method: 'GET',
    url: '/api/upload?grok=visa-account-payload&formId=form-1',
    token: built.post.payloadToken,
  }), res, {
    loadForm: async () => ({
      pathname: 'forms/form-1.json',
      payload: {
        data,
        s3Documents: [{ field: 'ds160ConfirmationPdf', key: 'form-1/dana_cohen_ds160-confirmation.pdf' }],
      },
    }),
    readObject: async () => ({
      statusCode: 200,
      stream: new Blob([Buffer.from('Application ID AA00FQCBAB')]).stream(),
    }),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).ds160ApplicationId, 'AA00FQCBAB')
})

test('finished_success stores the username and posts a Monday update', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const writes = []
  const reports = []
  const res = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: {
      formId: 'form-1',
      status: 'finished_success',
      username: 'usvisa-dana-cohen-AA00FNI7C7',
    },
  }), res, {
    setStatus: async (formId, status, opts) => {
      writes.push({ formId, status, username: opts.username })
      return { ok: true, signupStatus: status, unchanged: false }
    },
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
    saveForm: async (pathname, payload) => {
      writes.push({ pathname, username: payload.data.visaAccountUsername })
      return true
    },
    reportUsername: async (input) => {
      reports.push(input)
      return { posted: true }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).mondayPosted, true)
  assert.equal(writes[0].username, 'usvisa-dana-cohen-AA00FNI7C7')
  assert.equal(writes[1].username, 'usvisa-dana-cohen-AA00FNI7C7')
  assert.equal(reports[0].username, 'usvisa-dana-cohen-AA00FNI7C7')
  assert.equal(reports[0].itemId, '1234567890')
})

test('finished_success without a username is logged and does not post a Monday update', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const reports = []
  const errors = []
  const original = console.error
  console.error = (...args) => { errors.push(args.map(String).join(' ')) }
  try {
    const res = response()
    await handleVisaAccountStatus(request({
      token: built.post.statusUpdate.token,
      body: { formId: 'form-1', status: 'finished_success' },
    }), res, {
      setStatus: async () => ({ ok: true, signupStatus: 'finished_success', unchanged: false }),
      loadForm: async () => { throw new Error('should not load') },
      reportUsername: async (input) => { reports.push(input); return { posted: true } },
    })
    assert.equal(res.statusCode, 200)
    assert.equal(JSON.parse(res.body).mondayPosted, false)
    assert.equal(JSON.parse(res.body).usernameSaved, false)
    assert.equal(reports.length, 0)
    assert.match(errors.join('\n'), /without username/)
  } finally {
    console.error = original
  }
})

test('visa-account finished_failure stores the existing-user reason from detail, reason, or error', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  for (const body of [
    { formId: 'form-1', status: 'finished_failure', detail: 'המשתמש כבר קיים בפורטל' },
    { formId: 'form-1', status: 'finished_failure', reason: 'המשתמש כבר קיים בפורטל' },
    { formId: 'form-1', status: 'finished_failure', error: 'המשתמש כבר קיים בפורטל' },
  ]) {
    const writes = []
    const res = response()
    await handleVisaAccountStatus(request({
      token: built.post.statusUpdate.token,
      body,
    }), res, {
      setStatus: async (formId, status, opts) => {
        writes.push({ formId, status, detail: opts.detail })
        return { ok: true, signupStatus: status, unchanged: false }
      },
    })
    assert.equal(res.statusCode, 200)
    assert.equal(JSON.parse(res.body).signupStatus, 'finished_failure')
    assert.deepEqual(writes, [{
      formId: 'form-1',
      status: 'finished_failure',
      detail: 'המשתמש כבר קיים בפורטל',
    }])
  }
})

test('visa-account status can move a failed signup to starting_request and finished_success', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  let current = 'finished_failure'
  const setStatus = async (_formId, status) => {
    const applied = nextSignupStatus(current, status)
    current = applied.status
    return { ok: true, signupStatus: applied.status, unchanged: applied.unchanged }
  }

  const starting = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: { formId: 'form-1', status: 'starting_request' },
  }), starting, { setStatus })
  assert.equal(starting.statusCode, 200)
  assert.deepEqual(JSON.parse(starting.body), {
    ok: true,
    signupStatus: 'starting_request',
    unchanged: false,
  })

  current = 'finished_failure'
  const success = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: { formId: 'form-1', status: 'finished_success', username: 'usvisa-dana' },
  }), success, {
    setStatus,
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
    saveForm: async () => true,
    reportUsername: async () => ({ posted: true }),
  })
  assert.equal(success.statusCode, 200)
  assert.equal(JSON.parse(success.body).signupStatus, 'finished_success')
})

test('visa-account status still rejects a missing or foreign token', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const res = response()
  await handleVisaAccountStatus(request({
    body: { formId: 'form-1', status: 'starting_request' },
  }), res, {
    setStatus: async () => {
      throw new Error('status must not be written without a token')
    },
  })
  assert.equal(res.statusCode, 401)
})

test('visa-account dispatch stops when the applicant zip is missing and lookup cannot verify one', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  process.env.JVISA_WEBHOOK_URL = 'https://bot.example/hook'
  process.env.JVISA_WEBHOOK_SECRET = 'webhook-secret'
  const posted = []
  const statuses = []
  const res = response()
  await handleVisaAccount(request({
    headers: { host: 'portal.example', 'x-forwarded-proto': 'https' },
    body: { formId: 'form-1' },
  }), res, {
    verify: () => ({ ok: true, userId: 'staff', isAdmin: true }),
    loadForm: async () => ({
      pathname: 'forms/form-1.json',
      payload: { data: { ...FORM, addressZip: '' } },
    }),
    saveForm: async () => true,
    gate: async () => ({ ok: true }),
    resolvePostal: async (data) => ({
      data,
      resolved: [],
      unresolved: [{ field: 'addressZip', reason: 'לא נמצא מיקוד מאומת לכתובת המבקש 12 Herzl St, Tel Aviv' }],
      changed: false,
    }),
    postWebhook: async (post) => {
      posted.push(post)
      return { ok: true, status: 200 }
    },
    setStatus: async (formId, status, opts) => {
      statuses.push({ formId, status, opts })
      return { ok: true, signupStatus: status }
    },
  })
  assert.equal(res.statusCode, 400)
  assert.equal(posted.length, 0)
  assert.match(JSON.parse(res.body).error, /לא נמצא מיקוד מאומת/)
  assert.equal(statuses[0].status, 'finished_failure')
})

test('visa-account dispatch uses a looked-up applicant zip and does not send an empty code', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  process.env.JVISA_WEBHOOK_URL = 'https://bot.example/hook'
  process.env.JVISA_WEBHOOK_SECRET = 'webhook-secret'
  const saved = []
  const res = response()
  await handleVisaAccount(request({
    headers: { host: 'portal.example', 'x-forwarded-proto': 'https' },
    body: { formId: 'form-1' },
  }), res, {
    verify: () => ({ ok: true, userId: 'staff', isAdmin: true }),
    loadForm: async () => ({
      pathname: 'forms/form-1.json',
      payload: { data: { ...FORM, addressZip: '' } },
    }),
    saveForm: async (pathname, payload) => {
      saved.push({ pathname, zip: payload.data.addressZip })
      return true
    },
    gate: async () => ({ ok: true }),
    resolvePostal: async (data) => ({
      data: { ...data, addressZip: '6100000' },
      resolved: [{ field: 'addressZip', postalCode: '6100000' }],
      unresolved: [],
      changed: true,
    }),
    postWebhook: async () => ({ ok: true, status: 200 }),
    setStatus: async (_formId, status) => ({ ok: true, signupStatus: status }),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(saved[0].zip, '6100000')
})

test('a visa username comment is a Monday text update and never includes a password', async () => {
  const skipped = await reportVisaAccountUsername({ itemId: '12345678', username: '   ' })
  assert.equal(skipped.posted, false)
  const calls = []
  const posted = await reportVisaAccountUsername({
    itemId: '12345678',
    username: 'usvisa-dana-cohen-AA00FNI7C7',
    env: { MONDAY_API_TOKEN: 'token' },
    fetchImpl: async (_url, init) => {
      calls.push(JSON.parse(init.body))
      return {
        ok: true,
        text: async () => JSON.stringify({ data: { create_update: { id: '99' } } }),
      }
    },
  })
  assert.equal(posted.posted, true)
  assert.match(calls[0].query, /create_update/)
  assert.equal(calls[0].variables.body, 'שם משתמש באתר הוויזה: usvisa-dana-cohen-AA00FNI7C7')
  assert.doesNotMatch(calls[0].variables.body, /password/i)
})

const CREDENTIALS = {
  username: 'UsVisa-Dana',
  password: 'AbC #12<x>',
  securityQuestions: [
    { question: 'What City Were You Born In?', answer: 'Tel Aviv' },
    { question: 'Favorite Color?', answer: 'Deep Blue' },
    { question: 'First School?', answer: 'Ort Singalovsky' },
  ],
}

test('credentials comment keeps capitalization and organizes password and security answers', () => {
  const body = buildVisaAccountMondayBody(CREDENTIALS)
  assert.equal(
    body,
    [
      'פרטי כניסה לאתר הוויזה',
      'שם משתמש: UsVisa-Dana',
      'סיסמה: AbC #12&lt;x&gt;',
      'שאלות אבטחה:',
      '1. What City Were You Born In?',
      'תשובה: Tel Aviv',
      '2. Favorite Color?',
      'תשובה: Deep Blue',
      '3. First School?',
      'תשובה: Ort Singalovsky',
    ].join('<br>'),
  )
  assert.match(body, /AbC #12&lt;x&gt;/)
  assert.doesNotMatch(body, /abc #12/)
  assert.equal(buildVisaAccountMondayBody({ username: 'UsVisa-Dana' }), 'שם משתמש באתר הוויזה: UsVisa-Dana')
})

test('security questions can arrive as a question-to-answer object', () => {
  const body = buildVisaAccountMondayBody({
    username: 'UsVisa-Dana',
    password: 'Keep Me',
    securityQuestions: {
      'Mother Maiden Name?': 'Levi',
      'First Pet?': 'Rex',
    },
  })
  assert.match(body, /1\. Mother Maiden Name\?/)
  assert.match(body, /תשובה: Levi/)
  assert.match(body, /2\. First Pet\?/)
  assert.match(body, /תשובה: Rex/)
  assert.match(body, /סיסמה: Keep Me/)
})

test('finished_success with credentials posts the organized Monday comment and hides the password', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const writes = []
  const reports = []
  const logs = []
  const original = { log: console.log, error: console.error, warn: console.warn }
  console.log = (...args) => { logs.push(args.map(String).join(' ')) }
  console.error = (...args) => { logs.push(args.map(String).join(' ')) }
  console.warn = (...args) => { logs.push(args.map(String).join(' ')) }
  try {
    const res = response()
    await handleVisaAccountStatus(request({
      token: built.post.statusUpdate.token,
      body: {
        formId: 'form-1',
        status: 'finished_success',
        ...CREDENTIALS,
      },
    }), res, {
      setStatus: async () => ({ ok: true, signupStatus: 'finished_success', unchanged: false, statusUnchanged: false }),
      loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
      saveForm: async (pathname, payload) => {
        writes.push(payload)
        return true
      },
      reportUsername: async (input) => {
        reports.push(input)
        return { posted: true, credentialsIncluded: true }
      },
    })
    const body = JSON.parse(res.body)
    assert.equal(res.statusCode, 200)
    assert.equal(body.mondayPosted, true)
    assert.equal(body.credentialsIncluded, true)
    assert.equal(body.password, undefined)
    assert.doesNotMatch(res.body, /AbC #12/)
    assert.equal(reports[0].username, 'UsVisa-Dana')
    assert.equal(reports[0].password, 'AbC #12<x>')
    assert.deepEqual(reports[0].securityQuestions, CREDENTIALS.securityQuestions)
    assert.equal(writes[0].data.visaAccountUsername, 'UsVisa-Dana')
    assert.equal('password' in writes[0].data, false)
    assert.equal('securityQuestions' in writes[0].data, false)
    assert.doesNotMatch(JSON.stringify(writes), /AbC #12/)
    assert.doesNotMatch(logs.join('\n'), /AbC #12/)
  } finally {
    console.log = original.log
    console.error = original.error
    console.warn = original.warn
  }
})

test('finished_success without password or security questions still posts the username-only comment', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: FORM,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const reports = []
  const res = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: { formId: 'form-1', status: 'finished_success', username: 'usvisa-dana' },
  }), res, {
    setStatus: async () => ({ ok: true, signupStatus: 'finished_success', unchanged: false, statusUnchanged: false }),
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: FORM } }),
    saveForm: async () => true,
    reportUsername: async (input) => {
      reports.push(input)
      return { posted: true }
    },
  })
  assert.equal(JSON.parse(res.body).credentialsIncluded, false)
  assert.equal(reports[0].password, undefined)
  assert.equal(reports[0].securityQuestions, undefined)
})

test('an already finished signup can repost credentials without a second username-only comment', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: { ...FORM, visaAccountUsername: 'UsVisa-Moshe' },
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const reports = []
  const statuses = []
  const finished = {
    setStatus: async (formId, status) => {
      statuses.push(status)
      return {
        ok: true,
        signupStatus: 'finished_success',
        unchanged: true,
        statusUnchanged: true,
        visaAccountUsername: 'UsVisa-Moshe',
      }
    },
    loadForm: async () => ({
      pathname: 'forms/form-1.json',
      payload: { data: { ...FORM, visaAccountUsername: 'UsVisa-Moshe' } },
    }),
    saveForm: async () => true,
    reportUsername: async (input) => {
      reports.push(input)
      return { posted: true, credentialsIncluded: Boolean(input.password) }
    },
  }

  const duplicate = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: { formId: 'form-1', status: 'finished_success', username: 'UsVisa-Moshe' },
  }), duplicate, finished)
  assert.equal(duplicate.statusCode, 200)
  assert.equal(JSON.parse(duplicate.body).signupStatus, 'finished_success')
  assert.equal(JSON.parse(duplicate.body).mondayPosted, false)
  assert.equal(reports.length, 0)

  const repost = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: {
      formId: 'form-1',
      status: 'finished_success',
      username: 'UsVisa-Moshe',
      password: 'Moshe#Pass',
      securityQuestions: CREDENTIALS.securityQuestions,
      repostMonday: true,
    },
  }), repost, finished)
  assert.equal(repost.statusCode, 200)
  assert.equal(JSON.parse(repost.body).signupStatus, 'finished_success')
  assert.equal(JSON.parse(repost.body).mondayPosted, true)
  assert.equal(JSON.parse(repost.body).credentialsIncluded, true)
  assert.equal(reports.length, 1)
  assert.equal(reports[0].password, 'Moshe#Pass')
  assert.deepEqual(statuses, ['finished_success', 'finished_success'])
})

test('staff can post credentials for an already finished signup without a bot token', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const reports = []
  const res = response()
  await handleVisaAccountStatus(request({
    body: {
      formId: 'form-1',
      status: 'finished_success',
      password: 'Staff#Pass',
      securityQuestions: {
        'Favorite Teacher?': 'Cohen',
      },
      repostMonday: true,
    },
  }), res, {
    verify: () => ({ ok: true, userId: 'staff', isAdmin: true }),
    setStatus: async () => ({
      ok: true,
      signupStatus: 'finished_success',
      unchanged: true,
      statusUnchanged: true,
      visaAccountUsername: 'UsVisa-Moshe',
    }),
    loadForm: async () => ({
      pathname: 'forms/form-1.json',
      payload: { data: { ...FORM, visaAccountUsername: 'UsVisa-Moshe' } },
    }),
    saveForm: async () => true,
    reportUsername: async (input) => {
      reports.push(input)
      return { posted: true }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).mondayPosted, true)
  assert.equal(reports[0].username, 'UsVisa-Moshe')
  assert.equal(reports[0].password, 'Staff#Pass')
  assert.deepEqual(reports[0].securityQuestions, [{ question: 'Favorite Teacher?', answer: 'Cohen' }])
})

test('a credentials Monday update escapes HTML and does not log the password', async () => {
  const calls = []
  const logs = []
  const original = console.error
  console.error = (...args) => { logs.push(args.map(String).join(' ')) }
  try {
    const posted = await reportVisaAccountUsername({
      itemId: '12345678',
      username: 'UsVisa-Dana',
      password: 'AbC #12<x>',
      securityQuestions: CREDENTIALS.securityQuestions,
      env: { MONDAY_API_TOKEN: 'token' },
      fetchImpl: async (_url, init) => {
        calls.push(JSON.parse(init.body))
        return {
          ok: true,
          text: async () => JSON.stringify({ data: { create_update: { id: '99' } } }),
        }
      },
    })
    assert.equal(posted.posted, true)
    assert.equal(posted.credentialsIncluded, true)
    assert.match(calls[0].variables.body, /סיסמה: AbC #12&lt;x&gt;/)
    assert.match(calls[0].variables.body, /1\. What City Were You Born In\?/)
    assert.doesNotMatch(logs.join('\n'), /AbC #12/)
  } finally {
    console.error = original
  }
})

test('a family member visa-account comment posts to the parent Monday item', async () => {
  process.env.GROK_BOT_WEBHOOK_KEY = SECRET
  const familyForm = {
    ...FORM,
    parentId: 'parent-form',
    mondayItemId: '777',
    mondayItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/777',
    mondayParentItemId: '100',
    mondayParentItemUrl: 'https://jvisa-team.monday.com/boards/9/pulses/100',
  }
  const built = buildVisaAccountPost({
    formId: 'form-1',
    data: familyForm,
    publicOrigin: 'https://portal.example',
    secret: SECRET,
  })
  const reports = []
  const res = response()
  await handleVisaAccountStatus(request({
    token: built.post.statusUpdate.token,
    body: {
      formId: 'form-1',
      status: 'finished_success',
      username: 'usvisa-dana-cohen-AA00FNI7C7',
    },
  }), res, {
    setStatus: async () => ({ ok: true, signupStatus: 'finished_success', unchanged: false }),
    loadForm: async () => ({ pathname: 'forms/form-1.json', payload: { data: familyForm } }),
    saveForm: async () => true,
    reportUsername: async (input) => {
      reports.push(input)
      return { posted: true }
    },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).mondayPosted, true)
  assert.equal(reports[0].itemId, '100')
})
