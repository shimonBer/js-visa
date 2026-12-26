/**
 * Read the Monday People column and match one active personal portal account.
 * MONDAY_PEOPLE_COLUMN_ID has no code fallback.
 */
import { normalizeEmail } from './staffPassword.js'
import { findUserByEmail } from './staffStore.js'
import { loadStaffState } from './staffUsers.js'

const MONDAY_URL = 'https://api.monday.com/v2'

const PEOPLE_QUERY = `query ReadAssignee($itemId: ID!, $columnId: String!) {
  items(ids: [$itemId]) {
    id
    column_values(ids: [$columnId]) {
      id
      ... on PeopleValue { persons_and_teams { id kind } }
    }
  }
}`

const EMAIL_QUERY = `query ReadEmployeeEmail($personId: ID!) {
  users(ids: [$personId]) { id email }
}`

function logMatch(reason, extra = {}) {
  const safe = { event: 'monday_people_match', reason, ...extra }
  delete safe.email
  delete safe.token
  console.log(JSON.stringify(safe))
}

async function mondayGraphql({ query, variables, apiToken, apiVersion, fetchImpl }) {
  const response = await fetchImpl(MONDAY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: apiToken,
      'API-Version': apiVersion || '2026-10',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(8000),
  })
  const raw = await response.text()
  let json
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error('monday_non_json')
  }
  if (!response.ok || (Array.isArray(json?.errors) && json.errors.length)) {
    throw new Error('monday_read_failed')
  }
  return json
}

export function peopleColumnId(env = process.env) {
  return String(env.MONDAY_PEOPLE_COLUMN_ID || '').trim()
}

/**
 * @returns {Promise<{ userId: string|null, reason: string }>}
 */
export async function matchMondayPeople({
  itemId,
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const columnId = peopleColumnId(env)
  if (!columnId) {
    logMatch('missing_column_env')
    return { userId: null, reason: 'missing_column_env' }
  }
  const apiToken = String(env.MONDAY_API_TOKEN || '').trim()
  if (!apiToken) {
    logMatch('missing_api_token')
    return { userId: null, reason: 'missing_api_token' }
  }

  let people
  try {
    const json = await mondayGraphql({
      query: PEOPLE_QUERY,
      variables: { itemId: String(itemId), columnId },
      apiToken,
      apiVersion: String(env.MONDAY_API_VERSION || '2026-10').trim() || '2026-10',
      fetchImpl,
    })
    const item = Array.isArray(json?.data?.items) ? json.data.items[0] : null
    const column = Array.isArray(item?.column_values) ? item.column_values[0] : null
    people = Array.isArray(column?.persons_and_teams) ? column.persons_and_teams : []
  } catch {
    logMatch('read_failed', { itemId: String(itemId) })
    return { userId: null, reason: 'read_failed' }
  }

  if (!people.length) {
    logMatch('empty_column', { itemId: String(itemId) })
    return { userId: null, reason: 'empty_column' }
  }
  if (people.length !== 1) {
    logMatch('multiple_people', { itemId: String(itemId), count: people.length })
    return { userId: null, reason: 'multiple_people' }
  }
  const person = people[0]
  if (String(person?.kind || '') !== 'person') {
    logMatch('team_assignee', { itemId: String(itemId) })
    return { userId: null, reason: 'team_assignee' }
  }

  let email = ''
  let returnedId = ''
  try {
    const json = await mondayGraphql({
      query: EMAIL_QUERY,
      variables: { personId: String(person.id) },
      apiToken,
      apiVersion: String(env.MONDAY_API_VERSION || '2026-10').trim() || '2026-10',
      fetchImpl,
    })
    const user = Array.isArray(json?.data?.users) ? json.data.users[0] : null
    returnedId = String(user?.id || '')
    email = normalizeEmail(user?.email)
  } catch {
    logMatch('email_read_failed', { itemId: String(itemId) })
    return { userId: null, reason: 'email_read_failed' }
  }

  if (returnedId && returnedId !== String(person.id)) {
    logMatch('user_id_mismatch', { itemId: String(itemId) })
    return { userId: null, reason: 'user_id_mismatch' }
  }
  if (!email) {
    logMatch('missing_email', { itemId: String(itemId) })
    return { userId: null, reason: 'missing_email' }
  }

  const { state } = await loadStaffState()
  const matches = state.users.filter((user) => (
    !user.shared
    && user.status === 'active'
    && normalizeEmail(user.email) === email
  ))
  if (matches.length !== 1) {
    const portal = findUserByEmail(state, email)
    const reason = !portal ? 'no_portal_account' : (portal.status !== 'active' ? 'portal_inactive' : 'ambiguous_portal')
    logMatch(reason, { itemId: String(itemId) })
    return { userId: null, reason }
  }
  return { userId: matches[0].id, reason: 'matched' }
}
