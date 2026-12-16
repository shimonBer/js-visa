import { applicantListName } from './applicantListName.js'

const PREFIX = 'forms/'

function slugSegment(str) {
  let s = String(str ?? '').trim()
  if (!s) return ''
  s = s.replace(/\s+/g, '_')
  s = s.replace(/[/\\?*:|"<>]/g, '')
  s = s.replace(/[^\w\u0590-\u05FF.-]/g, '_')
  return s.replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 80)
}

/** True when the stored file name is unnamed, or only one or two Latin initials. */
export function savedPathUsesPlaceholderName(pathname) {
  const base = String(pathname || '').split('/').pop().replace(/\.json$/i, '')
  if (/(^|_)unnamed(_|$)/i.test(base)) return true
  const uuid = base.match(/_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)
  if (!uuid) return false
  const name = base.slice(0, base.length - uuid[0].length)
  return /^[A-Za-z]{1,2}$/.test(name)
}

/**
 * forms/{name}_{id}.json when a name exists.
 * forms/{id}.json when it does not. Never forms/unnamed_unnamed_{id}.json.
 */
export function blobPathnameForPayload(payload) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {}
  const slug = slugSegment(applicantListName(data))
  const uuid = typeof data.formUUID === 'string' ? data.formUUID.trim() : ''
  const id = uuid || (
    payload?.formId != null && String(payload.formId).trim() !== ''
      ? String(payload.formId).trim()
      : 'incomplete'
  )
  return slug ? `${PREFIX}${slug}_${id}.json` : `${PREFIX}${id}.json`
}

/**
 * Keep a filename that already has a real name.
 * A placeholder filename is replaced on this save.
 */
export function pathnameForSave(override, payload) {
  const canonical = blobPathnameForPayload(payload)
  const requested = typeof override === 'string'
    && override.startsWith(PREFIX)
    && override.endsWith('.json')
    ? override
    : canonical
  if (requested !== canonical && savedPathUsesPlaceholderName(requested)) return canonical
  return requested
}
