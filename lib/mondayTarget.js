function digitsPhone(data) {
  return `${data?.phoneCountryCode || ''}${data?.phoneNumber || ''}`.replace(/\D/g, '')
}

function cleanEmail(value) {
  const email = String(value || '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}

function uploadedKeys(data) {
  return String(data?.mondayDs160PdfKeys || '').split('\n').map((key) => key.trim()).filter(Boolean)
}

/** Pulse id from a Monday item URL such as `/boards/<board>/pulses/<itemId>`. */
export function mondayItemIdFromUrl(url) {
  const match = String(url || '').match(/\/pulses\/(\d+)(?:\/|$|\?|#)/i)
  return match ? match[1] : ''
}

function linkFromUrl(record) {
  const mondayItemUrl = String(record?.mondayItemUrl || '').trim()
  const mondayItemId = mondayItemIdFromUrl(mondayItemUrl)
  return mondayItemId ? { mondayItemId, mondayItemUrl } : null
}

/**
 * The portal Monday card is the source of truth.
 * A `mondayItemUrl` pulse id wins over a stored `mondayItemId`.
 * Status-index and form ids are used only when neither record has a pulse URL.
 * Parent cards are not consulted.
 * @param {{ formData?: object, statusRow?: object }} [input]
 * @returns {{ mondayItemId: string, mondayItemUrl: string }}
 */
export function canonicalMondayLink({ formData, statusRow } = {}) {
  const fromStatus = linkFromUrl(statusRow)
  if (fromStatus) return fromStatus
  const fromForm = linkFromUrl(formData)
  if (fromForm) return fromForm
  const statusId = String(statusRow?.mondayItemId || '').trim()
  const formId = String(formData?.mondayItemId || '').trim()
  return { mondayItemId: statusId || formId, mondayItemUrl: '' }
}

/**
 * Monday files for a linked form go to the group leader.
 * A form with no parent is its own leader.
 * @param {object} memberData
 * @param {object | null | undefined} parentData
 */
export function mondayContactForMember(memberData, parentData) {
  const member = memberData && typeof memberData === 'object' ? memberData : {}
  const keys = uploadedKeys(member)
  const ownLink = canonicalMondayLink({ formData: member })
  const own = {
    phone: digitsPhone(member),
    email: cleanEmail(member.email),
    mondayItemId: ownLink.mondayItemId,
    mondayItemUrl: ownLink.mondayItemUrl,
    uploadedKeys: keys,
  }
  const parentId = String(member.parentId || '').trim()
  if (!parentId) return { ...own, routedToLeader: false, leaderMissing: false }
  const parent = parentData && typeof parentData === 'object' ? parentData : null
  if (!parent || String(parent.parentId || '').trim()) {
    return {
      phone: '',
      email: '',
      mondayItemId: '',
      mondayItemUrl: '',
      uploadedKeys: keys,
      routedToLeader: true,
      leaderMissing: true,
    }
  }
  const parentLink = canonicalMondayLink({ formData: parent })
  const mondayItemId = ownLink.mondayItemId || parentLink.mondayItemId
  return {
    phone: digitsPhone(parent),
    email: cleanEmail(parent.email),
    mondayItemId,
    mondayItemUrl: ownLink.mondayItemId ? ownLink.mondayItemUrl : parentLink.mondayItemUrl,
    uploadedKeys: keys,
    routedToLeader: !ownLink.mondayItemId,
    leaderMissing: false,
  }
}

/**
 * Keep an applicant's own Monday item id.
 * A family member with no id yet still inherits the group leader's card.
 */
export function mondayItemIdForSave(ownItemId, parentItemId, hasParent) {
  const own = String(ownItemId || '').trim()
  const parent = String(parentItemId || '').trim()
  if (own) return own
  if (hasParent && parent) return parent
  return ''
}
