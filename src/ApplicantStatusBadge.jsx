import { FILL_STATUS_META, resolveShownFillStatus } from '../lib/applicantFillStatus.js'

function MondayMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1" y="6.5" width="3.4" height="8" rx="1.7" fill="#ff3d57" />
      <rect x="6.3" y="1.5" width="3.4" height="13" rx="1.7" fill="#ffcb00" />
      <rect x="11.6" y="4.5" width="3.4" height="10" rx="1.7" fill="#00ca72" />
    </svg>
  )
}

export default function ApplicantStatusBadge({ status, record, detail = '' }) {
  const id = resolveShownFillStatus(record || { fillStatus: status })
  const meta = FILL_STATUS_META[id] || FILL_STATUS_META.draft
  const note = String(detail || record?.fillDetail || '').trim()
  const ds160Done = id === 'finished_success' || id === 'sent_to_monday'
  const mondayDone = id === 'sent_to_monday'

  if (ds160Done) {
    const title = mondayDone ? 'DS-160 הושלם ונשלח ל-Monday' : 'DS-160 הושלם'
    return (
      <span className="inline-flex shrink-0 items-center gap-1 leading-none" title={title}>
        <span className="text-sm" aria-hidden>📄</span>
        {mondayDone ? <MondayMark /> : null}
      </span>
    )
  }

  const failed = id === 'finished_failure'
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none ${
        failed ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700'
      }`}
      title={note || meta.label}
    >
      <span aria-hidden>{meta.emoji}</span>
      <span>{meta.label}</span>
    </span>
  )
}
