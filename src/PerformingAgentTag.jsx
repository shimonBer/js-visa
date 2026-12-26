export function groupAgentLabel(members) {
  const people = (members || []).filter((row) => !row?.familyShell)
  if (!people.length) return { email: '', label: 'טרם שויך' }
  const emails = people.map((row) => String(row.performingAgentEmail || '').trim())
  const assigned = emails.filter(Boolean)
  if (assigned.length === 0) return { email: '', label: 'טרם שויך' }
  if (assigned.length < people.length) return { email: '', label: 'שיוך חלקי' }
  const unique = [...new Set(assigned)]
  if (unique.length === 1) return { email: unique[0], label: unique[0] }
  return { email: '', label: 'מספר סוכנים' }
}

export default function PerformingAgentTag({ email, label, compact = false }) {
  const shown = String(email || '').trim()
  const text = shown || label || 'טרם שויך'
  return (
    <div className={`inline-flex flex-col ${compact ? '' : 'min-w-[7.5rem]'}`}>
      <span className="text-[11px] font-semibold text-ink-secondary">סוכן מבצע</span>
      {shown ? (
        <button
          type="button"
          dir="ltr"
          className="max-w-[14rem] truncate text-left text-xs text-ink underline-offset-2 hover:underline"
          title="העתקת כתובת"
          onClick={(event) => {
            event.stopPropagation()
            void navigator.clipboard?.writeText(shown)
          }}
        >
          {shown}
        </button>
      ) : (
        <span className="text-xs text-ink-secondary">{text}</span>
      )}
    </div>
  )
}
