/**
 * Hard gate for a DS-160 review before it is sent to the filler.
 * A line whose value is `❗ MISSING` blocks the run, except a street address
 * in a town that has no street name: when the same record already has a city,
 * that street is the standing city fallback and is not a missing field.
 */

export const MISSING_REVIEW_ERROR = 'DS-160 review is missing required fields'

const ANSWER_SHEET_MARK = '━━━ DS160_ANSWER_SHEET'
const MISSING_VALUE_RE = /❗\s*MISSING/i

function reviewBody(reviewText) {
  const text = String(reviewText ?? '')
  const cut = text.indexOf(ANSWER_SHEET_MARK)
  return cut === -1 ? text : text.slice(0, cut)
}

function parseReviewLine(line) {
  const trimmed = String(line || '').trim().replace(/^\*\s*/, '')
  const match = /^([^:]{1,160}):\s*(.*)$/.exec(trimmed)
  if (!match) return null
  return { label: match[1].trim(), value: match[2].trim() }
}

function isMissingValue(value) {
  return MISSING_VALUE_RE.test(String(value || ''))
}

/** Street line 1 only. Line 2 is optional and never a hard block. */
export function isStreetAddressLabel(label) {
  const text = String(label || '').trim()
  if (/line\s*2/i.test(text)) return false
  if (/street address/i.test(text)) return true
  return /^(?:employer address|address|school address|institution address)$/i.test(text)
}

function isCityLabel(label) {
  return /^(?:city|employer city)$/i.test(String(label || '').trim())
}

/** Home and mailing zips are required. Employer and school zips may still be Does Not Apply. */
export function isApplicantPostalLabel(label) {
  return /^(?:postal zone\/zip code|mailing postal zone\/zip code)$/i.test(String(label || '').trim())
}

function isBlankApplicantPostal(value) {
  const text = String(value || '').trim()
  if (!text || isMissingValue(text)) return true
  return /^(?:n\/?a|does not apply|do not know)$/i.test(text)
}

function usableCity(value) {
  const text = String(value || '').trim()
  if (!text || isMissingValue(text)) return false
  return !/^(?:n\/?a|does not apply|do not know)$/i.test(text)
}

function pushBlock(blocks, rows) {
  if (rows.length) blocks.push(rows)
}

/**
 * Labels of `❗ MISSING` lines the filler must not start with.
 * Street addresses are omitted when the same record has a real city.
 * @param {string} reviewText
 * @returns {string[]}
 */
export function missingFieldsInReviewText(reviewText) {
  const blocks = []
  let current = []
  for (const line of reviewBody(reviewText).split(/\r?\n/)) {
    if (!line.trim() || /^\s*🟦/.test(line) || /^\s*━/.test(line)) {
      pushBlock(blocks, current)
      current = []
      continue
    }
    const row = parseReviewLine(line)
    if (!row) continue
    if (current.some((item) => item.label.toLowerCase() === row.label.toLowerCase())) {
      pushBlock(blocks, current)
      current = []
    }
    current.push(row)
  }
  pushBlock(blocks, current)

  const missing = []
  for (const block of blocks) {
    const cityKnown = block.some((row) => isCityLabel(row.label) && usableCity(row.value))
    for (const row of block) {
      if (isApplicantPostalLabel(row.label) && isBlankApplicantPostal(row.value)) {
        missing.push(row.label)
        continue
      }
      if (!isMissingValue(row.value)) continue
      if (/line\s*2/i.test(row.label) && /street|address/i.test(row.label)) continue
      if (cityKnown && isStreetAddressLabel(row.label)) continue
      missing.push(row.label)
    }
  }
  return missing
}

export function formatMissingFieldsError(fields) {
  const list = (Array.isArray(fields) ? fields : [])
    .map((field) => String(field || '').trim())
    .filter(Boolean)
  if (!list.length) return ''
  return `אי אפשר להתחיל מילוי DS-160. חסרים שדות: ${list.join(' · ')}`
}
