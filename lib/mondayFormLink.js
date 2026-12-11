const LINK_KEYS = [
  'mondayItemUrl',
  'mondayParentItemId',
  'mondayParentItemUrl',
  'mondayBoardId',
  'mondaySubitemBoardId',
]

function storedText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** Monday link fields kept on the status index across later saves. */
export function mondayIndexFields(formData, prev = {}) {
  const fields = {}
  for (const key of LINK_KEYS) {
    fields[key] = storedText(formData?.[key]) || storedText(prev?.[key]) || null
  }
  fields.familyShell = formData?.familyShell === true || prev?.familyShell === true
  return fields
}
