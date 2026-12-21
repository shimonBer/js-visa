/**
 * Non-blocking date checks for the DS-160 questionnaire.
 * A warning does not stop submission once the applicant confirms it.
 * The confirmed list is written into the review so the filler does not
 * hold the job for the same chronology.
 */

export const CONFIRMED_WARNINGS_HEADING = 'CONFIRMED LOGICAL WARNINGS:'

const ANSWER_SHEET_MARK = '━━━ DS160_ANSWER_SHEET'
const DAY_MS = 24 * 60 * 60 * 1000
const LONG_SPAN_DAYS = 50 * 365
const EMPLOYED = new Set([
  'AGRICULTURE', 'ARTIST/PERFORMER', 'BUSINESS', 'COMMUNICATIONS', 'COMPUTER SCIENCE',
  'CULINARY/FOOD SERVICES', 'EDUCATION', 'ENGINEERING', 'GOVERNMENT', 'LEGAL PROFESSION',
  'MEDICAL/HEALTH', 'MILITARY', 'NATURAL SCIENCE', 'PHYSICAL SCIENCES', 'RELIGIOUS VOCATION',
  'RESEARCH', 'SOCIAL SCIENCE', 'OTHER',
])

function parseDate(value) {
  const text = String(value ?? '').trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  const dmy = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(text)
  const year = iso ? Number(iso[1]) : dmy ? Number(dmy[3]) : NaN
  const month = iso ? Number(iso[2]) : dmy ? Number(dmy[2]) : NaN
  const day = iso ? Number(iso[3]) : dmy ? Number(dmy[1]) : NaN
  if (!year || !month || !day) return null
  const ms = Date.UTC(year, month - 1, day)
  const check = new Date(ms)
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return ms
}

function formatDate(ms) {
  const date = new Date(ms)
  const day = String(date.getUTCDate()).padStart(2, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${day}/${month}/${date.getUTCFullYear()}`
}

/** Keep a date range in calendar order inside the right-to-left questionnaire. */
function ltr(text) {
  return `\u2066${text}\u2069`
}

function todayStamp(today) {
  const date = today instanceof Date && !Number.isNaN(today.getTime()) ? today : new Date()
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
}

function birthMs(data) {
  const year = String(data?.birthDateYear ?? '').trim()
  const month = String(data?.birthDateMonth ?? '').trim()
  const day = String(data?.birthDateDay ?? '').trim()
  if (!year || !month || !day) return null
  return parseDate(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`)
}

function rangeLabel(start, end, openEnded) {
  if (openEnded || end == null) return ltr(`${formatDate(start)}–היום`)
  return ltr(`${formatDate(start)}–${formatDate(end)}`)
}

function pushRange(ranges, warnings, range) {
  if (range.start == null) return
  if (range.end != null && range.end < range.start) {
    warnings.push({
      code: `order:${range.id}`,
      message: `ב${range.label} תאריך הסיום (${ltr(formatDate(range.end))}) קודם לתאריך ההתחלה (${ltr(formatDate(range.start))})`,
    })
    return
  }
  if (range.end != null && !range.openEnded && (range.end - range.start) / DAY_MS > LONG_SPAN_DAYS) {
    warnings.push({
      code: `span:${range.id}`,
      message: `טווח התאריכים של ${range.label} (${rangeLabel(range.start, range.end, false)}) ארוך באופן חריג`,
    })
  }
  ranges.push(range)
}

