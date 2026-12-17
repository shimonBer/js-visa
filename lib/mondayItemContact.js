const CALLING_CODES = {
  IL: '972',
  US: '1',
  CA: '1',
  GB: '44',
  FR: '33',
  DE: '49',
  RU: '7',
  ES: '34',
  IT: '39',
  NL: '31',
  BE: '32',
  CH: '41',
  AT: '43',
  PL: '48',
  UA: '380',
  TR: '90',
  IN: '91',
  CN: '86',
  JP: '81',
  KR: '82',
  BR: '55',
  AR: '54',
  AU: '61',
}

function columnById(columns, id) {
  const wanted = String(id || '').trim()
  if (!wanted || !Array.isArray(columns)) return null
  return columns.find((column) => String(column?.id || '') === wanted) || null
}

function parsedValue(column) {
  const raw = column?.value
  if (raw && typeof raw === 'object') return raw
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function cleanEmail(column) {
  const parsed = parsedValue(column)
  const email = String(parsed.email || parsed.text || column?.text || '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}

function stripTrunk(national) {
  return String(national || '').replace(/^0+/, '')
}

function splitPhone(column) {
  const empty = { phoneCountryCode: '', phoneNumber: '' }
  if (!column) return empty
  const parsed = parsedValue(column)
  const country = String(parsed.countryShortName || '').trim().toUpperCase()
  const calling = CALLING_CODES[country] || ''
  const digits = String(parsed.phone || column.text || '').replace(/\D/g, '')
  if (digits.length < 7) return empty

  if (calling && digits.startsWith(calling) && digits.length - calling.length >= 7) {
    return { phoneCountryCode: calling, phoneNumber: stripTrunk(digits.slice(calling.length)) }
  }
  if (calling) {
    return { phoneCountryCode: calling, phoneNumber: stripTrunk(digits) }
  }
  if (digits.startsWith('972') && digits.length - 3 >= 7) {
    return { phoneCountryCode: '972', phoneNumber: stripTrunk(digits.slice(3)) }
  }
  if (digits.startsWith('0') && digits.length <= 10) {
    return { phoneCountryCode: '972', phoneNumber: stripTrunk(digits) }
  }
  return { phoneCountryCode: '', phoneNumber: digits }
}

/**
 * Phone and email from the parent Monday item columns.
 * Subitem columns are ignored.
 */
export function contactFromMondayItem(item, { phoneColumnId = 'phone', emailColumnId = 'email' } = {}) {
  const columns = item?.column_values
  const phone = splitPhone(columnById(columns, phoneColumnId))
  return {
    phoneCountryCode: phone.phoneCountryCode,
    phoneNumber: phone.phoneNumber,
    email: cleanEmail(columnById(columns, emailColumnId)),
  }
}

/** Contact fields worth writing onto a new form. */
export function contactFieldsForForm(contact) {
  const fields = {}
  if (contact?.phoneCountryCode) fields.phoneCountryCode = contact.phoneCountryCode
  if (contact?.phoneNumber) fields.phoneNumber = contact.phoneNumber
  if (contact?.email) fields.email = contact.email
  return fields
}
