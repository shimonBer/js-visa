import { fillStatusOnSave, i94StatusFields, paymentStatusFields, signupStatusFields } from './applicantFillStatus.js'
import { shownApplicantName } from './applicantListName.js'
import { mondayIndexFields } from './mondayFormLink.js'
import { assignmentFields } from './performingAgent.js'
import { resolveUpdatedAt } from './formTimestamps.js'

/** Same list row the portal builds from an S3 object plus the status index. */
export function mergeListedForm(file, status) {
  return {
    ...file,
    displayName: shownApplicantName(status?.displayName, file.displayName),
    isComplete: status?.isComplete ?? null,
    missingCount: status?.missingCount ?? null,
    guestToken: status?.guestToken ?? null,
    completedAt: status?.completedAt ?? null,
    mondayItemId: status?.mondayItemId ?? null,
    mondaySentAt: status?.mondaySentAt ?? null,
    ...mondayIndexFields({}, status),
    ds160FilledAt: status?.ds160FilledAt ?? null,
    fillStatus: status ? fillStatusOnSave(status).fillStatus : 'draft',
    fillStatusAt: status?.fillStatusAt ?? null,
    fillDetail: status ? fillStatusOnSave(status).fillDetail : '',
    ...signupStatusFields(status),
    ...i94StatusFields(status),
    ...paymentStatusFields(status),
    translationRunning: status?.translationRunning === true,
    hasTranslation: status?.hasTranslation === true,
    parentId: typeof status?.parentId === 'string' ? status.parentId : '',
    groupName: typeof status?.groupName === 'string' ? status.groupName : '',
    createdAt: status?.createdAt ?? null,
    updatedAt: resolveUpdatedAt(status, { uploadedAt: file.uploadedAt }),
    ...assignmentFields(status),
  }
}
