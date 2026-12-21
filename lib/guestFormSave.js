const LOCKED_KEYS = [
  'parentId',
  'familyShell',
  'formUUID',
  'formStartedDate',
  'mondayItemId',
  'mondayItemUrl',
  'mondayParentItemId',
  'mondayParentItemUrl',
  'mondayBoardId',
  'mondaySubitemBoardId',
  'mondayDs160PdfKeys',
]

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/**
 * A guest may edit the questionnaire, not the agency links stored on it.
 * @param {object} stored
 * @param {object} incoming
 */
export function mergeGuestPayload(stored, incoming) {
  const storedPayload = asObject(stored)
  const incomingPayload = asObject(incoming)
  const storedData = asObject(storedPayload.data)
  const incomingData = asObject(incomingPayload.data)
  const data = { ...storedData, ...incomingData }
  for (const key of LOCKED_KEYS) {
    if (key === 'familyShell') {
      data.familyShell = storedData.familyShell === true
      continue
    }
    if (storedData[key] != null && String(storedData[key]).trim() !== '') {
      data[key] = storedData[key]
    }
  }
  return {
    ...storedPayload,
    event: 'draft',
    formId: storedPayload.formId || incomingPayload.formId,
    data,
    fileMeta: asObject(incomingPayload.fileMeta),
    s3Documents: Array.isArray(incomingPayload.s3Documents)
      ? incomingPayload.s3Documents
      : (Array.isArray(storedPayload.s3Documents) ? storedPayload.s3Documents : []),
    translation: storedPayload.translation,
    execution: incomingPayload.execution && typeof incomingPayload.execution === 'object'
      ? incomingPayload.execution
      : storedPayload.execution,
    guestToken: storedPayload.guestToken,
    guestFields: storedPayload.guestFields,
    submissions: Array.isArray(incomingPayload.submissions)
      ? incomingPayload.submissions
      : storedPayload.submissions,
  }
}
