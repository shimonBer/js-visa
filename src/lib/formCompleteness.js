/**
 * Required field definitions and completeness calculation for DS-160 forms.
 * Mirrors validateForTranslation in DS160IsraelForm.jsx — keep in sync.
 */

import { collectOverlongFieldPaths, limitForPortalField } from '../../lib/ds160CityLength.js'
import { isMissingPostalCode } from '../../lib/postalCode.js'

export const FIELD_META = {
  // Personal
  passportId:               { label: 'מספר דרכון' },
  passportIssuingCountry:   { label: 'מדינת הנפקת דרכון' },
  passportIssuingCity:      { label: 'עיר הנפקת דרכון' },
  passportType:             { label: 'סוג דרכון' },
  passportIssueDate:        { label: 'תאריך הנפקת דרכון' },
  passportExpirationDate:   { label: 'תאריך פקיעת דרכון' },
  firstName:                { label: 'שם פרטי (עברית)' },
  lastName:                 { label: 'שם משפחה (עברית)' },
  firstNameEnglish:         { label: 'שם פרטי (אנגלית)' },
  lastNameEnglish:          { label: 'שם משפחה (אנגלית)' },
  hadPreviousName:          { label: 'שם קודם (כן/לא)' },
  hasTelecode:              { label: 'טלקוד (כן/לא)' },
  sex:                      { label: 'מין' },
  maritalStatus:            { label: 'סטטוס משפחתי' },
  birthDateDay:             { label: 'יום לידה' },
  birthDateMonth:           { label: 'חודש לידה' },
  birthDateYear:            { label: 'שנת לידה' },
  birthCity:                { label: 'עיר לידה' },
  birthCountry:             { label: 'מדינת לידה' },
  nationality:              { label: 'לאום / אזרחות' },
  idNumber:                 { label: 'מספר תעודת זהות' },
  hasForeignCitizenship:    { label: 'אזרחות נוספת (כן/לא)' },
  isPermanentResidentElsewhere: { label: 'תושב קבע במדינה אחרת (כן/לא)' },
  // Address
  addressStreet:            { label: 'רחוב מגורים' },
  addressCity:              { label: 'עיר מגורים' },
  addressZip:               { label: 'מיקוד מגורים' },
  mailingZip:               { label: 'מיקוד דואר' },
  addressCountry:           { label: 'מדינת מגורים' },
  phoneCountryCode:         { label: 'קידומת טלפון' },
  phoneNumber:              { label: 'מספר טלפון' },
  email:                    { label: 'דואר אלקטרוני' },
  // Travel
  specificTravelPlans:      { label: 'תוכניות נסיעה ספציפיות (כן/לא)' },
  plannedArrivalDate:       { label: 'תאריך הגעה לארה״ב' },
  plannedStayValue:         { label: 'משך שהייה מתוכנן' },
  plannedStayUnit:          { label: 'יחידת משך שהייה' },
  departureDateUS:          { label: 'תאריך עזיבה מארה״ב' },
  arrivalCity:              { label: 'עיר הגעה בארה״ב' },
  departureCity:            { label: 'עיר יציאה מארה״ב' },
  accommodationStreet1:     { label: 'כתובת לינה בארה״ב — רחוב (שורה 1)' },
  accommodationCity:        { label: 'כתובת לינה בארה״ב — עיר' },
  tripPayerType:            { label: 'מי משלם את הנסיעה' },
  // Family
  fatherSurnames:           { label: 'שם מלא של האב' },
  motherSurnames:           { label: 'שם מלא של האם' },
  fatherUSStatus:           { label: 'סטטוס האב בארה״ב' },
  motherUSStatus:           { label: 'סטטוס האם בארה״ב' },
  spouseSurnames:           { label: 'שם משפחה של בן/בת הזוג' },
  spouseGivenNames:         { label: 'שם פרטי של בן/בת הזוג' },
  spouseNationality:        { label: 'אזרחות בן/בת הזוג' },
  spouseBirthDateDay:       { label: 'יום לידה של בן/בת הזוג' },
  spouseBirthDateMonth:     { label: 'חודש לידה של בן/בת הזוג' },
  spouseBirthDateYear:      { label: 'שנת לידה של בן/בת הזוג' },
  spouseBirthCity:          { label: 'עיר לידה של בן/בת הזוג' },
  spouseBirthCountry:       { label: 'מדינת לידה של בן/בת הזוג' },
  spouseAddressType:        { label: 'כתובת בן/בת הזוג' },
  // Languages
  'languagesList.0.name':   { label: 'שפות (לפחות אחת)' },
  // Occupation
  currentOccupation:        { label: 'עיסוק נוכחי' },
  jobTitle:                 { label: 'תפקיד' },
  employerName:             { label: 'שם המעסיק' },
  employerStreet:           { label: 'רחוב המעסיק' },
  employerCity:             { label: 'עיר המעסיק' },
  employerPhone:            { label: 'טלפון המעסיק' },
  employmentStartDate:      { label: 'תאריך תחילת עבודה' },
  militaryCountry:          { label: 'מדינת השירות הצבאי' },
  militaryBranch:           { label: 'זרוע / חיל צבאי' },
  militaryRole:             { label: 'תפקיד צבאי' },
  studentInstitutionName:   { label: 'שם מוסד לימודים' },
  studentLevel:             { label: 'סוג הלימודים הנוכחיים' },
  studentDegree:            { label: 'תואר / תחום לימוד' },
  studentStartDate:         { label: 'תאריך תחילת לימודים' },
  studentInstitutionPhone:  { label: 'טלפון מוסד לימודים' },
  studentInstitutionStreet: { label: 'כתובת מוסד לימודים' },
  studentInstitutionCity:   { label: 'עיר מוסד לימודים' },
  // Contact
  'contactSurnames':        { label: 'שם איש קשר בארה״ב' },
  'contactGivenNames':      { label: 'שם פרטי של איש קשר בארה״ב' },
  'contactOrganization':    { label: 'שם ארגון בארה״ב' },
  'contactRelationship':    { label: 'הקשר לאיש הקשר / הארגון' },
  'contactStreet':          { label: 'כתובת איש קשר — רחוב' },
  'contactCity':            { label: 'כתובת איש קשר — עיר' },
  'contactState':           { label: 'כתובת איש קשר — מדינה' },
  'contactZip':             { label: 'מיקוד איש קשר' },
  'contactPhone':           { label: 'טלפון איש קשר / ארגון' },
  'contactEmail':           { label: 'אימייל איש קשר / ארגון' },
  // Education
  'educationRecords.0.institutionName': { label: 'שם מוסד חינוכי' },
  'educationRecords.0.courseOfStudy':   { label: 'תחום לימוד' },
  'educationRecords.0.dateFrom':        { label: 'תאריך תחילת לימודים' },
  'educationRecords.0.dateTo':          { label: 'תאריך סיום לימודים' },
  // Misc
  'locationsToVisit.0.location': { label: 'מקומות לביקור בארה״ב' },
  'countriesVisited.0.country':  { label: 'מדינות שביקרתם ב-5 שנים האחרונות' },
}

