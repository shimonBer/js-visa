import { performingAgentTagText } from './lib/performingAgentDisplay.js'

export { groupAgentLabel } from './lib/performingAgentDisplay.js'

export default function PerformingAgentTag({ email, label, compact = false }) {
  const shown = String(email || '').trim()
  const text = performingAgentTagText({ email, label })
  if (!text) return null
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
