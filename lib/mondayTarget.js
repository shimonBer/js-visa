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

function storedText(value) {
  return String(value || '').trim()
}

/** Pulse id from a Monday item URL such as `/boards/<board>/pulses/<itemId>`. */
export function mondayItemIdFromUrl(url) {
  const match = String(url || '').match(/\/pulses\/(\d+)(?:\/|$|\?|#)/i)
  return match ? match[1] : ''
}

function linkFromUrl(record) {
  const mondayItemUrl = storedText(record?.mondayItemUrl)
  const mondayItemId = mondayItemIdFromUrl(mondayItemUrl)
  return mondayItemId ? { mondayItemId, mondayItemUrl } : null
}

function parentLinkFromRecord(record) {
  const mondayItemUrl = storedText(record?.mondayParentItemUrl)
  const fromUrl = mondayItemIdFromUrl(mondayItemUrl)
  if (fromUrl) return { mondayItemId: fromUrl, mondayItemUrl }
  const mondayItemId = storedText(record?.mondayParentItemId)
  return mondayItemId ? { mondayItemId, mondayItemUrl } : null
}

function isLeaderRecord(record) {
  return Boolean(record && typeof record === 'object' && !storedText(record.parentId))
}

/** Portal form id of the family shell, when this form belongs to a group. */
export function familyParentFormId(formData, statusRow) {
  return storedText(formData?.parentId) || storedText(statusRow?.parentId)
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
  const statusId = storedText(statusRow?.mondayItemId)
  const formId = storedText(formData?.mondayItemId)
  return { mondayItemId: statusId || formId, mondayItemUrl: '' }
}

/**
 * Monday item that receives files, comments, and status posts.
 * A family member posts to the parent item. A single applicant keeps its own card.
 * A family member whose parent card cannot be recovered is left unlinked.
 * @param {{ formData?: object, statusRow?: object, parentData?: object, parentStatusRow?: object }} [input]
 * @returns {{ mondayItemId: string, mondayItemUrl: string }}
 */
export function mondayPostLink({ formData, statusRow, parentData, parentStatusRow } = {}) {
  const parentFormId = familyParentFormId(formData, statusRow)
  if (!parentFormId) return canonicalMondayLink({ formData, statusRow })

  const storedParent = parentLinkFromRecord(formData) || parentLinkFromRecord(statusRow)
  if (storedParent?.mondayItemId) return storedParent

  const parentForm = isLeaderRecord(parentData) ? parentData : null
  const parentStatus = isLeaderRecord(parentStatusRow) ? parentStatusRow : null
  if (parentForm || parentStatus) {
    const parentLink = canonicalMondayLink({ formData: parentForm, statusRow: parentStatus })
    if (parentLink.mondayItemId) return parentLink
  }

  return { mondayItemId: '', mondayItemUrl: '' }
}

/**
 * Monday files for a linked form go to the family parent card.
 * A form with no parent is its own leader.
 * @param {object} memberData
 * @param {object | null | undefined} parentData
 */
export function mondayContactForMember(memberData, parentData) {
  const member = memberData && typeof memberData === 'object' ? memberData : {}
  const keys = uploadedKeys(member)
  const parentId = storedText(member.parentId)
  if (!parentId) {
    const ownLink = canonicalMondayLink({ formData: member })
    return {
      phone: digitsPhone(member),
      email: cleanEmail(member.email),
      mondayItemId: ownLink.mondayItemId,
      mondayItemUrl: ownLink.mondayItemUrl,
      uploadedKeys: keys,
      routedToLeader: false,
      leaderMissing: false,
    }
  }

  const storedParent = mondayPostLink({ formData: member })
  const parent = parentData && typeof parentData === 'object' ? parentData : null
  if (!parent || storedText(parent.parentId)) {
    if (storedParent.mondayItemId) {
      return {
        phone: '',
        email: '',
        mondayItemId: storedParent.mondayItemId,
        mondayItemUrl: storedParent.mondayItemUrl,
        uploadedKeys: keys,
        routedToLeader: true,
        leaderMissing: false,
      }
    }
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

  const parentLink = mondayPostLink({ formData: member, parentData: parent })
  return {
    phone: digitsPhone(parent),
    email: cleanEmail(parent.email),
    mondayItemId: parentLink.mondayItemId,
    mondayItemUrl: parentLink.mondayItemUrl,
    uploadedKeys: keys,
    routedToLeader: true,
    leaderMissing: false,
  }
}

/**
 * Keep an applicant's own Monday item id.
 * A family member with no id yet still inherits the group leader's card.
 */
export function mondayItemIdForSave(ownItemId, parentItemId, hasParent) {
  const own = storedText(ownItemId)
  const parent = storedText(parentItemId)
  if (own) return own
  if (hasParent && parent) return parent
  return ''
}
