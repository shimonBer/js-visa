import { FILL_STATUS_META, resolveShownFillStatus } from '../lib/applicantFillStatus.js'

export default function ApplicantStatusBadge({ status, record, detail = '' }) {
  const id = resolveShownFillStatus(record || { fillStatus: status })
  const meta = FILL_STATUS_META[id] || FILL_STATUS_META.draft
  const note = String(detail || record?.fillDetail || '').trim()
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
