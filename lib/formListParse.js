const PREFIX = 'forms/'

function parseReadableFilename(inner) {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inner)) {
    return { displayName: '', formId: inner }
  }
  if (inner.endsWith('_incomplete')) {
    const namePart = inner.slice(0, -'_incomplete'.length)
    return {
      displayName: namePart.replace(/_/g, ' ').trim() || 'ללא שם',
      formId: 'incomplete',
    }
  }

  const uuidRe = /^(.+)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
  const um = inner.match(uuidRe)
  if (um) {
    return {
      displayName: um[1].replace(/_/g, ' ').trim() || 'ללא שם',
      formId: um[2],
    }
  }

  const dateRe = /_(\d{4}-\d{2}-\d{2})$/
  const dm = inner.match(dateRe)
  if (!dm) return null

  const date = dm[1]
  const beforeDate = inner.slice(0, inner.length - dm[0].length)
  const pm = beforeDate.match(/^(.*)_([A-Za-z0-9]+)$/)
  if (!pm) return null

  const namePart = pm[1]
  const passport = pm[2]
  const formId = `${passport}_${date}`
  const displayName = namePart.replace(/_/g, ' ').trim() || 'ללא שם'
  return { displayName, formId }
}

function parseLegacyFilename(inner) {
  const sep = '__'
  const idx = inner.indexOf(sep)
  if (idx === -1) return null
  const encodedName = inner.slice(0, idx)
  const formId = inner.slice(idx + sep.length)
  let displayName = encodedName
  try {
    displayName = decodeURIComponent(encodedName)
  } catch {
    /* keep */
  }
  return { displayName, formId }
}

export function parseListEntry(pathname) {
  if (!pathname.startsWith(PREFIX) || !pathname.endsWith('.json')) {
    return { pathname, displayName: pathname, formId: '' }
  }
  const inner = pathname.slice(PREFIX.length, -'.json'.length)

  const readable = parseReadableFilename(inner)
  if (readable) {
    return { pathname, displayName: readable.displayName, formId: readable.formId }
  }

  const legacy = parseLegacyFilename(inner)
  if (legacy) {
    return { pathname, displayName: legacy.displayName, formId: legacy.formId }
  }

  return { pathname, displayName: inner.replace(/_/g, ' '), formId: '' }
}