export function isCompanyTripPayer(type) {
  return type === 'OTHER_COMPANY_ORGANIZATION' || type === 'PRESENT_EMPLOYER' || type === 'EMPLOYER_IN_US'
}

function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return date
}

/** True when the string is non-empty but not a real calendar date in YYYY-MM-DD format. */
export function isInvalidCalendarDate(value) {
  const str = String(value ?? '').trim()
  if (!str) return false
  return parseIsoDate(str) === null
}

/** True when the phone number string is too short to be real (fewer than 7 digits). */
export function isInvalidPhoneNumber(value) {
  const str = String(value ?? '').trim()
  if (!str) return false
  const digits = str.replace(/\D/g, '')
  return digits.length < 7
}

/** True when the email is non-empty but not a valid address (requires x@x.x format). */
export function isInvalidEmail(value) {
  const str = String(value ?? '').trim()
  if (!str) return false
  return !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)
}

function utcDay(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/** Field ids that fail CEAC date rules. `today` is injectable for tests. */
export function dateSanityFields(data, today = new Date()) {
  const fields = []
  const d = data || {}
  const start = utcDay(today)
  const arrival = parseIsoDate(d.plannedArrivalDate)
  const departure = parseIsoDate(d.departureDateUS)
  if (arrival && arrival.getTime() <= start) fields.push('plannedArrivalDate')
  if (d.specificTravelPlans === 'yes' && departure && departure.getTime() <= start) fields.push('departureDateUS')
  if (arrival && departure && departure.getTime() < arrival.getTime()) fields.push('departureDateUS')
  const issued = parseIsoDate(d.passportIssueDate)
  const expires = parseIsoDate(d.passportExpirationDate)
  if (issued && expires && expires.getTime() <= issued.getTime()) fields.push('passportExpirationDate')
  const stayEnd = departure || arrival
  if (expires && stayEnd && expires.getTime() < stayEnd.getTime()) fields.push('passportExpirationDate')
  return [...new Set(fields)]
}

const DATE_SANITY_LABELS = {
  plannedArrivalDate: 'תאריך ההגעה חייב להיות אחרי היום',
  departureDateUS: 'תאריך העזיבה חייב להיות אחרי היום ולא לפני ההגעה',
  passportExpirationDate: 'תוקף הדרכון חייב להיות אחרי הנפקתו ולכסות את השהייה',
}

function showsCurrentSpouse(status) {
  return Boolean(status) && !['רווק', 'גרוש', 'פרוד', 'אלמן', 'אחר'].includes(status)
}

/**
 * Institution and employer streets have no CEAC "does not apply" box, and some
 * towns have no street names. A filled city is the allowed fallback, matching
 * the review post-processor. The street is still required when the city is empty.
 */
export function institutionStreetMissing(street, city) {
  return !String(street ?? '').trim() && !String(city ?? '').trim()
}

function isEmpty(v) {
  return v == null || String(v).trim() === ''
}

function getDeep(obj, path) {
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj)
}

