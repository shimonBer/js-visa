import { FILL_STATUS_META, resolveShownFillStatus } from '../lib/applicantFillStatus.js'

const TONE = {
  draft: 'bg-slate-100 text-slate-700',
  submitted_for_autofill: 'bg-amber-50 text-amber-800',
  querying_request: 'bg-amber-50 text-amber-800',
  starting_request: 'bg-amber-50 text-amber-800',
  finished_success: 'bg-brand-soft text-brand-dark',
  finished_failure: 'bg-red-50 text-red-800',
  sent_to_monday: 'bg-brand-soft text-brand-dark',
}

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

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none ${TONE[id] || TONE.draft}`}
      title={note || meta.label}
    >
      {id === 'sent_to_monday' ? <MondayMark /> : null}
      <span>{meta.label}</span>
    </span>
  )
}
