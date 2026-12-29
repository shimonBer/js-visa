/**
 * Document bytes are addressed by `{formId}/{file}`.
 * A staff session may touch any case it is allowed to. A guest token may
 * touch only the case that token was issued for. No token is not a guest.
 */
import { readStatusIndex } from './formStatusIndex.js'
import { pathnameMatchesFormId } from './ds160SubmittedPdfs.js'
import { authorizeStaff } from './staffAuthorize.js'
import { requestSessionToken } from './staffSession.js'

export function formIdFromObjectKey(key) {
  const raw = String(key || '').trim()
  const slash = raw.indexOf('/')
  if (slash < 1 || raw.includes('..') || raw.includes('\\')) return ''
  return raw.slice(0, slash)
}

export function guestTokenFromRequest(req) {
  return String(req?.headers?.['x-guest-token'] || '').trim()
}

export async function guestTokenOwnsForm(token, formId) {
  const guest = String(token || '').trim()
  const id = String(formId || '').trim()
  if (!guest || !id) return false
  const index = await readStatusIndex()
  for (const [pathname, row] of Object.entries(index || {})) {
    if (!row || row.guestToken !== guest) continue
    if (String(row.formId || '').trim() === id) return true
    if (pathnameMatchesFormId(pathname, id)) return true
    if (pathname === `forms/${id}.json`) return true
  }
  return false
}

export async function authorizeDocumentRequest(req, permission, formId) {
  const guestToken = guestTokenFromRequest(req)
  if (requestSessionToken(req)) {
    const staff = await authorizeStaff(req, permission)
    if (staff.ok || staff.status !== 401 || !guestToken) return staff
  }
  const id = String(formId || '').trim()
  if (!guestToken || !id) return { ok: false, status: 401, error: 'Authentication required' }
  try {
    const owns = await guestTokenOwnsForm(guestToken, id)
    if (!owns) return { ok: false, status: 403, error: 'אין הרשאה לפעולה זו' }
  } catch {
    return { ok: false, status: 503, error: 'לא ניתן לבדוק את הקישור כרגע' }
  }
  return { ok: true, guest: true, formId: id }
}