function activityRanges(data, warnings) {
  const ranges = []
  if (data.hasEducation === 'yes') {
    ;(data.educationRecords || []).forEach((row, index) => {
      const name = String(row?.institutionName || '').trim() || `מוסד #${index + 1}`
      pushRange(ranges, warnings, {
        id: `education-${index}`,
        label: `לימודים ב${name}`,
        start: parseDate(row?.dateFrom),
        end: parseDate(row?.dateTo),
        openEnded: false,
      })
    })
  }
  if (data.servedInMilitary === 'yes') {
    ;(data.militaryService || []).forEach((row, index) => {
      const branch = String(row?.branch || '').trim()
      pushRange(ranges, warnings, {
        id: `military-${index}`,
        label: branch ? `שירות צבאי (${branch})` : `שירות צבאי #${index + 1}`,
        start: parseDate(row?.dateFrom),
        end: parseDate(row?.dateTo),
        openEnded: false,
      })
    })
  }
  if (data.workedAnotherJobLast5Years === 'yes') {
    ;(data.previousEmployments || []).forEach((row, index) => {
      const name = String(row?.employerName || '').trim() || `מעסיק #${index + 1}`
      pushRange(ranges, warnings, {
        id: `employment-${index}`,
        label: `עבודה ב${name}`,
        start: parseDate(row?.dateFrom),
        end: parseDate(row?.dateTo),
        openEnded: false,
      })
    })
  }
  if (EMPLOYED.has(data.currentOccupation)) {
    const name = String(data.employerName || '').trim() || 'המעסיק הנוכחי'
    const start = parseDate(data.employmentStartDate)
    if (start != null) {
      ranges.push({
        id: 'employment-current',
        label: `עבודה נוכחית ב${name}`,
        start,
        end: null,
        openEnded: true,
      })
    }
  }
  if (data.currentOccupation === 'STUDENT') {
    const name = String(data.studentInstitutionName || '').trim() || 'הלימודים הנוכחיים'
    const start = parseDate(data.studentStartDate)
    if (start != null) {
      ranges.push({
        id: 'education-current',
        label: `לימודים נוכחיים ב${name}`,
        start,
        end: null,
        openEnded: true,
      })
    }
  }
  return ranges
}

function rangesOverlap(left, right, today) {
  const leftEnd = left.end ?? (left.openEnded ? today : left.start)
  const rightEnd = right.end ?? (right.openEnded ? today : right.start)
  return left.start < rightEnd && right.start < leftEnd
}

function formerSpouseRanges(data, warnings) {
  if (data.maritalStatus !== 'גרוש' && data.maritalStatus !== 'פרוד') return []
  const ranges = []
  ;(data.formerSpouses || []).forEach((row, index) => {
    const start = parseDate(row?.marriageDate)
    const end = parseDate(row?.marriageEndDate)
    if (start == null || end == null) return
    const name = [row?.givenNames, row?.surnames].map((part) => String(part || '').trim()).filter(Boolean).join(' ')
    const label = name ? `נישואין קודמים עם ${name}` : `נישואין קודמים #${index + 1}`
    if (end < start) {
      warnings.push({
        code: `marriage-order:${index}`,
        message: `ב${label} תאריך הסיום (${ltr(formatDate(end))}) קודם לתאריך הנישואין (${ltr(formatDate(start))})`,
      })
      return
    }
    ranges.push({ id: `marriage-${index}`, label, start, end, openEnded: false })
  })
  return ranges
}

/**
 * @param {object} data questionnaire values
 * @param {Date} [today]
 * @returns {{ code: string, message: string }[]}
 */
