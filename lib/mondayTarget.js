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

/**
 * Monday files for a linked form go to the group leader.
 * A form with no parent is its own leader.
 * @param {object} memberData
 * @param {object | null | undefined} parentData
 */
export function mondayContactForMember(memberData, parentData) {
  const member = memberData && typeof memberData === 'object' ? memberData : {}
  const keys = uploadedKeys(member)
  const own = {
    phone: digitsPhone(member),
    email: cleanEmail(member.email),
    mondayItemId: String(member.mondayItemId || '').trim(),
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
      uploadedKeys: keys,
      routedToLeader: true,
      leaderMissing: true,
    }
  }
  return {
    phone: digitsPhone(parent),
    email: cleanEmail(parent.email),
    mondayItemId: String(parent.mondayItemId || '').trim(),
    uploadedKeys: keys,
    routedToLeader: true,
    leaderMissing: false,
  }
}

/** A child keeps the same Monday item id as its parent. */
export function mondayItemIdForSave(ownItemId, parentItemId, hasParent) {
  const own = String(ownItemId || '').trim()
  const parent = String(parentItemId || '').trim()
  if (hasParent && parent) return parent
  return own
}
