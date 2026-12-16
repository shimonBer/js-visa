/** Money amounts the filler sees with thousands separators. Stored values stay without commas. */

export const MONEY_AMOUNT_FIELDS = ['monthlySalaryGross', 'studentMonthlyIncome']

export function stripMoneySeparators(value) {
  return String(value ?? '').replace(/,/g, '')
}

/** Group digits before a decimal point. Digits after a dot stay as typed. */
export function formatMoneyDisplay(value) {
  const raw = stripMoneySeparators(value)
  return raw.replace(/\d+/g, (digits, offset) => {
    if (raw[offset - 1] === '.') return digits
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  })
}

/** Map a caret counted in the uncomma'd string onto the formatted display. */
export function moneyCaretIndex(formatted, rawIndex) {
  if (rawIndex <= 0) return 0
  let seen = 0
  for (let i = 0; i < formatted.length; i++) {
    if (formatted[i] === ',') continue
    seen += 1
    if (seen === rawIndex) return i + 1
  }
  return formatted.length
}

export function stripMoneyFields(data) {
  if (!data || typeof data !== 'object') return data
  for (const key of MONEY_AMOUNT_FIELDS) {
    if (data[key] == null || data[key] === '') continue
    data[key] = stripMoneySeparators(data[key])
  }
  return data
}

/**
 * The PDF keeps thousands separators (15,000). The text stored and sent to
 * autofill does not. Call this after the other review normalizers and build
 * the PDF from `reviewForPdf`.
 */
export function translationCopiesForPdfAndAutofill(translatedText) {
  const reviewForPdf = String(translatedText ?? '')
  return {
    reviewForPdf,
    reviewForAutofill: stripMoneyCommasInTranslatedText(reviewForPdf),
  }
}

/** Drop commas the model may insert on the monthly-salary line. Other lines stay as written. */
export function stripMoneyCommasInTranslatedText(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => {
      const match = line.match(/^(\s*(?:\*\s*)?Monthly Salary\b[^\n:]*:\s*)(.*)$/i)
      if (!match) return line
      return match[1] + stripMoneySeparators(match[2])
    })
    .join('\n')
}