/**
 * Calculate form completeness.
 * Mirrors validateForTranslation in DS160IsraelForm.jsx — keep in sync.
 */
export function calculateCompleteness(data) {
  const list = []
  const d = data || {}

  function req(field) {
    const v = field.includes('.') ? getDeep(d, field) : d[field]
    if (isEmpty(v)) {
      const meta = FIELD_META[field] || { label: field }
      list.push({ field, label: meta.label })
    }
  }

  /** Like req(), but also validates that a non-empty value is a real calendar date. */
  function reqDate(field) {
    const v = field.includes('.') ? getDeep(d, field) : d[field]
    if (isEmpty(v)) {
      const meta = FIELD_META[field] || { label: field }
      list.push({ field, label: meta.label })
      return
    }
    if (isInvalidCalendarDate(v)) {
      const meta = FIELD_META[field] || { label: field }
      list.push({ field, label: `${meta.label} — תאריך לא תקין` })
    }
  }

  /** Add an invalid-format error for a non-empty field that fails format check. */
  function checkFormat(field, invalidFn, suffix) {
    const v = field.includes('.') ? getDeep(d, field) : d[field]
    if (!isEmpty(v) && invalidFn(v)) {
      const meta = FIELD_META[field] || { label: field }
      list.push({ field, label: `${meta.label} — ${suffix}` })
    }
  }

  // ── Personal ──
  req('passportId')
  req('firstName')
  req('lastName')
  req('firstNameEnglish')
  req('lastNameEnglish')
  req('hadPreviousName')
  req('hasTelecode')
  req('sex')
  req('maritalStatus')

  const ms = d.maritalStatus
  if (ms === 'גרוש' || ms === 'פרוד') {
    const formerSpouses = d.formerSpouses || []
    formerSpouses.forEach((fs, i) => {
      if (!String(fs?.surnames ?? '').trim()) list.push({ field: `formerSpouses.${i}.surnames`, label: 'שם משפחה של בן/בת זוג לשעבר' })
      if (!String(fs?.nationality ?? '').trim()) list.push({ field: `formerSpouses.${i}.nationality`, label: 'אזרחות בן/בת זוג לשעבר' })
      if (!fs?.birthCityDoNotKnow && !String(fs?.birthCity ?? '').trim()) list.push({ field: `formerSpouses.${i}.birthCity`, label: 'עיר לידה של בן/בת זוג לשעבר' })
      if (!String(fs?.marriageDate ?? '').trim()) list.push({ field: `formerSpouses.${i}.marriageDate`, label: 'תאריך נישואין (לשעבר)' })
      if (!String(fs?.marriageEndDate ?? '').trim()) list.push({ field: `formerSpouses.${i}.marriageEndDate`, label: 'תאריך סיום נישואין' })
      if (!String(fs?.howEnded ?? '').trim()) list.push({ field: `formerSpouses.${i}.howEnded`, label: 'כיצד הסתיימו הנישואין' })
      if (!String(fs?.terminationCountry ?? '').trim()) list.push({ field: `formerSpouses.${i}.terminationCountry`, label: 'מדינה שבה הסתיימו הנישואין' })
      if (!String(fs?.birthCountry ?? '').trim()) list.push({ field: `formerSpouses.${i}.birthCountry`, label: 'מדינת לידה של בן/בת זוג לשעבר' })
    })
  }
  if (ms === 'אלמן') {
    req('deceasedSpouseBirthDate')
    req('deceasedSpouseCitizenship')
    const hasSplitName = String(d.deceasedSpouseSurname ?? '').trim() && String(d.deceasedSpouseGivenName ?? '').trim()
    if (!hasSplitName && !String(d.deceasedSpouseName ?? '').trim()) {
      list.push({ field: 'deceasedSpouseSurname', label: 'שם משפחה של בן/בת הזוג שנפטר/ה' })
      list.push({ field: 'deceasedSpouseGivenName', label: 'שם פרטי של בן/בת הזוג שנפטר/ה' })
    }
    const hasSplitPlace = String(d.deceasedSpouseBirthCity ?? '').trim() && String(d.deceasedSpouseBirthCountry ?? '').trim()
    if (!hasSplitPlace && !String(d.deceasedSpouseBirthCityCountry ?? '').trim()) {
      list.push({ field: 'deceasedSpouseBirthCity', label: 'עיר לידה של בן/בת הזוג שנפטר/ה' })
      list.push({ field: 'deceasedSpouseBirthCountry', label: 'מדינת לידה של בן/בת הזוג שנפטר/ה' })
    }
  }
  if (showsCurrentSpouse(ms)) {
    req('spouseSurnames')
    req('spouseNationality')
    req('spouseBirthDateDay')
    req('spouseBirthDateMonth')
    req('spouseBirthDateYear')
    if (!d.spouseBirthCityDoNotKnow) req('spouseBirthCity')
    req('spouseBirthCountry')
    req('spouseAddressType')
  }

  req('birthDateDay')
  req('birthDateMonth')
  req('birthDateYear')
  req('birthCity')
  req('birthCountry')

  // ── Citizenship ──
  req('nationality')
  if (!d.idNumberNA) req('idNumber')
  req('hasForeignCitizenship')
  req('isPermanentResidentElsewhere')

  // ── Passport ──
  req('passportIssuingCountry')
  req('passportIssuingCity')
  req('passportType')
  reqDate('passportIssueDate')
  reqDate('passportExpirationDate')

  // ── Address / Contact ──
  req('addressStreet')
  req('addressCity')
  if (isMissingPostalCode(d.addressZip)) {
    list.push({ field: 'addressZip', label: FIELD_META.addressZip.label })
  }
  req('addressCountry')
  req('phoneCountryCode')
  req('phoneNumber')
  checkFormat('phoneNumber', isInvalidPhoneNumber, 'נדרשים לפחות 7 ספרות')
  req('email')
  checkFormat('email', isInvalidEmail, 'כתובת אימייל לא תקינה')

  // ── Travel ──
  req('specificTravelPlans')
  reqDate('plannedArrivalDate')
  if (d.specificTravelPlans === 'yes') {
    reqDate('departureDateUS')
    req('arrivalCity')
    req('departureCity')
    req('accommodationCity')
    const locs = d.locationsToVisit || []
    if (!locs.length || locs.every((l) => !String(l?.location || '').trim())) {
      list.push({ field: 'locationsToVisit.0.location', label: 'מקומות לביקור בארה״ב' })
    }
  } else {
    req('plannedStayValue')
    req('plannedStayUnit')
    req('accommodationCity')
  }
  if (d.hasExactAccommodationAddress !== 'no') req('accommodationStreet1')
  req('accommodationState')

  // ── Trip payer ──
  req('tripPayerType')
  if (d.tripPayerType === 'OTHER_PERSON') {
    req('tripPayerSurname')
    req('tripPayerGivenName')
    req('tripPayerPhone')
    req('tripPayerRelationship')
  }
  if (isCompanyTripPayer(d.tripPayerType)) {
    req('tripPayerOrgName')
    req('tripPayerPhone')
    req('tripPayerOrgRelationship')
    req('tripPayerAddressStreet1')
    req('tripPayerAddressCity')
    req('tripPayerAddressCountry')
  }
  if (d.travelingWithOthers === 'yes' && d.travelingAsGroup === 'yes') {
    req('travelGroupName')
  } else if (d.travelingWithOthers === 'yes') {
    const companions = d.travelCompanions || []
    companions.forEach((c, i) => {
      if (!String(c?.surname ?? '').trim() && !String(c?.givenName ?? '').trim()) {
        list.push({ field: `travelCompanions.${i}.surname`, label: `מלווה #${i + 1} — שם` })
      }
      if (!String(c?.relationship ?? '').trim()) {
        list.push({ field: `travelCompanions.${i}.relationship`, label: `מלווה #${i + 1} — קרבה` })
      }
    })
  }
  if (d.mailingAddressSame === 'no') {
    req('mailingStreet')
    req('mailingCity')
    if (isMissingPostalCode(d.mailingZip)) {
      list.push({ field: 'mailingZip', label: FIELD_META.mailingZip.label })
    }
  }
  if (d.otherPhonesLastFiveYears === 'yes') {
    const phones = d.otherPhones || []
    if (!phones.some((phone) => String(phone?.number ?? '').trim())) {
      list.push({ field: 'otherPhones.0.number', label: 'מספר טלפון נוסף' })
    }
  }
  if (d.otherEmailsLastFiveYears === 'yes') {
    const emails = d.otherEmails || []
    if (!emails.some((email) => String(email?.address ?? '').trim())) {
      list.push({ field: 'otherEmails.0.address', label: 'כתובת אימייל נוספת' })
    }
  }

  // ── Family ──
  if (!d.fatherSurnamesDoNotKnow && !String(d.fatherSurnames ?? '').trim() &&
      !d.fatherGivenNamesDoNotKnow && !String(d.fatherGivenNames ?? '').trim()) {
    list.push({ field: 'fatherSurnames', label: 'שם מלא של האב' })
  }
  if (!d.motherSurnamesDoNotKnow && !String(d.motherSurnames ?? '').trim() &&
      !d.motherGivenNamesDoNotKnow && !String(d.motherGivenNames ?? '').trim()) {
    list.push({ field: 'motherSurnames', label: 'שם מלא של האם' })
  }
  if (d.fatherInUS === 'yes') req('fatherUSStatus')
  if (d.motherInUS === 'yes') req('motherUSStatus')

  // ── Languages ──
  const langs = d.languagesList || []
  if (!langs.some((l) => String(l?.name ?? '').trim())) {
    list.push({ field: 'languagesList.0.name', label: 'שפות (לפחות אחת)' })
  }

  // ── Occupation ──
  req('currentOccupation')
  const employedOccupations = ['AGRICULTURE','ARTIST/PERFORMER','BUSINESS','COMMUNICATIONS','COMPUTER SCIENCE','CULINARY/FOOD SERVICES','EDUCATION','ENGINEERING','GOVERNMENT','LEGAL PROFESSION','MEDICAL/HEALTH','MILITARY','NATURAL SCIENCE','PHYSICAL SCIENCES','RELIGIOUS VOCATION','RESEARCH','SOCIAL SCIENCE','OTHER']
  if (employedOccupations.includes(d.currentOccupation)) {
    req('employerName')
    if (institutionStreetMissing(d.employerStreet, d.employerCity)) {
      list.push({ field: 'employerStreet', label: 'רחוב המעסיק' })
    }
    req('employerCity')
    req('jobTitle')
    req('employerPhone')
    req('employmentStartDate')
  }
  if (d.currentOccupation === 'STUDENT') {
    req('studentLevel')
    req('studentInstitutionName')
    req('studentDegree')
    req('studentStartDate')
    req('studentInstitutionPhone')
    if (institutionStreetMissing(d.studentInstitutionStreet, d.studentInstitutionCity)) {
      list.push({ field: 'studentInstitutionStreet', label: 'כתובת מוסד לימודים' })
    }
    req('studentInstitutionCity')
  }
  // ── Previous employment ──
  if (d.workedAnotherJobLast5Years === 'yes') {
    const prevJobs = d.previousEmployments || []
    prevJobs.forEach((job, i) => {
      if (!String(job?.employerName ?? '').trim()) list.push({ field: `previousEmployments.${i}.employerName`, label: `מעסיק קודם #${i + 1} — שם` })
      if (!String(job?.jobTitle ?? '').trim()) list.push({ field: `previousEmployments.${i}.jobTitle`, label: `מעסיק קודם #${i + 1} — תפקיד` })
      if (!String(job?.dateFrom ?? '').trim()) list.push({ field: `previousEmployments.${i}.dateFrom`, label: `מעסיק קודם #${i + 1} — תאריך תחילה` })
    })
  }

  // ── Education ──
  if (d.hasEducation === 'yes') {
    const edRecords = d.educationRecords || []
    edRecords.forEach((ed, i) => {
      if (!String(ed?.institutionName ?? '').trim()) list.push({ field: `educationRecords.${i}.institutionName`, label: `מוסד חינוכי #${i + 1} — שם` })
      if (!String(ed?.courseOfStudy ?? '').trim()) list.push({ field: `educationRecords.${i}.courseOfStudy`, label: `מוסד חינוכי #${i + 1} — תחום לימוד` })
      if (!String(ed?.dateFrom ?? '').trim()) list.push({ field: `educationRecords.${i}.dateFrom`, label: `מוסד חינוכי #${i + 1} — תאריך תחילה` })
      if (!String(ed?.dateTo ?? '').trim()) list.push({ field: `educationRecords.${i}.dateTo`, label: `מוסד חינוכי #${i + 1} — תאריך סיום` })
    })
  }

  // ── Conditional ──
  if (d.hadPreviousName === 'yes') {
    const names = d.previousNames || []
    names.forEach((n, i) => {
      if (!String(n?.given || '').trim() && !String(n?.surname || '').trim()) {
        list.push({ field: `previousNames.${i}.given`, label: 'שם קודם' })
      }
    })
    if (!names.length) list.push({ field: 'previousNames.0.given', label: 'שם קודם' })
  }
  if (d.hasForeignCitizenship === 'yes') {
    const fns = d.foreignNationalities || []
    fns.forEach((fn, i) => {
      if (!String(fn?.country || '').trim()) list.push({ field: `foreignNationalities.${i}.country`, label: 'מדינת אזרחות נוספת' })
      if (fn?.hasForeignPassport === 'yes' && !String(fn?.id ?? '').trim()) {
        list.push({ field: `foreignNationalities.${i}.id`, label: 'מספר דרכון לאזרחות הנוספת' })
      }
    })
    if (!fns.length) list.push({ field: 'foreignNationalities.0.country', label: 'מדינת אזרחות נוספת' })
  }
  if (d.isPermanentResidentElsewhere === 'yes') {
    const prs = d.permanentResidencies || []
    prs.forEach((pr, i) => {
      if (!String(pr?.country || '').trim()) list.push({ field: `permanentResidencies.${i}.country`, label: 'מדינת מגורי קבע' })
    })
  }
  if (d.visitedUSBefore === 'yes') {
    const visits = d.previousUSVisits || []
    if (!visits.length || visits.every((v) => !String(v?.arrivalDate ?? '').trim())) {
      list.push({ field: 'previousUSVisits', label: 'ביקורים קודמים בארה״ב' })
    } else {
      visits.forEach((v, i) => {
        if (!String(v?.arrivalDate ?? '').trim()) list.push({ field: `previousUSVisits.${i}.arrivalDate`, label: `ביקור #${i + 1} — תאריך הגעה` })
        if (v?.stayUnit !== 'LESS THAN 24 HOURS' && !String(v?.stayValue ?? '').trim()) {
          list.push({ field: `previousUSVisits.${i}.stayValue`, label: `ביקור #${i + 1} — משך` })
        }
        if (!String(v?.stayUnit ?? '').trim()) list.push({ field: `previousUSVisits.${i}.stayUnit`, label: `ביקור #${i + 1} — יחידה` })
      })
    }
  }
  if (d.hadUSVisa === 'yes') {
    if (!d.visaNumberDoNotKnow) req('visaNumber')
    req('lastVisaIssueDate')
    req('sameVisaType')
    req('tenPrinted')
  }
  if (d.hasUSContact !== 'no') {
    req('contactRelationship')
    req('contactStreet')
    req('contactCity')
    req('contactState')
    req('contactPhone')
    if (!d.contactEmailDoesNotApply) req('contactEmail')
    const hasContactPerson =
      String(d.contactSurnames ?? '').trim() &&
      String(d.contactGivenNames ?? '').trim()
    const hasContactOrganization = String(d.contactOrganization ?? '').trim()
    if (!hasContactPerson && !hasContactOrganization) {
      list.push({ field: 'contactSurnames', label: 'שם מלא של איש קשר בארה״ב או שם ארגון' })
    }
  }
  if (d.hasCloseRelativesInUS === 'yes') {
    const relatives = d.usRelatives || []
    if (!relatives.some((r) => String(r?.surnames ?? '').trim())) {
      list.push({ field: 'usRelatives.0.surnames', label: 'שם קרוב משפחה בארה״ב' })
    }
  }
  if (d.hasOrganizations === 'yes') {
    const orgs = d.organizations || []
    if (!orgs.length || !String(orgs[0]?.name || '').trim()) {
      list.push({ field: 'organizations.0.name', label: 'שם ארגון' })
    }
  }
  if (d.visitedAbroadLast5Years === 'yes') {
    const countries = d.countriesVisited || []
    if (!countries.some((c) => String(c?.country ?? '').trim())) {
      list.push({ field: 'countriesVisited.0.country', label: 'מדינות שביקרתם ב-5 שנים האחרונות' })
    }
  }
  if (d.servedInMilitary === 'yes') {
    const services = d.militaryService || []
    services.forEach((service, i) => {
      if (!String(service?.country ?? '').trim()) list.push({ field: `militaryService.${i}.country`, label: `שירות צבאי #${i + 1} — מדינה` })
      if (!String(service?.branch ?? '').trim()) list.push({ field: `militaryService.${i}.branch`, label: `שירות צבאי #${i + 1} — חיל/זרוע` })
      if (!String(service?.rank ?? '').trim()) list.push({ field: `militaryService.${i}.rank`, label: `שירות צבאי #${i + 1} — דרגה` })
      if (!service?.specialtyNA && !String(service?.specialty ?? '').trim()) {
        list.push({ field: `militaryService.${i}.specialty`, label: `שירות צבאי #${i + 1} — התמחות` })
      }
      if (!String(service?.dateFrom ?? '').trim()) list.push({ field: `militaryService.${i}.dateFrom`, label: `שירות צבאי #${i + 1} — מתאריך` })
      if (!String(service?.dateTo ?? '').trim()) list.push({ field: `militaryService.${i}.dateTo`, label: `שירות צבאי #${i + 1} — עד תאריך` })
    })
  }
  if (d.hasSpecializedSkills === 'yes' && !String(d.specializedSkillsDescription ?? '').trim()) {
    list.push({ field: 'specializedSkillsDescription', label: 'הסבר כישורים מיוחדים' })
  }
  if (d.hasClanOrTribe === 'yes' && !String(d.clanOrTribeName ?? '').trim()) {
    list.push({ field: 'clanOrTribeName', label: 'שם השבט' })
  }
  if (d.hasWebsiteContent === 'yes') {
    const sites = d.websiteContentList || []
    const entries = sites.length > 0 ? sites : [{}]
    entries.forEach((row, i) => {
      const legacyUrl = String(row?.url ?? '').trim()
      if (!String(row?.platform ?? '').trim() && !legacyUrl) {
        list.push({ field: `websiteContentList.${i}.platform`, label: `אתר נוסף #${i + 1} — פלטפורמה` })
      }
      if (!String(row?.identifier ?? '').trim() && !legacyUrl) {
        list.push({ field: `websiteContentList.${i}.identifier`, label: `אתר נוסף #${i + 1} — מזהה` })
      }
    })
  }
  if (d.hasSocialMedia === 'yes') {
    const accounts = d.socialMediaAccounts || []
    const entries = accounts.length > 0 ? accounts : [{}]
    entries.forEach((account, i) => {
      if (!String(account?.platform ?? '').trim()) {
        list.push({ field: `socialMediaAccounts.${i}.platform`, label: `רשת חברתית #${i + 1} — פלטפורמה` })
      }
      if (!String(account?.identifier ?? '').trim()) {
        list.push({ field: `socialMediaAccounts.${i}.identifier`, label: `רשת חברתית #${i + 1} — שם משתמש` })
      }
    })
  }
  if (d.hasSocialSecurityNumber === 'yes') req('socialSecurityNumber')
  if (d.hasTaxpayerID === 'yes') req('taxpayerIDNumber')

  // ── Security question explanations (keep in sync with DS160IsraelForm.jsx validateForTranslation) ──
  if (d.refusedOrDeniedUS === 'yes') req('refusedOrDeniedExplanation')
  if (d.immigrantPetition === 'yes') req('immigrantPetitionExplanation')
  if (d.communicableDisease === 'yes') req('communicableDiseaseExplanation')
  if (d.mentalDisorder === 'yes') req('mentalDisorderExplanation')
  if (d.drugAbuser === 'yes') req('drugAbuserExplanation')
  if (d.withheldCustody === 'yes') req('withheldCustodyExplanation')
  if (d.votedIllegally === 'yes') req('votedIllegallyExplanation')
  if (d.renouncedCitizenship === 'yes') req('renouncedCitizenshipExplanation')
  if (d.immigrationFraud === 'yes') req('immigrationFraudExplanation')
  if (d.illegalStayInUS === 'yes') req('illegalStayInUSExplanation')
  if (d.deportedFromCountry === 'yes') req('deportedFromCountryExplanation')
  if (d.espionage === 'yes') req('espionageExplanation')
  if (d.terroristActivities === 'yes') req('terroristActivitiesExplanation')
  if (d.supportedTerrorists === 'yes') req('supportedTerroristsExplanation')
  if (d.terroristMember === 'yes') req('terroristMemberExplanation')
  if (d.spouseOfTerrorist === 'yes') req('spouseOfTerroristExplanation')
  if (d.genocide === 'yes') req('genocideExplanation')
  if (d.torture === 'yes') req('tortureExplanation')
  if (d.extrajudicialKillings === 'yes') req('extrajudicialKillingsExplanation')
  if (d.childSoldiers === 'yes') req('childSoldiersExplanation')
  if (d.religiousFreedomViolations === 'yes') req('religiousFreedomViolationsExplanation')
  if (d.populationControls === 'yes') req('populationControlsExplanation')
  if (d.organTransplantation === 'yes') req('organTransplantationExplanation')
  if (d.arrestedOrConvicted === 'yes') req('arrestedOrConvictedExplanation')
  if (d.violatedControlledSubstances === 'yes') req('violatedControlledSubstancesExplanation')
  if (d.engagedInProstitution === 'yes') req('engagedInProstitutionExplanation')
  if (d.moneyLaundering === 'yes') req('moneyLaunderingExplanation')
  if (d.humanTrafficking === 'yes') req('humanTraffickingExplanation')
  if (d.aidedHumanTrafficking === 'yes') req('aidedHumanTraffickingExplanation')
  if (d.spouseOfTrafficker === 'yes') req('spouseOfTraffickerExplanation')

  for (const path of collectOverlongFieldPaths(d)) {
    const max = limitForPortalField(path)
    list.push({ field: path, label: `מוגבל ל-${max} תווים` })
  }
  for (const field of dateSanityFields(d)) {
    if (!list.some((item) => item.field === field)) {
      list.push({ field, label: DATE_SANITY_LABELS[field] || field })
    }
  }

  return { isComplete: list.length === 0, missingFields: list }
}
