/**
 * Old forms kept the hidden legacy answer attendedHighSchool at its default "no"
 * after the visible question moved to hasEducation. When the visible answer is yes,
 * the legacy answer should be yes too.
 */
export function syncAttendedHighSchool(value) {
  let changed = 0

  function walk(node) {
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (!node || typeof node !== 'object') return

    if (node.hasEducation === 'yes' && node.attendedHighSchool === 'no') {
      node.attendedHighSchool = 'yes'
      changed += 1
    }

    for (const [key, child] of Object.entries(node)) {
      if (typeof child === 'string') {
        const trimmed = child.trim()
        if (!(trimmed.startsWith('{') || trimmed.startsWith('['))) continue
        if (!trimmed.includes('attendedHighSchool')) continue
        try {
          const parsed = JSON.parse(child)
          const before = changed
          walk(parsed)
          if (changed !== before) node[key] = JSON.stringify(parsed)
        } catch {
          // Not JSON. Leave the string alone.
        }
        continue
      }
      walk(child)
    }
  }

  walk(value)
  return changed
}