export function detectLogicalWarnings(data, today = new Date()) {
  const source = data && typeof data === 'object' ? data : {}
  const todayMs = todayStamp(today)
  const warnings = []
  const ranges = activityRanges(source, warnings)
  const marriages = formerSpouseRanges(source, warnings)
  const born = birthMs(source)

  for (let i = 0; i < ranges.length; i += 1) {
    const left = ranges[i]
    if (born != null && left.start < born) {
      warnings.push({
        code: `before-birth:${left.id}`,
        message: `${left.label} מתחיל/ה (${ltr(formatDate(left.start))}) לפני תאריך הלידה (${ltr(formatDate(born))})`,
      })
    }
    for (let j = i + 1; j < ranges.length; j += 1) {
      const right = ranges[j]
      if (!rangesOverlap(left, right, todayMs)) continue
      warnings.push({
        code: `overlap:${left.id}:${right.id}`,
        message: `חפיפה בתאריכים בין ${left.label} (${rangeLabel(left.start, left.end, left.openEnded)}) לבין ${right.label} (${rangeLabel(right.start, right.end, right.openEnded)})`,
      })
    }
  }

  for (let i = 0; i < marriages.length; i += 1) {
    for (let j = i + 1; j < marriages.length; j += 1) {
      const left = marriages[i]
      const right = marriages[j]
      if (!rangesOverlap(left, right, todayMs)) continue
      warnings.push({
        code: `overlap:${left.id}:${right.id}`,
        message: `חפיפה בתאריכים בין ${left.label} (${rangeLabel(left.start, left.end, false)}) לבין ${right.label} (${rangeLabel(right.start, right.end, false)})`,
      })
    }
  }

  if (source.hadUSVisa === 'yes' && source.visitedUSBefore === 'yes') {
    const issued = parseDate(source.lastVisaIssueDate)
    ;(source.previousUSVisits || []).forEach((visit, index) => {
      const arrival = parseDate(visit?.arrivalDate)
      if (arrival == null) return
      if (arrival > todayMs) {
        warnings.push({
          code: `us-arrival-future:${index}`,
          message: `תאריך הגעה קודמת לארה״ב (${ltr(formatDate(arrival))}) הוא בעתיד`,
        })
      }
      if (issued != null && arrival < issued) {
        warnings.push({
          code: `us-arrival-before-visa:${index}`,
          message: `תאריך הגעה קודמת לארה״ב (${ltr(formatDate(arrival))}) מוקדם מתאריך הנפקת הוויזה האחרונה (${ltr(formatDate(issued))})`,
        })
      }
    })
  }

  return warnings
}

function confirmedMessages(data) {
  const list = Array.isArray(data?.confirmedLogicalWarnings) ? data.confirmedLogicalWarnings : []
  return list
    .map((item) => String(typeof item === 'string' ? item : item?.message || '').trim())
    .filter(Boolean)
}

/** True when there is nothing to confirm, or the checkbox covers every current warning. */
export function logicalWarningsConfirmed(data, warnings = detectLogicalWarnings(data)) {
  if (!warnings.length) return true
  if (data?.logicalWarningsConfirmed !== true) return false
  const confirmed = new Set(confirmedMessages(data))
  return warnings.every((warning) => confirmed.has(warning.message))
}

export function formatConfirmedLogicalWarnings(warnings) {
  const lines = (warnings || [])
    .map((warning) => String(warning?.message || warning || '').trim())
    .filter(Boolean)
  if (!lines.length) return ''
  return [CONFIRMED_WARNINGS_HEADING, ...lines.map((line) => `- ${line}`)].join('\n')
}

function stripWarningsSection(reviewText) {
  const text = String(reviewText ?? '')
  const pattern = new RegExp(`\\n*${CONFIRMED_WARNINGS_HEADING}[\\s\\S]*?(?=\\n${ANSWER_SHEET_MARK}|$)`)
  return text.replace(pattern, '').trimEnd()
}

/**
 * Insert the confirmed-warning section when the questionnaire says the
 * applicant checked the box for these exact warnings.
 */
export function appendConfirmedLogicalWarnings(reviewText, data, today = new Date()) {
  const warnings = detectLogicalWarnings(data, today)
  if (!warnings.length || !logicalWarningsConfirmed(data, warnings)) return String(reviewText ?? '')
  const block = formatConfirmedLogicalWarnings(warnings)
  const stripped = stripWarningsSection(reviewText)
  const sheetAt = stripped.indexOf(ANSWER_SHEET_MARK)
  if (sheetAt === -1) return `${stripped}\n\n${block}\n`
  return `${stripped.slice(0, sheetAt).trimEnd()}\n\n${block}\n\n${stripped.slice(sheetAt)}`
}
