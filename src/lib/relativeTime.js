/** Natural Hebrew relative time: לפני comes first, with singular and dual forms. */
export function hebrewAgo(count, unit) {
  const n = Number(count)
  if (!Number.isFinite(n) || n < 1) return 'עכשיו'
  if (unit === 'minute') {
    if (n === 1) return 'לפני דקה'
    if (n === 2) return 'לפני שתי דקות'
    return `לפני ${n} דקות`
  }
  if (unit === 'hour') {
    if (n === 1) return 'לפני שעה'
    if (n === 2) return 'לפני שעתיים'
    return `לפני ${n} שעות`
  }
  if (n === 1) return 'לפני יום'
  if (n === 2) return 'לפני יומיים'
  return `לפני ${n} ימים`
}
